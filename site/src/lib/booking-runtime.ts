import { env } from "cloudflare:workers";
import type { NotifyEnv } from "./notify";

export interface BookingEnv extends NotifyEnv {
  ipSecret: string | undefined;
  /** F6: מפתחות Web Push (סודות בפלטפורמה) */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  /** F6: כתובת המייל של הספר לגיבוי. לא מוגדר עד שער 3. */
  NOTIFY_EMAIL?: string;
  /**
   * F10b: "התור שלי" עם קוד ב-SMS פעיל רק כש-OTP_ENABLED="true" (staging עם הספק המדומה).
   * באתר החי – כבוי עד שספק ה-SMS יאושר (requirements, אינטגרציות). צריך גם סוד לגיבוב הקודים.
   */
  otpEnabled: boolean;
  /** סוד ל-HMAC של קודי האימות והמספרים: HASH_SECRET אם הוגדר, אחרת ADMIN_SESSION_SECRET (עם קידומות נפרדות). */
  otpSecret: string | undefined;
  /** כתובת התפעול של הסוכנות (OPS_EMAIL) – לתקרת ה-SMS ולכישלונות שליחה */
  opsEmail: string | null;
}

/** הגדרות מהסביבה של ה-Worker לזרימת ההזמנה (F4, F6). לשימוש רק בדפים שמרונדרים בשרת. */
export function bookingEnv(): BookingEnv {
  const e = env as {
    DB?: D1Database;
    NOTIFY_MODE?: string;
    ADMIN_SESSION_SECRET?: string;
    VAPID_PUBLIC_KEY?: string;
    VAPID_PRIVATE_KEY?: string;
    VAPID_SUBJECT?: string;
    NOTIFY_EMAIL?: string;
    OTP_ENABLED?: string;
    HASH_SECRET?: string;
    OPS_EMAIL?: string;
  };
  const otpSecret = e.HASH_SECRET?.trim() || e.ADMIN_SESSION_SECRET?.trim() || undefined;
  const ops = e.OPS_EMAIL?.trim();
  return {
    DB: e.DB,
    NOTIFY_MODE: e.NOTIFY_MODE,
    ipSecret: e.ADMIN_SESSION_SECRET?.trim() || undefined,
    VAPID_PUBLIC_KEY: e.VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY: e.VAPID_PRIVATE_KEY,
    VAPID_SUBJECT: e.VAPID_SUBJECT,
    NOTIFY_EMAIL: e.NOTIFY_EMAIL,
    otpEnabled: e.OTP_ENABLED?.trim() === "true" && Boolean(otpSecret),
    otpSecret,
    opsEmail: ops && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ops) ? ops : null,
  };
}
