import type { Core } from '@strapi/strapi';

import { drain } from './email/outbox';
import { markExistingPostsAsSent, registerNewsletter } from './email/newsletter';

function startDrainLoop(strapi: Core.Strapi) {
  const minutes = Number(process.env.EMAIL_DRAIN_INTERVAL_MINUTES ?? 5);
  if (!Number.isFinite(minutes) || minutes <= 0) return;

  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const result = await drain(strapi);
      if (result.considered > 0) {
        strapi.log.info(
          `[email] drain: ${result.sent} sent, ${result.failed} failed, ${result.deferred} deferred`
        );
      }
    } catch (error) {
      strapi.log.error(`[email] drain failed: ${String(error)}`);
    } finally {
      running = false;
    }
  }, minutes * 60 * 1000);

  timer.unref?.();
}

export default {
  /**
   * An asynchronous register function that runs before
   * your application is initialized.
   *
   * This gives you an opportunity to extend code.
   */
  register(/* { strapi }: { strapi: Core.Strapi } */) {},

  /**
   * An asynchronous bootstrap function that runs before
   * your application gets started.
   *
   * This gives you an opportunity to set up your data model,
   * run jobs, or perform some special logic.
   */
  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    await markExistingPostsAsSent(strapi);
    registerNewsletter(strapi);
    startDrainLoop(strapi);
  },
};
