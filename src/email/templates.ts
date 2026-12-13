import { renderEmail } from './layout'
import {
  projectLinks,
  type NewsletterProject,
  type ProjectLink,
} from './project-links'

const SUBSCRIBED_NOTE =
  "You're getting this because you subscribed on my website. I email when I publish a post, launch a project or add something new to one."

export interface NewsletterPost {
  title: string
  slug: string
  excerpt?: string | null
  subtitle?: string | null
  readTime?: number | null
  coverImage?: { url?: string | null } | null
  categories?: Array<{ name?: string | null }>
}

const origin = (siteUrl: string) => siteUrl.replace(/\/$/, '')

function trackedUrl(
  siteUrl: string,
  path: string,
  slug: string,
  content: string,
) {
  const params = new URLSearchParams({
    utm_source: 'newsletter',
    utm_medium: 'email',
    utm_campaign: slug,
    utm_content: content,
  })
  return `${origin(siteUrl)}/${path}/${slug}?${params.toString()}`
}

export function newsletterPostEmail(
  post: NewsletterPost,
  options: { siteUrl: string; unsubscribeUrl: string },
) {
  const siteUrl = origin(options.siteUrl)
  const cta = trackedUrl(siteUrl, 'blog', post.slug, 'cta')
  const web = trackedUrl(siteUrl, 'blog', post.slug, 'read-in-browser')
  const categories = (post.categories ?? [])
    .map((category) => category.name)
    .filter(Boolean)
    .join(', ')

  const preview = post.excerpt || post.subtitle || ''

  const { html, text } = renderEmail({
    preheader: preview,
    heading: post.title,
    paragraphs: [preview],
    facts: [
      ...(categories ? [{ label: 'Filed under', value: categories }] : []),
      ...(post.readTime
        ? [{ label: 'Read time', value: `${post.readTime} min` }]
        : []),
    ],
    cta: { label: 'Read the post', url: cta },
    secondaryLink: { label: 'Read it in the browser →', url: web },
    imageUrl: post.coverImage?.url ?? undefined,
    footerNote: SUBSCRIBED_NOTE,
    unsubscribeUrl: options.unsubscribeUrl,
    siteUrl,
  })

  return { subject: post.title, html, text }
}

export function projectLaunchEmail(
  project: NewsletterProject,
  options: { siteUrl: string; unsubscribeUrl: string },
) {
  const siteUrl = origin(options.siteUrl)
  const summary = project.description ?? ''

  const { html, text } = renderEmail({
    preheader: summary,
    heading: project.title,
    paragraphs: [summary],
    facts: [
      { label: 'My role', value: project.role ?? '' },
      { label: 'Timeline', value: project.timeline ?? '' },
    ],
    bullets: project.features ?? [],
    cta: {
      label: 'See the project',
      url: trackedUrl(siteUrl, 'projects', project.slug, 'cta'),
    },
    links: projectLinks(project),
    imageUrl: project.image?.url ?? undefined,
    footerNote: SUBSCRIBED_NOTE,
    unsubscribeUrl: options.unsubscribeUrl,
    siteUrl,
  })

  return { subject: `New project: ${project.title}`, html, text }
}

export function projectUpdateEmail(
  project: NewsletterProject,
  added: ProjectLink[],
  options: { siteUrl: string; unsubscribeUrl: string },
) {
  const siteUrl = origin(options.siteUrl)
  const news = new Set(added.map((link) => link.news))
  const subject =
    news.size === 1
      ? `${project.title} now has ${added[0].news}`
      : `What's new in ${project.title}`

  const { html, text } = renderEmail({
    preheader: added.map((link) => link.label).join(', '),
    heading: subject,
    paragraphs: [project.description ?? ''],
    cta: added[0],
    links: added.slice(1),
    secondaryLink: {
      label: 'See the whole project →',
      url: trackedUrl(siteUrl, 'projects', project.slug, 'project-page'),
    },
    imageUrl: project.image?.url ?? undefined,
    footerNote: SUBSCRIBED_NOTE,
    unsubscribeUrl: options.unsubscribeUrl,
    siteUrl,
  })

  return { subject, html, text }
}

export function confirmationEmail(options: {
  confirmUrl: string
  siteUrl: string
}) {
  const siteUrl = origin(options.siteUrl)

  const { html, text } = renderEmail({
    preheader: 'Confirm your address and you are on the list.',
    heading: 'Confirm your subscription',
    paragraphs: [
      'Someone asked to get my new posts and projects by email. If that was you, confirm below and you will hear from me when I publish a post, launch a project or add something new to one.',
      'If it was not you, ignore this message and nothing will be sent.',
    ],
    cta: { label: 'Confirm subscription', url: options.confirmUrl },
    footerNote: 'No spam, no forwarding your address anywhere.',
    siteUrl,
  })

  return { subject: 'Confirm your subscription', html, text }
}

export function testEmail(options: { siteUrl: string }) {
  const siteUrl = origin(options.siteUrl)

  const { html, text } = renderEmail({
    preheader: 'Outbox test',
    heading: 'Outbox test',
    paragraphs: [
      'This message went through the same outbox as a newsletter send, so seeing it means the whole path works.',
    ],
    footerNote: 'Sent from the admin test endpoint.',
    siteUrl,
  })

  return { subject: 'Outbox test', html, text }
}
