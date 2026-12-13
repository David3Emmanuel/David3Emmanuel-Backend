import { createHash, timingSafeEqual } from 'node:crypto'

const digest = (value: string) => createHash('sha256').update(value).digest()

/** Whether a request carries the secret only the website's server knows. */
export function isFromWebsite(ctx: { get(name: string): string }): boolean {
  const secret = process.env.PREVIEW_SECRET
  const given = ctx.get('x-preview-secret')
  return !!secret && !!given && timingSafeEqual(digest(given), digest(secret))
}
