/**
 * ניקוי יומי (Cron Trigger): מה שמדיניות הפרטיות מבטיחה נמחק גם בלי פעילות באתר.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createTestD1 } from "./helpers/d1";
import { runDailyPurge } from "../src/lib/purge";

vi.mock("@astrojs/cloudflare/entrypoints/server", () => ({ default: { fetch: vi.fn(async () => new Response("astro")) } }));

const NOW = new Date("2026-12-22T00:17:00Z");
const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
let d1: D1Database;
let raw: ReturnType<typeof createTestD1>["raw"];
const count = (t: string) => (raw.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;

function seed() {
  for (const [h, tag] of [
    [25, "old"],
    [23, "new"],
  ] as const) {
    raw.prepare("INSERT INTO verification_codes (phone, code_hash, expires_at, created_at) VALUES (?, 'h', ?, ?)").run(tag, ago(h - 0.2), ago(h));
    raw.prepare("INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1)").run(tag, ago(h));
    raw.prepare("INSERT INTO notification_outbox (channel, provider, recipient, body, status, created_at) VALUES ('sms', 'mock', ?, 'b', 'sent', ?)").run(tag, ago(h));
  }
  const appt = Number(
    raw
      .prepare(
        `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, status, manage_code_hash)
         VALUES (1, 'רק שיער', 30, 'דנה', '+972527654321', '2027-01-04T08:00:00Z', '2027-01-04T08:30:00Z', 'booked', 'x')`,
      )
      .run().lastInsertRowid,
  );
  for (const [days, hash] of [
    [31, "stale"],
    [29, "fresh"],
  ] as const) {
    const id = Number(raw.prepare("INSERT INTO devices (token_hash, created_at, last_seen_at) VALUES (?, ?, ?)").run(hash, ago(days * 24), ago(days * 24)).lastInsertRowid);
    raw.prepare("INSERT INTO device_appointments (device_id, appointment_id, created_at) VALUES (?, ?, ?)").run(id, appt, ago(days * 24));
  }
  raw.prepare("INSERT INTO admin_sessions (token_hash, expires_at) VALUES ('expired', ?), ('valid', ?)").run(ago(1), ago(-24));
}

beforeEach(() => {
  ({ d1, raw } = createTestD1());
});

describe("runDailyPurge", () => {
  it("מוחק רק את מה שעבר את הזמן: 24 שעות לקודים/מונים/הודעות, 30 יום למכשירים וקשריהם, סשנים שפגו", async () => {
    seed();
    const r = await runDailyPurge(d1, NOW);
    expect(r).toEqual({ verificationCodes: 1, rateLimits: 1, outbox: 1, deviceLinks: 1, devices: 1, adminSessions: 1 });
    expect(raw.prepare("SELECT phone FROM verification_codes").all()).toEqual([{ phone: "new" }]);
    expect(raw.prepare("SELECT bucket FROM rate_limits").all()).toEqual([{ bucket: "new" }]);
    expect(raw.prepare("SELECT recipient FROM notification_outbox").all()).toEqual([{ recipient: "new" }]);
    expect(raw.prepare("SELECT token_hash FROM devices").all()).toEqual([{ token_hash: "fresh" }]);
    expect(count("device_appointments")).toBe(1);
    expect(raw.prepare("SELECT token_hash FROM admin_sessions").all()).toEqual([{ token_hash: "valid" }]);
    // התורים עצמם לא נמחקים
    expect(count("appointments")).toBe(1);
  });

  it("ריצה חוזרת – לא מוחקת עוד כלום; מסד ריק – בלי שגיאה", async () => {
    seed();
    await runDailyPurge(d1, NOW);
    expect(await runDailyPurge(d1, NOW)).toEqual({ verificationCodes: 0, rateLimits: 0, outbox: 0, deviceLinks: 0, devices: 0, adminSessions: 0 });
    ({ d1, raw } = createTestD1());
    await expect(runDailyPurge(d1, NOW)).resolves.toBeTruthy();
  });
});

describe("נקודת הכניסה של ה-Worker", () => {
  it("fetch הוא של Astro בלי שינוי; scheduled מריץ את הניקוי ב-waitUntil ורושם רק מספרים", async () => {
    const astro = (await import("@astrojs/cloudflare/entrypoints/server")).default;
    const worker = (await import("../src/worker")).default;
    expect(worker.fetch).toBe(astro.fetch);
    seed();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const pending: Promise<unknown>[] = [];
    await worker.scheduled({ cron: "17 * * * *", scheduledTime: NOW.getTime(), noRetry() {} } as ScheduledController, { DB: d1 }, {
      waitUntil: (p: Promise<unknown>) => pending.push(p),
      passThroughOnException() {},
    } as unknown as ExecutionContext);
    await Promise.all(pending);
    expect(count("verification_codes")).toBe(1);
    expect(log.mock.calls.flat().join(" ")).toMatch(/^cron purge \(17 \* \* \* \*\): \{"verificationCodes":1,/);
    log.mockRestore();
  });

  it("בלי DB – לא זורק", async () => {
    const worker = (await import("../src/worker")).default;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      worker.scheduled({ cron: "x", scheduledTime: NOW.getTime() } as ScheduledController, {}, { waitUntil() {} } as unknown as ExecutionContext),
    ).resolves.toBeUndefined();
    err.mockRestore();
  });

  it("ההגדרה: entrypoint = src/worker.ts ו-Cron יומי ב-01:17 UTC (03:17 שעון ישראל בחורף, 04:17 בקיץ)", () => {
    const cfg = readFileSync(join(import.meta.dirname, "..", "cloudflare.config.ts"), "utf-8");
    expect(cfg).toContain('entrypoint: "./src/worker.ts"');
    expect(cfg).toContain('triggers.scheduled({ schedule: "17 * * * *" })');
  });
});
