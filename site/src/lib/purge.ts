/**
 * ניקוי יומי (Cron Trigger, src/worker.ts) – מבטיח את מה שמדיניות הפרטיות מתחייבת אליו גם כשאין פעילות באתר:
 * - קודי אימות (F10b), מוני הגבלה ועותקי הודעות (outbox): נמחקים אחרי 24 שעות.
 * - מכשירים שלא היו בשימוש 30 יום, והקשר שלהם לתורים (CASCADE ב-device_appointments): נמחקים.
 * - סשנים של אדמין שפג תוקפם.
 * אותם כללים כמו הניקוי שרץ בכל כתיבה (purgeOtp, purgeOldRateLimits, purgeOldOutbox, purgeStaleDevices) –
 * כאן הכל בפקודה אחת (batch), בלי תלות בקוד של העמודים.
 */
export const DAY_MS = 24 * 60 * 60 * 1000;
/** כמו DEVICE_IDLE_MS ב-manage.ts (30 יום מהשימוש האחרון) */
export const DEVICE_IDLE_DAYS = 30;

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

export interface PurgeResult {
  verificationCodes: number;
  rateLimits: number;
  outbox: number;
  devices: number;
  deviceLinks: number;
  adminSessions: number;
}

export async function runDailyPurge(db: D1Database, now: Date): Promise<PurgeResult> {
  const dayAgo = iso(new Date(now.getTime() - DAY_MS));
  const deviceCutoff = iso(new Date(now.getTime() - DEVICE_IDLE_DAYS * DAY_MS));
  const nowIso = iso(now);
  const res = await db.batch([
    db.prepare("DELETE FROM verification_codes WHERE created_at < ?1").bind(dayAgo),
    db.prepare("DELETE FROM rate_limits WHERE window_start < ?1").bind(dayAgo),
    db.prepare("DELETE FROM notification_outbox WHERE created_at < ?1").bind(dayAgo),
    // הקשרים נמחקים במפורש לפני המכשירים (גם אם foreign_keys כבוי), ואז המכשירים
    db
      .prepare("DELETE FROM device_appointments WHERE device_id IN (SELECT id FROM devices WHERE last_seen_at < ?1)")
      .bind(deviceCutoff),
    db.prepare("DELETE FROM devices WHERE last_seen_at < ?1").bind(deviceCutoff),
    db.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?1").bind(nowIso),
  ]);
  const n = (i: number) => Number((res[i] as { meta?: { changes?: number } })?.meta?.changes ?? 0);
  return {
    verificationCodes: n(0),
    rateLimits: n(1),
    outbox: n(2),
    deviceLinks: n(3),
    devices: n(4),
    adminSessions: n(5),
  };
}
