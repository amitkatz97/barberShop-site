/**
 * נקודת הכניסה של ה-Worker: הטיפול של Astro בבקשות (fetch) כמו שהוא, ובנוסף ניקוי יומי (scheduled)
 * שמופעל מ-Cron Trigger (cloudflare.config.ts). ראו src/lib/purge.ts ו-docs/deployment.md.
 */
import astro from "@astrojs/cloudflare/entrypoints/server";
import { runDailyPurge } from "./lib/purge";

interface CronEnv {
  DB?: D1Database;
}

export default {
  fetch: astro.fetch,
  async scheduled(controller: ScheduledController, env: CronEnv, ctx: ExecutionContext): Promise<void> {
    if (!env.DB) {
      console.error("cron: no DB binding");
      return;
    }
    ctx.waitUntil(
      runDailyPurge(env.DB, new Date(controller.scheduledTime)).then(
        // רק מספרים – בלי פרטים אישיים
        (r) => console.log(`cron purge (${controller.cron}): ${JSON.stringify(r)}`),
        (err) => console.error("cron purge failed", (err as Error)?.message ?? "unknown error"),
      ),
    );
  },
};
