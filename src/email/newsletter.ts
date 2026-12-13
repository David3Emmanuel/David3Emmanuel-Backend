import type { Core } from '@strapi/strapi'

import { drain, enqueueEmail } from './outbox'
import { projectLinks, type NewsletterProject } from './project-links'
import {
  newsletterPostEmail,
  projectLaunchEmail,
  projectUpdateEmail,
  type NewsletterPost,
} from './templates'

const SUBSCRIBER_UID = 'api::subscriber.subscriber'
const POST_LOCALE = 'en'

/** What the newsletter covers. Only posts are translated. */
const KINDS = {
  post: {
    uid: 'api::blog-post.blog-post',
    populate: ['coverImage', 'categories'],
    where: { locale: POST_LOCALE },
    readyKey: 'ready',
  },
  project: {
    uid: 'api::project.project',
    populate: ['image', 'liveLinks'],
    where: {},
    readyKey: 'ready-projects',
  },
} as const

export type NewsletterKind = keyof typeof KINDS

export function isNewsletterKind(value: unknown): value is NewsletterKind {
  return value === 'post' || value === 'project'
}

export function siteUrl(): string {
  return (process.env.SITE_URL ?? 'https://www.davidemmanuel.dev').replace(
    /\/$/,
    '',
  )
}

export function newsletterDisabled(): boolean {
  return process.env.NEWSLETTER_DISABLED === 'true'
}

export interface EnqueueResult {
  queued: number
  skipped?: 'not-published' | 'already-sent'
}

interface EmailOptions {
  siteUrl: string
  unsubscribeUrl: string
}

interface Newsletter {
  template: string
  slug: string
  title: string
  render: (options: EmailOptions) => {
    subject: string
    html: string
    text: string
  }
}

/**
 * What has been sent, by documentId. Publishing replaces an entry's published
 * row, so a marker kept on the entry itself would not last. For projects it
 * also holds the keys of every link subscribers have been told about.
 */
function records(strapi: Core.Strapi, kind: NewsletterKind) {
  const store = strapi.store({ type: 'plugin', name: 'newsletter' })
  const { readyKey } = KINDS[kind]

  return {
    async known(documentId: string): Promise<string[] | null> {
      const value = (await store.get({ key: `${kind}-${documentId}` })) as
        { links?: string[] } | string | null
      if (!value) return null
      return typeof value === 'string' ? [] : (value.links ?? [])
    },
    save: (documentId: string, links: string[]) =>
      store.set({
        key: `${kind}-${documentId}`,
        value: { sentAt: new Date().toISOString(), links },
      }),
    isReady: async () => !!(await store.get({ key: readyKey })),
    setReady: () => store.set({ key: readyKey, value: true }),
  }
}

/** Draft and published rows alike, so the admin does not show "Modified". */
function updateRows(
  strapi: Core.Strapi,
  kind: NewsletterKind,
  documentId: string,
  data: Record<string, unknown>,
) {
  const { uid, where } = KINDS[kind]
  return strapi.db
    .query(uid)
    .updateMany({ where: { ...where, documentId }, data })
}

function findPublished(
  strapi: Core.Strapi,
  kind: NewsletterKind,
  documentId: string,
) {
  const { uid, where, populate } = KINDS[kind]
  return strapi.db.query(uid).findOne({
    where: { ...where, documentId, publishedAt: { $notNull: true } },
    populate: [...populate],
  })
}

/** Links already known stay known, so removing and re-adding one is not news. */
function mergeLinks(
  known: string[] | null,
  kind: NewsletterKind,
  entry: unknown,
): string[] {
  if (kind === 'post') return []
  const keys = projectLinks(entry as NewsletterProject).flatMap(
    (link) => link.keys,
  )
  return [...new Set([...(known ?? []), ...keys])]
}

/** Entries published before this existed count as sent, so editing them mails nobody. */
export async function markExistingAsSent(strapi: Core.Strapi) {
  for (const kind of Object.keys(KINDS) as NewsletterKind[]) {
    const sent = records(strapi, kind)
    if (await sent.isReady()) continue

    const { uid, populate } = KINDS[kind]
    const entries = (await strapi.db.query(uid).findMany({
      where: { publishedAt: { $notNull: true } },
      populate: [...populate],
    })) as Array<{ documentId: string }>

    for (const entry of entries) {
      await sent.save(entry.documentId, mergeLinks(null, kind, entry))
    }
    await sent.setReady()
  }
}

/** The email an entry calls for now, or null if subscribers have seen it all. */
function composeNewsletter(
  kind: NewsletterKind,
  entry: unknown,
  known: string[] | null,
): Newsletter | null {
  if (kind === 'post') {
    if (known) return null
    const post = entry as NewsletterPost
    return {
      template: 'newsletter-post',
      slug: post.slug,
      title: post.title,
      render: (options) => newsletterPostEmail(post, options),
    }
  }

  const project = entry as NewsletterProject
  if (!known) {
    return {
      template: 'newsletter-project',
      slug: project.slug,
      title: project.title,
      render: (options) => projectLaunchEmail(project, options),
    }
  }

  const added = projectLinks(project).filter(
    (link) => !link.keys.some((key) => known.includes(key)),
  )
  if (added.length === 0) return null
  return {
    template: 'newsletter-project-update',
    slug: project.slug,
    title: project.title,
    render: (options) => projectUpdateEmail(project, added, options),
  }
}

