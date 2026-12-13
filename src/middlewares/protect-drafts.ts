import type { Core } from '@strapi/strapi'

import { isFromWebsite } from '../utils/preview-secret'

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

    if (!isFromWebsite(ctx)) {
      return ctx.forbidden('Drafts are not public')
    }

    ctx.set('Cache-Control', 'private, no-store')
    return next()
  }
}
