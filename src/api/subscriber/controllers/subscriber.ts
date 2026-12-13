import { randomBytes } from 'node:crypto'
import type { Core } from '@strapi/strapi'

import { isNewsletterKind, siteUrl } from '../../../email/newsletter'
import { esc } from '../../../email/layout'
import { sendLoggedEmail } from '../../../email/outbox'
import type { NewsletterProject } from '../../../email/project-links'
import {
  confirmationEmail,
  newsletterPostEmail,
  projectLaunchEmail,
  type NewsletterPost,
} from '../../../email/templates'
import { isFromWebsite } from '../../../utils/preview-secret'

const SUBSCRIBER_UID = 'api::subscriber.subscriber'
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

const HOUR_MS = 60 * 60 * 1000
const SIGNUPS_PER_VISITOR = 5
const EMAILS_PER_ADDRESS = 3

const attempts = new Map<string, number[]>()

function strapi(): Core.Strapi {
  return (globalThis as unknown as { strapi: Core.Strapi }).strapi
}

/** At most `limit` calls an hour for each key. */
function allow(key: string, limit: number): boolean {
  const now = Date.now()
  for (const [other, times] of attempts) {
    if (times[times.length - 1] <= now - HOUR_MS) attempts.delete(other)
  }

  const recent = (attempts.get(key) ?? []).filter((at) => at > now - HOUR_MS)
  if (recent.length >= limit) return false

  attempts.set(key, [...recent, now])
  return true
}

/**
 * Sign-ups arrive from the website's server, which passes on the visitor's
 * address. Anyone else could claim any address, so theirs is ignored.
 */
function visitorIp(ctx: any): string {
  const forwarded = isFromWebsite(ctx) ? ctx.get('x-client-ip') : ''
  return String(forwarded || ctx.request.ip || 'unknown').slice(0, 64)
}

function newToken() {
  return randomBytes(16).toString('hex')
}