let lastInLine: Promise<unknown> = Promise.resolve()

/** One at a time, so quick publishes neither repeat an email nor lose one. */
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const result = lastInLine.then(task)
  lastInLine = result.catch(() => undefined)
  return result
}

/**
 * One outbox row per confirmed subscriber. Called whenever something is
 * published, and by the admin endpoint when a send needs to be retried.
 * `resend` repeats the first email.
 */
export function enqueueNewsletter(
  strapi: Core.Strapi,
  kind: NewsletterKind,
  documentId: string,
  options: { resend?: boolean } = {},
): Promise<EnqueueResult> {
  return inTurn<EnqueueResult>(
    async () =>
      // All or nothing: a half-queued list could not be retried without repeats.
      await strapi.db.transaction(async () => {
        const entry = await findPublished(strapi, kind, documentId)
        if (!entry) return { queued: 0, skipped: 'not-published' as const }

        const sent = records(strapi, kind)
        const known = await sent.known(documentId)
        const newsletter = composeNewsletter(
          kind,
          entry,
          options.resend ? null : known,
        )
        if (!newsletter) {
          // A moved or renamed link is not news, but must be recognised next time.
          const links = mergeLinks(known, kind, entry)
          if (known && links.length > known.length)
            await sent.save(documentId, links)
          return { queued: 0, skipped: 'already-sent' as const }
        }

        const subscribers = (await strapi.db.query(SUBSCRIBER_UID).findMany({
          where: { subscriptionStatus: 'confirmed' },
        })) as Array<{
          email: string
          documentId: string
          unsubscribeToken: string
        }>

        for (const subscriber of subscribers) {
          const unsubscribeUrl = `${siteUrl()}/newsletter/unsubscribe?token=${subscriber.unsubscribeToken}`
          const message = newsletter.render({
            siteUrl: siteUrl(),
            unsubscribeUrl,
          })

          await enqueueEmail(strapi, {
            template: newsletter.template,
            to: subscriber.email,
            subject: message.subject,
            bodyText: message.text,
            bodyHtml: message.html,
            priority: 'bulk',
            subscriberDocumentId: subscriber.documentId,
            postSlug: newsletter.slug,
            listUnsubscribeUrl: unsubscribeUrl,
          })
        }

        await sent.save(documentId, mergeLinks(known, kind, entry))
        await updateRows(strapi, kind, documentId, {
          newsletterQueuedAt: new Date(),
          newsletterRecipientCount: subscribers.length,
          newsletterEnqueueError: null,
        })

        strapi.log.info(
          `[newsletter] queued ${newsletter.template} "${newsletter.title}" for ${subscribers.length} subscriber(s)`,
        )
        return { queued: subscribers.length }
      }),
  )
}

/** Remembers an entry as sent without mailing anyone. */
function recordWithoutSending(
  strapi: Core.Strapi,
  kind: NewsletterKind,
  documentId: string,
) {
  return inTurn(async () => {
    const entry = await findPublished(strapi, kind, documentId)
    if (!entry) return
    const sent = records(strapi, kind)
    await sent.save(
      documentId,
      mergeLinks(await sent.known(documentId), kind, entry),
    )
  })
}

/** Never throws: a newsletter problem must not look like a publishing problem. */
async function handlePublished(
  strapi: Core.Strapi,
  kind: NewsletterKind,
  documentId: string,
) {
  try {
    if (newsletterDisabled()) {
      await recordWithoutSending(strapi, kind, documentId)
      return
    }

    const result = await enqueueNewsletter(strapi, kind, documentId)
    if (result.queued > 0) await drain(strapi)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    strapi.log.error(
      `[newsletter] could not send ${kind} ${documentId}: ${message}`,
    )
    await updateRows(strapi, kind, documentId, {
      newsletterEnqueueError: message,
    }).catch(() => undefined)
  }
}

export function registerNewsletter(strapi: Core.Strapi) {
  strapi.documents.use(async (context, next) => {
    const result = await next()
    if (context.action !== 'publish') return result

    const kind = (Object.keys(KINDS) as NewsletterKind[]).find(
      (key) => KINDS[key].uid === context.uid,
    )
    if (!kind) return result

    const { documentId, entries } = result as {
      documentId: string
      entries: Array<{ locale?: string | null }>
    }
    if (!entries.some((entry) => !entry.locale || entry.locale === POST_LOCALE))
      return result

    // The admin publishes inside a transaction. Sending before it commits would
    // fail, or mail an entry whose publishing is then rolled back.
    await strapi.db.transaction(async ({ onCommit }) => {
      onCommit(() =>
        setImmediate(() => void handlePublished(strapi, kind, documentId)),
      )
    })
    return result
  })
}
