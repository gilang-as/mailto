import { handleEmail, ping, prepareDatabase, retryDue, requeueOrphans, type Env } from "./relay";

export default {
  async email(message, env, ctx) {
    // Storing is awaited: if it fails, the error is passed on and the sending server tries again.
    await prepareDatabase(env);
    const deliver = await handleEmail(message, env);
    if (deliver) ctx.waitUntil(deliver());
  },

  async scheduled(controller, env) {
    await prepareDatabase(env);
    if (controller.cron === "17 * * * *") await requeueOrphans(env);
    else await Promise.all([ping(env), retryDue(env)]);
  },
} satisfies ExportedHandler<Env>;
