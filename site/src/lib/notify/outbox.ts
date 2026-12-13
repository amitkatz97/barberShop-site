import type { Channel } from "./types";

/** רשומה בטבלת notification_outbox. */
export interface OutboxEntry {
  channel: Channel;
  provider: string;
  recipient: string;
  subject?: string | null;
  body: string;
  status: "sent" | "failed";
  error?: string | null;
}

/** יעד לשמירת הודעות: D1 בסביבה, או זיכרון בבדיקות. */
export interface OutboxSink {
  write(entry: OutboxEntry): Promise<string>;
}

/** שומר לטבלת notification_outbox ב-D1. */
export class D1OutboxSink implements OutboxSink {
  constructor(private readonly db: D1Database) {}

  async write(e: OutboxEntry): Promise<string> {
    const row = await this.db
      .prepare(
        `INSERT INTO notification_outbox (channel, provider, recipient, subject, body, status, error)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id`,
      )
      .bind(e.channel, e.provider, e.recipient, e.subject ?? null, e.body, e.status, e.error ?? null)
      .first<{ id: number }>();
    return String(row?.id ?? "");
  }
}

/** שומר בזיכרון. לבדיקות ולפיתוח בלי מסד נתונים. */
export class MemoryOutboxSink implements OutboxSink {
  readonly entries: OutboxEntry[] = [];

  async write(e: OutboxEntry): Promise<string> {
    this.entries.push(e);
    return String(this.entries.length);
  }
}
