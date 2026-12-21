import { bindings, defineConfig } from "cf/config";
import d1 from "./d1-databases.json" with { type: "json" };

/**
 * הגדרות Cloudflare (מחליף את wrangler.jsonc בגרסאות החדשות של @astrojs/cloudflare).
 *
 * סביבות:
 * - כל mode שאינו "live" (כולל development ו-production של Vite) => staging.
 *   כך פריסה בטעות בלי --mode לא נוגעת ב-production.
 * - mode "live" => production. מותר רק אחרי שער 3 ובאישור הבעלים.
 *
 * סודות (מפתחות API) לא נכתבים כאן ולא בקוד. הם מוגדרים בפלטפורמה בלבד,
 * ומוצהרים כאן עם bindings.secret() רק כשמחברים ספק אמיתי. ראו docs/deployment.md.
 */
export default defineConfig((ctx) => {
  const isLive = ctx.mode === "live";
  const envName = isLive ? "production" : "staging";

  return {
    worker: {
      name: isLive ? "kobi-toledano-site" : "kobi-toledano-site-staging",
      compatibilityDate: "2026-12-01",
      compatibilityFlags: ["nodejs_compat"],
      observability: { enabled: true },
      env: {
        // מסד הנתונים. המזהים ב-d1-databases.json (לא סודיים).
        DB: bindings.d1(isLive ? d1.production : d1.staging),
        APP_ENV: bindings.text(envName),
        // "mock" = אין שליחה אמיתית: הודעות נרשמות בלוג ובטבלת notification_outbox.
        // יוחלף לספק אמיתי רק אחרי אישור הבעלים (שער 3).
        NOTIFY_MODE: bindings.text("mock"),
        // F8 – התחברות אדמין. הערכים מוגדרים כסודות בפלטפורמה (DevOps), ובפיתוח מקומי ב-.dev.vars.
        // ראו docs/deployment.md. בלי הסודות ההתחברות סגורה (503), ושאר האתר עובד כרגיל.
        ADMIN_PASSWORD_HASH: bindings.secret(),
        ADMIN_SESSION_SECRET: bindings.secret(),
      },
    },
  };
});
