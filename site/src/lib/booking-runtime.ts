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
  };
  return {
    DB: e.DB,
    NOTIFY_MODE: e.NOTIFY_MODE,
    ipSecret: e.ADMIN_SESSION_SECRET?.trim() || undefined,
    VAPID_PUBLIC_KEY: e.VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY: e.VAPID_PRIVATE_KEY,
    VAPID_SUBJECT: e.VAPID_SUBJECT,
    NOTIFY_EMAIL: e.NOTIFY_EMAIL,
  };
}
