import { handleEmail, prepareDatabase, retryDue, requeueOrphans, type Env } from "./relay";

export default {
  async email(message, env, ctx) {
    // Penyimpanan di-await: kalau gagal, error diteruskan dan server pengirim mencoba lagi.
    await prepareDatabase(env);
    const deliver = await handleEmail(message, env);
    if (deliver) ctx.waitUntil(deliver());
  },

  async scheduled(controller, env) {
    await prepareDatabase(env);
    if (controller.cron === "17 * * * *") await requeueOrphans(env);
    else await retryDue(env);
  },
} satisfies ExportedHandler<Env>;