export default {
  /**
   * Always answers the same way, so it cannot be used to discover which
   * addresses are already subscribed.
   */
  async subscribe(ctx: any) {
    const body = (ctx.request.body ?? {}) as {
      email?: string
      source?: string
      website?: string
    }

    if (body.website) {
      return ctx.send({ status: 'pending' })
    }

    const email = String(body.email ?? '')
      .trim()
      .toLowerCase()

    if (!EMAIL_RE.test(email) || email.length > 254) {
      return ctx.badRequest('Enter a valid email address.')
    }

    if (!allow(`ip:${visitorIp(ctx)}`, SIGNUPS_PER_VISITOR)) {
      return ctx.tooManyRequests('Too many attempts. Try again later.')
    }

    const subscribers = strapi().db.query(SUBSCRIBER_UID)
    const existing = (await subscribers.findOne({ where: { email } })) as {
      id: number
      documentId: string
      subscriptionStatus: string
      unsubscribeToken: string | null
    } | null

    // Also stops repeated sign-ups from flooding someone else's inbox.
    if (
      existing?.subscriptionStatus === 'confirmed' ||
      !allow(`email:${email}`, EMAILS_PER_ADDRESS)
    ) {
      return ctx.send({ status: 'pending' })
    }

    const confirmToken = newToken()
    const unsubscribeToken = existing?.unsubscribeToken ?? newToken()
    const source = String(body.source ?? 'unknown').slice(0, 40)

    if (existing) {
      await subscribers.update({
        where: { id: existing.id },
        data: {
          subscriptionStatus: 'pending',
          confirmToken,
          unsubscribeToken,
          source,
          confirmedAt: null,
          unsubscribedAt: null,
        },
      })
    } else {
      await subscribers.create({
        data: {
          email,
          subscriptionStatus: 'pending',
          confirmToken,
          unsubscribeToken,
          source,
        },
      })
    }

    const confirmUrl = `${siteUrl()}/newsletter/confirm?token=${confirmToken}`
    const message = confirmationEmail({ confirmUrl, siteUrl: siteUrl() })

    try {
      await sendLoggedEmail(strapi(), {
        template: 'newsletter-confirm',
        to: email,
        subject: message.subject,
        bodyText: message.text,
        bodyHtml: message.html,
        priority: 'auth',
        subscriberDocumentId: existing?.documentId,
        listUnsubscribeUrl: `${siteUrl()}/newsletter/unsubscribe?token=${unsubscribeToken}`,
      })
    } catch (error) {
      strapi().log.error(
        `[newsletter] could not queue confirmation: ${String(error)}`,
      )
    }

    return ctx.send({ status: 'pending' })
  },

  async confirm(ctx: any) {
    const token = String(ctx.query?.token ?? ctx.request.body?.token ?? '')
    if (!token) {
      return ctx.badRequest('Missing token.')
    }

    const subscriber = (await strapi()
      .db.query(SUBSCRIBER_UID)
      .findOne({
        where: { confirmToken: token },
      })) as { id: number; subscriptionStatus: string } | null

    if (!subscriber) {
      return ctx.notFound('This link is not valid.')
    }

    if (subscriber.subscriptionStatus !== 'confirmed') {
      await strapi()
        .db.query(SUBSCRIBER_UID)
        .update({
          where: { id: subscriber.id },
          data: {
            subscriptionStatus: 'confirmed',
            confirmedAt: new Date(),
            unsubscribedAt: null,
          },
        })
    }

    return ctx.send({ status: 'confirmed' })
  },

  async unsubscribe(ctx: any) {
    const token = String(ctx.query?.token ?? ctx.request.body?.token ?? '')
    if (!token) {
      return ctx.badRequest('Missing token.')
    }

    const subscriber = (await strapi()
      .db.query(SUBSCRIBER_UID)
      .findOne({
        where: { unsubscribeToken: token },
      })) as { id: number; subscriptionStatus: string } | null

    if (!subscriber) {
      return ctx.notFound('This link is not valid.')
    }

    if (subscriber.subscriptionStatus !== 'unsubscribed') {
      await strapi()
        .db.query(SUBSCRIBER_UID)
        .update({
          where: { id: subscriber.id },
          data: {
            subscriptionStatus: 'unsubscribed',
            unsubscribedAt: new Date(),
          },
        })
    }

    return ctx.send({ status: 'unsubscribed' })
  },

  /** Renders exactly what would be mailed, without queueing anything. */
  async preview(ctx: any) {
    const key = String(ctx.query?.key ?? '')
    const adminKey = process.env.EMAIL_ADMIN_KEY
    if (!adminKey || key !== adminKey) {
      return ctx.unauthorized('Not allowed.')
    }

    const type = ctx.query?.type ?? 'post'
    if (!isNewsletterKind(type)) {
      return ctx.badRequest('The type must be post or project.')
    }

    const isPost = type === 'post'
    const entry = await strapi()
      .db.query(isPost ? 'api::blog-post.blog-post' : 'api::project.project')
      .findOne({
        where: { slug: String(ctx.query?.slug ?? '') },
        populate: isPost
          ? ['coverImage', 'categories']
          : ['image', 'liveLinks'],
      })

    if (!entry) {
      return ctx.notFound('Entry not found.')
    }

    const options = {
      siteUrl: siteUrl(),
      unsubscribeUrl: `${siteUrl()}/newsletter/unsubscribe?token=preview`,
    }
    const message = isPost
      ? newsletterPostEmail(entry as NewsletterPost, options)
      : projectLaunchEmail(entry as NewsletterProject, options)

    ctx.type = 'text/html; charset=utf-8'
    return ctx.send(`<!doctype html><html><body style="margin:0;padding:24px;background:#eef1f5">
      <div style="max-width:640px;margin:0 auto 16px auto;font:13px/1.5 system-ui">
        <strong>Subject:</strong> ${esc(message.subject)}
      </div>
      <iframe style="width:100%;max-width:640px;height:900px;border:1px solid #ccc;background:#fff;display:block;margin:0 auto"
        srcdoc="${esc(message.html)}"></iframe>
    </body></html>`)
  },
}
