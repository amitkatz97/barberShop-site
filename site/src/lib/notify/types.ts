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
}

export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushProvider {
  readonly name: string;
  send(subscription: PushSubscriptionRecord, message: PushMessage): Promise<SendResult>;
}

export interface Notifier {
  sms: SmsProvider;
  email: EmailProvider;
  push: PushProvider;
}
