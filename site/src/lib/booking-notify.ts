/**
 * F4: ה-SMS ללקוח אחרי קביעת תור, ו-F6: ההתראה לספר. רץ ברקע (ctx.waitUntil), אחרי שהתשובה כבר נשלחה,
 * כך שהוא לא מעכב את מסך האישור. כישלון בשליחה לא משפיע על התור (הוא כבר נשמר) ולא על מה שהלקוח רואה.
 * עד שער 3 הספק מדומה (NOTIFY_MODE=mock): לא יוצא שום דבר החוצה, ההודעה נרשמת ב-notification_outbox.
 */
import { createNotifier, type NotifyEnv } from "./notify";
import { confirmationSmsText } from "./booking-submit";
import { purgeOldRateLimits } from "./rate-limit";
import { D1OutboxSink } from "./notify/outbox";
import { cancelledMessage, changedMessage, newBookingMessage, notifyBarber, type BarberMessage, type BarberNotifyDeps, type BarberNotifyResult, type BookingDetails } from "./notify/barber";
import { WebPushProvider } from "./push/provider";
import { vapidFromEnv } from "./push/webpush";
import { purgeStaleDevices } from "./manage";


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
      // F10: גם מכשירים שלא היו בשימוש 30 יום (והקשר שלהם לתורים)
      await Promise.all([purgeOldOutbox(env.DB), purgeOldRateLimits(env.DB), purgeStaleDevices(env.DB, new Date())]);
    } catch {
      console.warn("booking: cleanup failed");
    }
  }
  return ok;
}

/* ---------------- F6: התראה לספר ---------------- */

export interface BarberEnv extends NotifyEnv {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  NOTIFY_EMAIL?: string;
}

/** התלויות לשליחה לספר מהסביבה: push אמיתי כשיש מפתחות VAPID, מייל מדומה (עד שער 3). */
export function barberDeps(env: BarberEnv & { DB: D1Database }, opts: { fetchImpl?: typeof fetch } = {}): BarberNotifyDeps {
  const vapid = vapidFromEnv(env);
  const sink = new D1OutboxSink(env.DB);
  const notifier = createNotifier(env, sink);
  const emailTo = env.NOTIFY_EMAIL?.trim();
  return {
    db: env.DB,
    push: vapid ? new WebPushProvider(vapid, opts) : null,
    email: notifier.email,
    emailTo: emailTo && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTo) ? emailTo : null,
    sink,
  };
}

/** לא זורק אף פעם. בלוג רק סוג ההודעה ומזהה התור – בלי שם וטלפון. */
export async function sendBarberNotification(
  env: BarberEnv,
  msg: BarberMessage,
  opts: { fetchImpl?: typeof fetch; deps?: BarberNotifyDeps } = {},
): Promise<BarberNotifyResult | null> {
  if (!env.DB && !opts.deps) return null;
  try {
    return await notifyBarber(opts.deps ?? barberDeps(env as BarberEnv & { DB: D1Database }, opts), msg);
  } catch (err) {
    console.warn(`notify: barber notification failed (${msg.kind}, appointment ${msg.appointmentId ?? "-"})`, (err as Error)?.name ?? "");
    return null;
  }
}

/** אחרי קביעת תור (F4 + F6): SMS ללקוח והתראה לספר, במקביל, ברקע. */
export async function afterBooking(env: BarberEnv, job: ConfirmationJob & Omit<BookingDetails, "appointmentId" | "phone" | "start">): Promise<void> {
  await Promise.all([
    sendBookingConfirmation(env, job),
    sendBarberNotification(
      env,
      newBookingMessage({ appointmentId: job.appointmentId, customerName: job.customerName, phone: job.phone, serviceName: job.serviceName, start: job.start }),
    ),
  ]);
}


/* ---------------- F10: ביטול ושינוי על ידי הלקוח ---------------- */

type Appt = { id: number; customerName: string; phone: string; serviceName: string; start: Date };

const details = (a: Appt): BookingDetails => ({
  appointmentId: a.id,
  customerName: a.customerName,
  phone: a.phone,
  serviceName: a.serviceName,
  start: a.start,
});

/** אחרי ביטול של הלקוח: התראה "תור בוטל" לספר (F6). ללקוח לא נשלח כלום. */
export async function afterCustomerCancel(env: BarberEnv, a: Appt): Promise<void> {
  await sendBarberNotification(env, cancelledMessage(details(a)));
}

/**
 * אחרי שינוי: SMS ללקוח עם היום והשעה החדשים והקישור, באותו פורמט של F4 (כישלון לא משנה את השינוי),
 * והתראה "תור שונה" לספר עם הקודם והחדש.
 */
export async function afterCustomerChange(env: BarberEnv, a: Appt, previousStart: Date, link: string): Promise<void> {
  await Promise.all([
    sendBookingConfirmation(env, { appointmentId: a.id, phone: a.phone, start: a.start, link }),
    sendBarberNotification(env, changedMessage(details(a), previousStart)),
  ]);
}
