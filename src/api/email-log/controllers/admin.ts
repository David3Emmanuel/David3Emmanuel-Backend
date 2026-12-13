import type { Core } from '@strapi/strapi'

import { drain, sendLoggedEmail } from '../../../email/outbox'
import { enqueueNewsletter, isNewsletterKind } from '../../../email/newsletter'
import { testEmail } from '../../../email/templates'

function strapi(): Core.Strapi {
  return (globalThis as unknown as { strapi: Core.Strapi }).strapi
}

function authorised(ctx: any): boolean {
  const expected = process.env.EMAIL_ADMIN_KEY
  if (!expected) return false
  return ctx.request.header['x-email-key'] === expected
}

export default {
  async drain(ctx: any) {
    if (!authorised(ctx)) {
      return ctx.unauthorized('Not allowed.')
    }

    const result = await drain(strapi())
    return ctx.send(result)
  },

  async test(ctx: any) {
    if (!authorised(ctx)) {
      return ctx.unauthorized('Not allowed.')
    }

    const to = String(ctx.request.body?.to ?? '').trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) {
      return ctx.badRequest('A real recipient address is required.')
    }

    const siteUrl = (
      process.env.SITE_URL ?? 'https://www.davidemmanuel.dev'
    ).replace(/\/$/, '')
    const message = testEmail({ siteUrl })

    const result = await sendLoggedEmail(strapi(), {
      template: 'test',
      to,
      subject: message.subject,
      bodyText: message.text,
      bodyHtml: message.html,
      priority: 'auth',
    })

    return ctx.send(result)
  },

  /** Retry an entry's newsletter after a failure, or repeat it with `resend`. */
  async send(ctx: any) {
    if (!authorised(ctx)) {
      return ctx.unauthorized('Not allowed.')
    }

    const type = ctx.request.body?.type ?? 'post'
    if (!isNewsletterKind(type)) {
      return ctx.badRequest('The type must be post or project.')
    }

    const slug = String(ctx.request.body?.slug ?? '').trim()
    if (!slug) {
      return ctx.badRequest('A slug is required.')
    }

    const uid =
      type === 'post' ? 'api::blog-post.blog-post' : 'api::project.project'
    const entry = (await strapi().db.query(uid).findOne({
      where: { slug },
    })) as { documentId: string } | null

    if (!entry) {
      return ctx.notFound('Entry not found.')
    }

    const result = await enqueueNewsletter(strapi(), type, entry.documentId, {
      resend: ctx.request.body?.resend === true,
    })

    return ctx.send(result)
  },
}
