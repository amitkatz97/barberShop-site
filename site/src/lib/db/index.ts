import { env } from "cloudflare:workers";

/**
 * גישה למסד הנתונים D1 (binding בשם DB, מוגדר ב-cloudflare.config.ts).
 * לשימוש רק בדפים/נקודות קצה שמרונדרים בשרת (prerender = false).
 */
export function getDb(): D1Database {
  const db = (env as { DB?: D1Database }).DB;
  if (!db) throw new Error("D1 binding 'DB' is missing. Check cloudflare.config.ts.");
  return db;
}
