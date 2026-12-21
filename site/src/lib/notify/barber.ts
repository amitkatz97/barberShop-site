/**
 * F6 – התראה לספר: push לטלפון (Web Push), ומייל כגיבוי (הוחלט ע"י הבעלים 13.12.2026).
 *
 * - push לכל המכשירים הרשומים, עם ניסיון חוזר אחד בכישלון. מנוי שהספק מחזיר עליו 404/410 נמחק.
 * - אם אף push לא נמסר (כולם נכשלו, או שאין מכשיר רשום / אין מפתחות VAPID) – מייל לכתובת NOTIFY_EMAIL
 *   עם אותם פרטים. ספק המייל ייבחר ב-DevOps (שער 3); עד אז מדומה (notification_outbox).
 * - כל תוצאה נרשמת ב-notification_outbox. ב-push נרשם רק מזהה המנוי וסוג ההודעה, בלי פרטי הלקוח.
 * - ביטול על ידי הספר עצמו (F9) לא שולח התראה. ביטול ושינוי על ידי הלקוח (F10) ישתמשו ב-
 *   cancelledMessage / changedMessage.
 */
import { formatLocalMobile } from "../phone";
import { smsDate } from "../booking-submit";
import { formatLocalTime } from "../time";
import type { OutboxSink } from "./outbox";
import type { EmailProvider, PushProvider, PushSubscriptionRecord } from "./types";

export interface BookingDetails {
  appointmentId: number;
  customerName: string;
  /** E.164 */
  phone: string;
  serviceName: string;
  start: Date;
}

export type BarberMessageKind = "new" | "cancelled" | "changed" | "test";

export interface BarberMessage {
  kind: BarberMessageKind;
  appointmentId: number | null;
  /** כותרת ההתראה ונושא המייל */
  title: string;
  /** גוף ההתראה (קצר) */
  body: string;
  /** גוף המייל (מלא) */
  emailText: string;
  emailSubject: string;
  /** לאן לוחצים בהתראה */
  url: string;
}

/** "יום שלישי 22.12 ב-10:15" */
export function whenText(start: Date): string {
  return `${smsDate(start)} ב-${formatLocalTime(start)}`;
}

function lines(d: BookingDetails): { who: string; what: string } {
  return { who: `${d.customerName} · ${formatLocalMobile(d.phone)}`, what: `${d.serviceName} · ${whenText(d.start)}` };
}

function emailBody(heading: string, d: BookingDetails, extra: string[] = []): string {
  return [
    heading,
    "",
    `שם: ${d.customerName}`,
    `טלפון: ${formatLocalMobile(d.phone)}`,
    `תספורת: ${d.serviceName}`,
    ...(extra.length ? extra : [`יום ושעה: ${whenText(d.start)}`]),
    "",
    "כל התורים: מסך הניהול באתר (/admin).",
  ].join("\n");
}

const ADMIN_URL = "/admin";

export function newBookingMessage(d: BookingDetails): BarberMessage {
  const { who, what } = lines(d);
  return {
    kind: "new",
    appointmentId: d.appointmentId,
    title: "תור חדש",
    body: `${who}\n${what}`,
    emailSubject: `תור חדש: ${d.customerName}, ${whenText(d.start)}`,
    emailText: emailBody("נקבע תור חדש.", d),
    url: ADMIN_URL,
  };
}

/** F10: הלקוח ביטל. (ביטול של הספר עצמו – F9 – לא שולח התראה.) */
export function cancelledMessage(d: BookingDetails): BarberMessage {
  const { who, what } = lines(d);
  return {
    kind: "cancelled",
    appointmentId: d.appointmentId,
    title: "תור בוטל",
    body: `${who}\n${what}`,
    emailSubject: `תור בוטל: ${d.customerName}, ${whenText(d.start)}`,
    emailText: emailBody("לקוח ביטל תור.", d),
    url: ADMIN_URL,
  };
}

/** F10: הלקוח שינה את התור. d = התור החדש; previousStart = השעה הקודמת. */
export function changedMessage(d: BookingDetails, previousStart: Date): BarberMessage {
  return {
    kind: "changed",
    appointmentId: d.appointmentId,
    title: "תור שונה",
    body: `${d.customerName} · ${formatLocalMobile(d.phone)}\n${d.serviceName}\nהיה: ${whenText(previousStart)}\nעכשיו: ${whenText(d.start)}`,
    emailSubject: `תור שונה: ${d.customerName}, ${whenText(d.start)}`,
    emailText: emailBody("לקוח שינה תור.", d, [`היה: ${whenText(previousStart)}`, `עכשיו: ${whenText(d.start)}`]),
    url: ADMIN_URL,
  };
}

