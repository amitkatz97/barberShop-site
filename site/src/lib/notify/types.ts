/**
 * ממשקים לשליחת הודעות. כל ספק אמיתי (SMS, מייל, push) יממש את אותו ממשק,
 * כך שהחלפה מהמדומה לאמיתי לא משנה את קוד הפיצ'רים.
 *
 * אין כאן ספק אמיתי. חיבור לספק רק אחרי אישור הבעלים (שער 3), והמפתחות יוגדרו כסודות בפלטפורמה.
 */

export type Channel = "sms" | "email" | "push";

export interface SendResult {
  ok: boolean;
  /** מזהה ההודעה אצל הספק (או ב-outbox במדומה). */
  id?: string;
  error?: string;
  /** תשובת HTTP של הספק (push) */
  status?: number;
  /** push: המנוי כבר לא קיים (404/410) – למחוק אותו */
  gone?: boolean;
}

export interface SmsMessage {
  /** נייד ישראלי בפורמט E.164, למשל +972501234567 (כך נשמר בתור, F4). */
  to: string;
  body: string;
}

export interface SmsProvider {
  readonly name: string;
  send(message: SmsMessage): Promise<SendResult>;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<SendResult>;
}

export interface PushMessage {
  title: string;
  body: string;
  /** לאן ללחוץ בהתראה, למשל /admin. */
  url?: string;
  /** התראה עם אותו tag מחליפה את הקודמת במקום להצטבר */
  tag?: string;
}

export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushProvider {
  readonly name: string;
  /** timeoutMs: זמן מקסימלי לניסיון אחד (F6: התקציב של waitUntil) */
  send(subscription: PushSubscriptionRecord, message: PushMessage, opts?: { timeoutMs?: number }): Promise<SendResult>;
}

export interface Notifier {
  sms: SmsProvider;
  email: EmailProvider;
  push: PushProvider;
}
