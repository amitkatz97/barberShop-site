import { env } from "cloudflare:workers";
import type { NotifyEnv } from "./notify";

/** הגדרות מהסביבה של ה-Worker לזרימת ההזמנה (F4). לשימוש רק בדפים שמרונדרים בשרת. */
export function bookingEnv(): NotifyEnv & { ipSecret: string | undefined } {
  const e = env as { DB?: D1Database; NOTIFY_MODE?: string; ADMIN_SESSION_SECRET?: string };
  return { DB: e.DB, NOTIFY_MODE: e.NOTIFY_MODE, ipSecret: e.ADMIN_SESSION_SECRET?.trim() || undefined };
}
