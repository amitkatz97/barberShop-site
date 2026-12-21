import type {
  EmailMessage,
  EmailProvider,
  PushMessage,
  PushProvider,
  PushSubscriptionRecord,
  SendResult,
  SmsMessage,
  SmsProvider,
} from "./types";
import type { OutboxSink } from "./outbox";

/**
 * ספקים מדומים: לא שולחים כלום החוצה. כל הודעה נרשמת ב-outbox, ובלוג רק שורת סיכום בלי פרטים אישיים.
 * `failNext` מאפשר לבדוק התנהגות בכישלון ספק (F10: "שליחה שנכשלה").
 */
interface MockOptions {
  sink: OutboxSink;
  /** להדפיס ללוג (console). ברירת מחדל: כן. */
  log?: boolean;
}

abstract class MockBase {
  readonly name = "mock";
  /** מספר השליחות הבאות שייכשלו בכוונה (לבדיקות). */
  failNext = 0;

  constructor(protected readonly opts: MockOptions) {}

  protected async record(
    channel: "sms" | "email" | "push",
    recipient: string,
    body: string,
    subject?: string,
  ): Promise<SendResult> {
    const failed = this.failNext > 0;
    if (failed) this.failNext--;
    const status = failed ? "failed" : "sent";
    const error = failed ? "mock failure" : null;
    const id = await this.opts.sink.write({ channel, provider: this.name, recipient, subject, body, status, error });
    if (this.opts.log !== false) {
      // בלי תוכן ההודעה: הנושא והגוף כוללים שם וטלפון של לקוח (F6) או קישור אישי (F4).
      // התוכן נשמר רק ב-outbox (נמחק אחרי 24 שעות); בלוג – נמען מוסתר, סטטוס ומזהה השורה ב-outbox.
      console.log(`[notify:mock] ${channel} -> ${maskRecipient(recipient)} (${status}) outbox #${id ?? "-"}`);
    }
    return failed ? { ok: false, id, error: "mock failure" } : { ok: true, id };
  }
}

export class MockSmsProvider extends MockBase implements SmsProvider {
  send(m: SmsMessage) {
    return this.record("sms", m.to, m.body);
  }
}

export class MockEmailProvider extends MockBase implements EmailProvider {
  send(m: EmailMessage) {
    return this.record("email", m.to, m.text, m.subject);
  }
}

export class MockPushProvider extends MockBase implements PushProvider {
  send(sub: PushSubscriptionRecord, m: PushMessage) {
    return this.record("push", sub.endpoint, m.url ? `${m.body} (${m.url})` : m.body, m.title);
  }
}

/** בלוג לא מדפיסים טלפון או כתובת מלאים. */
export function maskRecipient(r: string): string {
  if (r.length <= 4) return "****";
  return `***${r.slice(-4)}`;
}

/** בלוג לא מדפיסים קודים סודיים: הקוד בקישור האישי (/my/<קוד>) מוחלף בכוכביות. */
export function redactSecrets(body: string): string {
  return body.replace(/\/my\/[A-Za-z0-9_-]+/g, "/my/***");
}
