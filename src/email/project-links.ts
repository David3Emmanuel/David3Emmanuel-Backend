export interface NewsletterProject {
  title: string
  slug: string
  description?: string | null
  role?: string | null
  timeline?: string | null
  features?: string[] | null
  image?: { url?: string | null } | null
  demo?: string | null
  liveLinks?: Array<{ label: string; url: string }> | null
  video?: string | null
  github?: string | null
  package?: string | null
  preprint?: string | null
  paper?: string | null
}

export interface ProjectLink {
  label: string
  url: string
  /** Completes "MELDA now has ...". */
  news: string
  /** What subscribers already know it by. Any match means it is not new. */
  keys: string[]
}

/**
 * Everything on a project people can open. The write-up is left out: it is a
 * blog post, so it gets an email of its own.
 */
export function projectLinks(project: NewsletterProject): ProjectLink[] {
  const live = [
    ...(project.demo ? [{ label: 'Live demo', url: project.demo }] : []),
    ...(project.liveLinks ?? []),
  ].map((link) => ({
    ...link,
    news: 'a live demo',
    keys: [`label:${link.label.trim().toLowerCase()}`, `url:${link.url}`],
  }))

  const single = (
    key: string,
    label: string,
    news: string,
    url?: string | null,
  ): ProjectLink[] => (url ? [{ label, url, news, keys: [key] }] : [])

  return [
    ...live,
    ...single('video', 'Watch the demo', 'a demo video', project.video),
    ...single('code', 'Source code', 'its source code online', project.github),
    ...single(
      'package',
      'Get the package',
      'a package to install',
      project.package,
    ),
    ...single('preprint', 'Read the preprint', 'a preprint', project.preprint),
    ...single('paper', 'Read the paper', 'a paper', project.paper),
  ]
}