/** "שלח התראת בדיקה" במסך ההתראות. */
export function testMessage(): BarberMessage {
  return {
    kind: "test",
    appointmentId: null,
    title: "התראת בדיקה",
    body: "ההתראות פועלות. כך תיראה התראה על תור חדש.",
    emailSubject: "התראת בדיקה",
    emailText: "התראת בדיקה ממסך הניהול. כך יגיעו התראות כשה-push לא זמין.",
    url: "/admin/notifications",
  };
}

export function pushTag(m: BarberMessage): string {
  return m.appointmentId ? `appt-${m.appointmentId}` : `test-${Date.now()}`;
}

/* ---------------- שליחה ---------------- */

export interface StoredSubscription extends PushSubscriptionRecord {
  id: number;
}

export interface BarberNotifyDeps {
  db: D1Database;
  /** null = אין מפתחות VAPID (push כבוי) → ישר למייל */
  push: PushProvider | null;
  email: EmailProvider;
  /** NOTIFY_EMAIL. null = לא הוגדר */
  emailTo: string | null;
  sink: OutboxSink;
  /** השהיה לפני הניסיון החוזר (בבדיקות: 0) */
  retryDelayMs?: number;
  now?: Date;
}

export interface BarberNotifyResult {
  pushSent: number;
  pushFailed: number;
  removed: number;
  email: "sent" | "failed" | "not_needed" | "not_configured";
}

export async function listSubscriptions(db: D1Database): Promise<StoredSubscription[]> {
  const { results } = await db
    .prepare("SELECT id, endpoint, p256dh, auth FROM push_subscriptions ORDER BY id")
    .all<StoredSubscription>();
  return results;
}

function iso(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function notifyBarber(deps: BarberNotifyDeps, msg: BarberMessage): Promise<BarberNotifyResult> {
  const now = deps.now ?? new Date();
  const result: BarberNotifyResult = { pushSent: 0, pushFailed: 0, removed: 0, email: "not_needed" };
  const tag = msg.appointmentId ? `${msg.kind}:appointment:${msg.appointmentId}` : msg.kind;

  if (deps.push) {
    const subs = await listSubscriptions(deps.db);
    const message = { title: msg.title, body: msg.body, url: msg.url, tag: pushTag(msg) };
    await Promise.all(
      subs.map(async (s) => {
        const send = () => deps.push!.send(s, message);
        let r = await send();
        if (!r.ok && !r.gone) {
          await sleep(deps.retryDelayMs ?? 1500);
          r = await send();
        }
        if (r.gone) {
          result.removed++;
          await deps.db.prepare("DELETE FROM push_subscriptions WHERE id = ?1").bind(s.id).run();
        } else if (r.ok) {
          result.pushSent++;
          await deps.db.prepare("UPDATE push_subscriptions SET last_success_at = ?1 WHERE id = ?2").bind(iso(now), s.id).run();
        } else result.pushFailed++;
        // בלי פרטי לקוח ובלי ה-endpoint: רק איזה מנוי, איזו הודעה ומה קרה
        await deps.sink.write({
          channel: "push",
          provider: deps.push!.name,
          recipient: `subscription:${s.id}`,
          body: tag,
          status: r.ok ? "sent" : "failed",
          error: r.ok ? null : r.gone ? `gone (${r.status})` : `HTTP ${r.status ?? "network error"}`,
        });
      }),
    );
  }

  if (result.pushSent > 0) return result;

  // גיבוי: מייל עם אותם פרטים
  if (!deps.emailTo) {
    result.email = "not_configured";
    console.warn(`notify: no push delivered and NOTIFY_EMAIL is not set (${tag})`);
    await deps.sink.write({
      channel: "email",
      provider: "none",
      recipient: "(NOTIFY_EMAIL not set)",
      body: tag,
      status: "failed",
      error: "NOTIFY_EMAIL not set",
    });
    return result;
  }
  try {
    const r = await deps.email.send({ to: deps.emailTo, subject: msg.emailSubject, text: msg.emailText });
    result.email = r.ok ? "sent" : "failed";
  } catch {
    result.email = "failed";
  }
  if (result.email === "failed") console.warn(`notify: fallback email failed (${tag})`);
  return result;
}
