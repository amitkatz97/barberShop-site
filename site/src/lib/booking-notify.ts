/**
 * F4: ה-SMS ללקוח אחרי קביעת תור. רץ ברקע (ctx.waitUntil), אחרי שהתשובה כבר נשלחה,
 * כך שהוא לא מעכב את מסך האישור. כישלון בשליחה לא משפיע על התור (הוא כבר נשמר) ולא על מה שהלקוח רואה.
 * עד שער 3 הספק מדומה (NOTIFY_MODE=mock): לא יוצא שום דבר החוצה, ההודעה נרשמת ב-notification_outbox.
 */
import { createNotifier, type NotifyEnv } from "./notify";
import { confirmationSmsText } from "./booking-submit";
import { purgeOldRateLimits } from "./rate-limit";

export interface ConfirmationJob {
  appointmentId: number;
  /** E.164 */
  phone: string;
  start: Date;
  link: string;
}

/** מוחק מתיבת היוצא הודעות בנות יותר מ-24 שעות (פרטיות: הטלפון והקישור לא נשמרים שם לאורך זמן). */
export async function purgeOldOutbox(db: D1Database, now: Date = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  await db.prepare("DELETE FROM notification_outbox WHERE created_at < ?1").bind(cutoff).run();
}

/** לא זורק אף פעם. בלוג רק מזהה התור – בלי טלפון, שם או קישור. */
export async function sendBookingConfirmation(env: NotifyEnv, job: ConfirmationJob): Promise<boolean> {
  let ok = false;
  try {
    const notifier = createNotifier(env);
    const r = await notifier.sms.send({ to: job.phone, body: confirmationSmsText(job.start, job.link) });
    ok = r.ok;
    if (!r.ok) console.warn(`booking: confirmation SMS failed for appointment ${job.appointmentId}`);
  } catch {
    console.warn(`booking: confirmation SMS threw for appointment ${job.appointmentId}`);
  }
  if (env.DB) {
    try {
      await Promise.all([purgeOldOutbox(env.DB), purgeOldRateLimits(env.DB)]);
    } catch {
      console.warn("booking: cleanup failed");
    }
  }
  return ok;
}
