import { bindings, defineConfig, triggers } from "cf/config";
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
      // Astro מטפל בבקשות כרגיל; src/worker.ts מוסיף ניקוי תקופתי (scheduled) – ראו src/lib/purge.ts
      entrypoint: "./src/worker.ts",
      // ניקוי כל שעה בדקה 17 (Cron רץ ב-UTC), כדי שמחיקה "אחרי 24 שעות" (/privacy) תתקיים תוך שעה לכל היותר.
      // מדיניות הפרטיות מתחייבת: קודים, מונים ועותקי הודעות – 24 שעות; מכשירים – 30 יום בלי שימוש.
      triggers: [triggers.scheduled({ schedule: "17 * * * *" })],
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
        // F6 – התראות Web Push לספר. זוג מפתחות VAPID שמייצרים בעצמנו (scripts/vapid-keys.mjs),
        // מוגדרים כסודות בפלטפורמה (DevOps). בלי שניהם – אין push, וההתראה נשלחת למייל הגיבוי.
        VAPID_PUBLIC_KEY: bindings.secret(),
        VAPID_PRIVATE_KEY: bindings.secret(),
        // איך שירותי ה-push (Google/Apple/Mozilla) יכולים לפנות למפעיל האתר: כתובת האתר (לא סוד).
        // ל-production – יוגדר בשער 3 עם הדומיין הסופי; עד אז אין שם push (רק מייל גיבוי).
        ...(isLive ? {} : { VAPID_SUBJECT: bindings.text("https://kobi-toledano-site-staging.amitkatz97.workers.dev") }),
        // NOTIFY_EMAIL (כתובת המייל של הספר לגיבוי) – עוד לא מוגדר. ספק המייל נבחר בשער 3.
        // F10b – "התור שלי" ממכשיר אחר עם קוד ב-SMS. לפי הדרישות, עד שספק ה-SMS יאושר האפשרות לא פעילה באתר החי:
        // staging – פעיל עם הספק המדומה; production – כבוי. (OPS_EMAIL יוצהר כשיוגדר, ראו docs/deployment.md)
        OTP_ENABLED: bindings.text(isLive ? "false" : "true"),
        // F10b – סוד ל-HMAC של קודי האימות ושל המספרים בטבלת הקודים. מוגדר בפלטפורמה (DevOps).
        // בלעדיו – ADMIN_SESSION_SECRET עם קידומות נפרדות (האתר עובד כרגיל).
        HASH_SECRET: bindings.secret(),
      },
    },
  };
});
