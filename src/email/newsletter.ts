import type { Core } from '@strapi/strapi'

import { drain, enqueueEmail } from './outbox'
import { newsletterPostEmail, type NewsletterPost } from './templates'

const POST_UID = 'api::blog-post.blog-post'
const SUBSCRIBER_UID = 'api::subscriber.subscriber'
const LOCALE = 'en'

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
  skipped?: 'not-published' | 'already-sent' | 'in-flight'
}

const inFlight = new Set<string>()

/**
 * Which posts have had their newsletter, by documentId. Publishing replaces a
 * post's published row, so a marker kept on the post itself would not last.
 */
function sentPosts(strapi: Core.Strapi) {
  const store = strapi.store({ type: 'plugin', name: 'newsletter' })
  return {
    has: async (documentId: string) =>
      !!(await store.get({ key: `post-${documentId}` })),
    add: (documentId: string) =>
      store.set({ key: `post-${documentId}`, value: new Date().toISOString() }),
    isReady: async () => !!(await store.get({ key: 'ready' })),
    setReady: () => store.set({ key: 'ready', value: true }),
  }
}

/** Draft and published rows alike, so the admin does not show "Modified". */
function updatePostRows(
  strapi: Core.Strapi,
  documentId: string,
  data: Record<string, unknown>,
) {
  return strapi.db
    .query(POST_UID)
    .updateMany({ where: { documentId, locale: LOCALE }, data })
}

/** Posts published before this existed count as sent, so editing them mails nobody. */
export async function markExistingPostsAsSent(strapi: Core.Strapi) {
  const sent = sentPosts(strapi)
  if (await sent.isReady()) return

  const posts = (await strapi.db.query(POST_UID).findMany({
    where: { publishedAt: { $notNull: true } },
    select: ['documentId'],
  })) as Array<{ documentId: string }>

  for (const { documentId } of posts) await sent.add(documentId)
  await sent.setReady()
}

/**
 * One outbox row per confirmed subscriber. Called the first time a post is
 * published, and by the admin endpoint when a send needs to be retried.
 */
export async function enqueuePostNewsletter(
  strapi: Core.Strapi,
  documentId: string,
  options: { resend?: boolean } = {},
): Promise<EnqueueResult> {
  if (inFlight.has(documentId)) return { queued: 0, skipped: 'in-flight' }
  inFlight.add(documentId)

  try {
    // All or nothing: a half-queued list could not be retried without repeats.
    return await strapi.db.transaction(async () => {
      const sent = sentPosts(strapi)
      if (!options.resend && (await sent.has(documentId))) {
        return { queued: 0, skipped: 'already-sent' as const }
      }

      const post = (await strapi.db.query(POST_UID).findOne({
        where: { documentId, locale: LOCALE, publishedAt: { $notNull: true } },
        populate: ['coverImage', 'categories'],
      })) as NewsletterPost | null
      if (!post) return { queued: 0, skipped: 'not-published' as const }

      const subscribers = (await strapi.db.query(SUBSCRIBER_UID).findMany({
        where: { subscriptionStatus: 'confirmed' },
      })) as Array<{
        email: string
        documentId: string
        unsubscribeToken: string
      }>

      for (const subscriber of subscribers) {
        const unsubscribeUrl = `${siteUrl()}/newsletter/unsubscribe?token=${subscriber.unsubscribeToken}`
        const message = newsletterPostEmail(post, {
          siteUrl: siteUrl(),
          unsubscribeUrl,
        })

        await enqueueEmail(strapi, {
          template: 'newsletter-post',
          to: subscriber.email,
          subject: message.subject,
          bodyText: message.text,
          bodyHtml: message.html,
          priority: 'bulk',
          subscriberDocumentId: subscriber.documentId,
          postSlug: post.slug,
          listUnsubscribeUrl: unsubscribeUrl,
        })
      }

      await sent.add(documentId)
      await updatePostRows(strapi, documentId, {
        newsletterQueuedAt: new Date(),
        newsletterRecipientCount: subscribers.length,
        newsletterEnqueueError: null,
      })

      strapi.log.info(
        `[newsletter] queued "${post.title}" for ${subscribers.length} subscriber(s)`,
      )
      return { queued: subscribers.length }
    })
  } finally {
    inFlight.delete(documentId)
  }
}

/** Never throws: a newsletter problem must not look like a publishing problem. */
async function handlePublished(strapi: Core.Strapi, documentId: string) {
  try {
    if (newsletterDisabled()) {
      await sentPosts(strapi).add(documentId)
      return
    }

    const result = await enqueuePostNewsletter(strapi, documentId)
    if (result.queued > 0) await drain(strapi)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    strapi.log.error(
      `[newsletter] could not send post ${documentId}: ${message}`,
    )
    await updatePostRows(strapi, documentId, {
      newsletterEnqueueError: message,
    }).catch(() => undefined)
  }
}

export function registerNewsletter(strapi: Core.Strapi) {
  strapi.documents.use(async (context, next) => {
    const result = await next()
    if (context.uid !== POST_UID || context.action !== 'publish') return result

    const { documentId, entries } = result as {
      documentId: string
      entries: Array<{ locale?: string | null }>
    }
    if (!entries.some((entry) => !entry.locale || entry.locale === LOCALE))
      return result

    // The admin publishes inside a transaction. Sending before it commits would
    // fail, or mail a post whose publishing is then rolled back.
    await strapi.db.transaction(async ({ onCommit }) => {
      onCommit(() =>
        setImmediate(() => void handlePublished(strapi, documentId)),
      )
    })
    return result
  })
}
