import { createHash, timingSafeEqual } from 'node:crypto'

import type { Core } from '@strapi/strapi'

const digest = (value: string) => createHash('sha256').update(value).digest()

/**
 * Strapi lets anyone who can read published entries read drafts too, by adding
 * `status=draft`. Only the website's preview, which knows PREVIEW_SECRET, may.
 */
export default (
  _config: unknown,
  { strapi }: { strapi: Core.Strapi },
): Core.MiddlewareHandler => {
  const prefix = strapi.config
    .get<string>('api.rest.prefix', '/api')
    .toLowerCase()

  return async (ctx, next) => {
    const path = ctx.path.toLowerCase()
    const isContentApi = path === prefix || path.startsWith(`${prefix}/`)
    const { status } = ctx.query

    if (!isContentApi || status === undefined || status === 'published') {
      return next()
    }

    const secret = process.env.PREVIEW_SECRET
    const given = ctx.get('x-preview-secret')
    if (!secret || !given || !timingSafeEqual(digest(given), digest(secret))) {
      return ctx.forbidden('Drafts are not public')
    }

    ctx.set('Cache-Control', 'private, no-store')
    return next()
  }
}
