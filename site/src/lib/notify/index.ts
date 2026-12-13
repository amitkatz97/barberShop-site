import { D1OutboxSink, MemoryOutboxSink, type OutboxSink } from "./outbox";
import { MockEmailProvider, MockPushProvider, MockSmsProvider } from "./mock";
import type { Notifier } from "./types";

export * from "./types";
export { MemoryOutboxSink, D1OutboxSink } from "./outbox";
export { MockSmsProvider, MockEmailProvider, MockPushProvider } from "./mock";

export interface NotifyEnv {
  NOTIFY_MODE?: string;
  DB?: D1Database;
}

/**
 * מחזיר את ספקי ההודעות לפי הסביבה.
 * כרגע קיים רק "mock". ספק אמיתי יתווסף כאן אחרי אישור הבעלים, עם מפתח מסוד בפלטפורמה.
 */
export function createNotifier(env: NotifyEnv, sink?: OutboxSink): Notifier {
  const mode = env.NOTIFY_MODE ?? "mock";
  if (mode !== "mock") {
    throw new Error(`NOTIFY_MODE "${mode}" is not implemented yet. Only "mock" is available.`);
  }
  const outbox = sink ?? (env.DB ? new D1OutboxSink(env.DB) : new MemoryOutboxSink());
  return {
    sms: new MockSmsProvider({ sink: outbox }),
    email: new MockEmailProvider({ sink: outbox }),
    push: new MockPushProvider({ sink: outbox }),
  };
}
