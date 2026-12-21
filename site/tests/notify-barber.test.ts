/**
 * F6: התראה לספר – הודעות, push עם ניסיון חוזר, מחיקת מנויים שפגו, וגיבוי במייל.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestD1 } from "./helpers/d1";
import { zonedToUtc } from "../src/lib/time";
import {
  cancelledMessage,
  changedMessage,
  newBookingMessage,
  notifyBarber,
  testMessage,
  EMAIL_TIMEOUT_MS,
  PUSH_BUDGET_MS,
  RETRY_DELAY_MS,
  WORST_CASE_MS,
  type BarberNotifyDeps,
  type BookingDetails,
} from "../src/lib/notify/barber";
import { MemoryOutboxSink, MockEmailProvider, MockPushProvider } from "../src/lib/notify";
import type { PushProvider, SendResult } from "../src/lib/notify/types";
import { barberDeps, sendBarberNotification, sendBookingConfirmation } from "../src/lib/booking-notify";
import { b64urlEncode, PUSH_TIMEOUT_MS } from "../src/lib/push/webpush";

const D: BookingDetails = {
  appointmentId: 7,
  customerName: "דנה כהן",
  phone: "+972527654321",
  serviceName: "רק שיער",
  start: zonedToUtc("2026-12-22", 10 * 60 + 15),
};

describe("הודעות לספר", () => {
  it("תור חדש: שם, טלפון, סוג, יום ושעה", () => {
    const m = newBookingMessage(D);
    expect(m.title).toBe("תור חדש");
    expect(m.body).toBe("דנה כהן · 052-7654321\nרק שיער · יום שלישי 22.12 ב-10:15");
    expect(m.emailSubject).toBe("תור חדש: דנה כהן, יום שלישי 22.12 ב-10:15");
    expect(m.emailText).toContain("שם: דנה כהן");
    expect(m.emailText).toContain("טלפון: 052-7654321");
    expect(m.emailText).toContain("תספורת: רק שיער");
    expect(m.emailText).toContain("יום ושעה: יום שלישי 22.12 ב-10:15");
    expect(m.url).toBe("/admin");
  });

  it('F10: "תור בוטל" ו"תור שונה" עם הקודם והחדש', () => {
    const c = cancelledMessage(D);
    expect(c.title).toBe("תור בוטל");
    expect(c.body).toBe("דנה כהן · 052-7654321\nרק שיער · יום שלישי 22.12 ב-10:15");
    const ch = changedMessage({ ...D, start: zonedToUtc("2026-12-23", 9 * 60) }, D.start);
    expect(ch.title).toBe("תור שונה");
    expect(ch.body).toBe("דנה כהן · 052-7654321\nרק שיער\nהיה: יום שלישי 22.12 ב-10:15\nעכשיו: יום רביעי 23.12 ב-09:00");
    expect(ch.emailText).toContain("היה: יום שלישי 22.12 ב-10:15");
    expect(ch.emailText).toContain("עכשיו: יום רביעי 23.12 ב-09:00");
    expect(ch.emailText).not.toContain("יום ושעה:");
  });

  it("שעון קיץ", () => {
    expect(newBookingMessage({ ...D, start: new Date("2027-06-01T06:30:00Z") }).body).toContain("יום שלישי 1.6 ב-09:30");
  });
});

/* ---------------- שליחה ---------------- */

let d1: D1Database;
let raw: ReturnType<typeof createTestD1>["raw"];
beforeEach(() => {
  const t = createTestD1();
  d1 = t.d1;
  raw = t.raw;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

function addSub(n: number) {
  raw
    .prepare("INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES (?, 'p', 'a')")
    .run(`https://fcm.googleapis.com/fcm/send/device-${n}`);
}

/** ספק push מזויף: לכל endpoint רשימת תשובות לפי הסדר. */
function fakePush(script: Record<string, Partial<SendResult>[]>): PushProvider & { calls: string[] } {
  const calls: string[] = [];
  return {
    name: "fake",
    calls,
    async send(sub) {
      calls.push(sub.endpoint);
      const q = script[sub.endpoint] ?? [{ ok: true }];
      const r = q.length > 1 ? q.shift()! : q[0]!;
      return { ok: false, ...r };
    },
  };
}

function deps(push: PushProvider | null, emailTo: string | null = "barber@example.com") {
  const sink = new MemoryOutboxSink();
  const email = new MockEmailProvider({ sink, log: false });
  const d: BarberNotifyDeps = { db: d1, push, email, emailTo, sink, retryDelayMs: 0, now: new Date("2026-12-21T10:00:00Z") };
  return { d, sink };
}

const E = (n: number) => `https://fcm.googleapis.com/fcm/send/device-${n}`;

describe("notifyBarber", () => {
  it("push לכל המכשירים; נמסר → בלי מייל; last_success_at מתעדכן", async () => {
    addSub(1);
    addSub(2);
    const push = fakePush({});
    const { d, sink } = deps(push);
    const r = await notifyBarber(d, newBookingMessage(D));
    expect(r).toEqual({ pushSent: 2, pushFailed: 0, removed: 0, email: "not_needed" });
    expect(push.calls.sort()).toEqual([E(1), E(2)]);
    expect(sink.entries.filter((e) => e.channel === "email")).toHaveLength(0);
    expect(raw.prepare("SELECT last_success_at FROM push_subscriptions").all()).toEqual([
      { last_success_at: "2026-12-21T10:00:00Z" },
      { last_success_at: "2026-12-21T10:00:00Z" },
    ]);
  });

  it("כישלון ואז הצלחה: ניסיון חוזר אחד", async () => {
    addSub(1);
    const push = fakePush({ [E(1)]: [{ ok: false, status: 503 }, { ok: true }] });
    const { d } = deps(push);
    expect(await notifyBarber(d, newBookingMessage(D))).toMatchObject({ pushSent: 1, email: "not_needed" });
    expect(push.calls).toHaveLength(2);
  });

  it("404/410: המנוי נמחק, בלי ניסיון חוזר; אם אין אחר – מייל", async () => {
    addSub(1);
    addSub(2);
    const push = fakePush({ [E(1)]: [{ gone: true, status: 410 }], [E(2)]: [{ gone: true, status: 404 }] });
    const { d, sink } = deps(push);
    const r = await notifyBarber(d, newBookingMessage(D));
    expect(r).toEqual({ pushSent: 0, pushFailed: 0, removed: 2, email: "sent" });
    expect(push.calls).toHaveLength(2);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM push_subscriptions").get()).toEqual({ n: 0 });
    const mail = sink.entries.find((e) => e.channel === "email")!;
    expect(mail).toMatchObject({ recipient: "barber@example.com", subject: "תור חדש: דנה כהן, יום שלישי 22.12 ב-10:15", status: "sent" });
    expect(mail.body).toContain("טלפון: 052-7654321");
  });

  it("כל ה-push נכשלו (גם בניסיון החוזר) → מייל עם אותם פרטים", async () => {
    addSub(1);
    const push = fakePush({ [E(1)]: [{ ok: false, status: 500 }] });
    const { d, sink } = deps(push);
    expect(await notifyBarber(d, newBookingMessage(D))).toEqual({ pushSent: 0, pushFailed: 1, removed: 0, email: "sent" });
    expect(push.calls).toHaveLength(2);
    expect(sink.entries.filter((e) => e.channel === "email")).toHaveLength(1);
  });

  it("אין מכשיר רשום → מייל; אין מפתחות VAPID (push = null) → מייל", async () => {
    for (const push of [fakePush({}), null]) {
      const { d, sink } = deps(push);
      expect((await notifyBarber(d, newBookingMessage(D))).email).toBe("sent");
      expect(sink.entries.filter((e) => e.channel === "email")).toHaveLength(1);
    }
  });

  it("אין NOTIFY_EMAIL: נרשם כישלון ב-outbox, בלי לזרוק", async () => {
    const { d, sink } = deps(null, null);
    expect((await notifyBarber(d, newBookingMessage(D))).email).toBe("not_configured");
    expect(sink.entries).toEqual([
      expect.objectContaining({ channel: "email", status: "failed", error: "NOTIFY_EMAIL not set", body: "new:appointment:7" }),
    ]);
  });

  it("רישום push ב-outbox: בלי שם, טלפון או endpoint", async () => {
    addSub(1);
    const { d, sink } = deps(fakePush({ [E(1)]: [{ ok: false, status: 500 }] }));
    await notifyBarber(d, newBookingMessage(D));
    const pushRows = sink.entries.filter((e) => e.channel === "push");
    expect(pushRows).toEqual([
      expect.objectContaining({ provider: "fake", recipient: expect.stringMatching(/^subscription:\d+$/), body: "new:appointment:7", status: "failed", error: "HTTP 500" }),
    ]);
    expect(JSON.stringify(pushRows)).not.toMatch(/דנה|0527654321|972527654321|fcm\.googleapis/);
  });

  it("התראת בדיקה: בלי מזהה תור", async () => {
    addSub(1);
    const push = fakePush({});
    const sent: unknown[] = [];
    push.send = async (_s, m) => (sent.push(m), { ok: true });
    const { d } = deps(push);
    await notifyBarber(d, testMessage());
    expect(sent[0]).toMatchObject({ title: "התראת בדיקה", url: "/admin/notifications", tag: expect.stringMatching(/^test-/) });
  });
});

describe("Web Push אמיתי מול fetch מדומה (barberDeps)", () => {
  async function vapidEnv() {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    return {
      VAPID_PUBLIC_KEY: b64urlEncode(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer)),
      VAPID_PRIVATE_KEY: (await crypto.subtle.exportKey("jwk", pair.privateKey)).d!,
      VAPID_SUBJECT: "mailto:ops@example.com",
    };
  }
  async function realSub(endpoint: string) {
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const p256dh = b64urlEncode(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
    raw.prepare("INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES (?, ?, ?)").run(endpoint, p256dh, b64urlEncode(crypto.getRandomValues(new Uint8Array(16))));
  }

  it("410 מוחק את המנוי, 201 נמסר; בלי מייל", async () => {
    await realSub(E(1));
    await realSub(E(2));
    const fetchImpl = vi.fn(async (url: string) => new Response(null, { status: url === E(1) ? 410 : 201 }));
    const env = { DB: d1, NOTIFY_MODE: "mock", NOTIFY_EMAIL: "barber@example.com", ...(await vapidEnv()) };
    const r = await sendBarberNotification(env, newBookingMessage(D), { fetchImpl: fetchImpl as never });
    expect(r).toEqual({ pushSent: 1, pushFailed: 0, removed: 1, email: "not_needed" });
    expect(raw.prepare("SELECT endpoint FROM push_subscriptions").all()).toEqual([{ endpoint: E(2) }]);
    expect(raw.prepare("SELECT channel, status FROM notification_outbox ORDER BY id").all()).toEqual(
      expect.arrayContaining([{ channel: "push", status: "sent" }, { channel: "push", status: "failed" }]),
    );
  });

  it("בלי VAPID: אין push בכלל, מייל מדומה ל-NOTIFY_EMAIL", async () => {
    await realSub(E(1));
    const fetchImpl = vi.fn();
    const d = barberDeps({ DB: d1, NOTIFY_MODE: "mock", NOTIFY_EMAIL: "barber@example.com" }, { fetchImpl: fetchImpl as never });
    expect(d.push).toBeNull();
    expect((await notifyBarber({ ...d, retryDelayMs: 0 }, newBookingMessage(D))).email).toBe("sent");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(raw.prepare("SELECT channel, recipient, status FROM notification_outbox").all()).toEqual([
      { channel: "email", recipient: "barber@example.com", status: "sent" },
    ]);
  });

  it("מנוי במסד עם endpoint לא מורשה: לא נשלח, נמחק כמו 410, ועוברים למייל", async () => {
    await realSub("https://evil.example/push/1");
    await realSub(E(2));
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));
    const env = { DB: d1, NOTIFY_MODE: "mock", NOTIFY_EMAIL: "barber@example.com", ...(await vapidEnv()) };
    const r = await sendBarberNotification(env, newBookingMessage(D), { fetchImpl: fetchImpl as never });
    expect(r).toEqual({ pushSent: 1, pushFailed: 0, removed: 1, email: "not_needed" });
    expect(fetchImpl.mock.calls.map((c) => (c as unknown[])[0])).toEqual([E(2)]);
    expect(raw.prepare("SELECT endpoint FROM push_subscriptions").all()).toEqual([{ endpoint: E(2) }]);
    expect(raw.prepare("SELECT error FROM notification_outbox WHERE status = 'failed'").all()).toEqual([{ error: "gone (endpoint not allowed)" }]);
    // רק מנוי לא מורשה → אין push שנמסר → מייל
    raw.prepare("DELETE FROM push_subscriptions").run();
    await realSub("https://evil.example/push/2");
    const r2 = await sendBarberNotification(env, newBookingMessage(D), { fetchImpl: fetchImpl as never });
    expect(r2).toMatchObject({ pushSent: 0, removed: 1, email: "sent" });
  });

  it("NOTIFY_EMAIL לא תקין נחשב כלא מוגדר; שגיאה לא נזרקת החוצה", async () => {
    expect(barberDeps({ DB: d1, NOTIFY_EMAIL: "not-an-email" }).emailTo).toBeNull();
    const broken = { DB: { prepare: () => { throw new Error("db down"); } } as unknown as D1Database, VAPID_PUBLIC_KEY: "x" };
    expect(await sendBarberNotification(broken, newBookingMessage(D))).toBeNull();
  });
});

describe("תקציב זמן (waitUntil ~30s)", () => {
  it("המקרה הגרוע (push + ניסיון חוזר + מייל) נכנס בתקציב עם מרווח", () => {
    expect(PUSH_TIMEOUT_MS + RETRY_DELAY_MS).toBeLessThan(PUSH_BUDGET_MS);
    expect(WORST_CASE_MS).toBe(PUSH_BUDGET_MS + EMAIL_TIMEOUT_MS);
    expect(WORST_CASE_MS).toBeLessThanOrEqual(22_000);
  });

  it("כל המכשירים נתקעים (גם בלי לכבד timeout) → מחכים רק עד סוף התקציב, ואז מייל", async () => {
    addSub(1);
    addSub(2);
    addSub(3);
    const seen: (number | undefined)[] = [];
    const push: PushProvider = {
      name: "hang",
      send: (_s, _m, o) => {
        seen.push(o?.timeoutMs);
        return new Promise<SendResult>(() => {});
      },
    };
    const { d, sink } = deps(push);
    const t0 = Date.now();
    const r = await notifyBarber({ ...d, pushBudgetMs: 300, retryDelayMs: 0 }, newBookingMessage(D));
    const took = Date.now() - t0;
    expect(r).toEqual({ pushSent: 0, pushFailed: 3, removed: 0, email: "sent" });
    // במקביל: שלושה מכשירים לא מאריכים את הזמן; בלי ניסיון חוזר כשלא נשאר תקציב
    expect(took).toBeLessThan(1500);
    expect(seen).toHaveLength(3);
    expect(seen.every((t) => t !== undefined && t <= 300)).toBe(true);
    expect(sink.entries.filter((e) => e.channel === "push").map((e) => e.error)).toEqual(["HTTP network error", "HTTP network error", "HTTP network error"]);
  });

  it("ניסיון חוזר מקבל רק את הזמן שנשאר בתקציב", async () => {
    addSub(1);
    const seen: number[] = [];
    const push: PushProvider = {
      name: "slow",
      send: async (_s, _m, o) => {
        seen.push(o!.timeoutMs!);
        return { ok: false, status: 500 };
      },
    };
    const { d } = deps(push);
    await notifyBarber({ ...d, pushBudgetMs: 10_000, retryDelayMs: 0 }, newBookingMessage(D));
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(PUSH_TIMEOUT_MS);
    expect(seen[1]).toBeLessThanOrEqual(10_000);
  });

  it("ספק מייל שנתקע → failed אחרי ה-timeout, לא תקוע", async () => {
    const { d } = deps(null);
    const email = { name: "hang", send: () => new Promise<SendResult>(() => {}) };
    const t0 = Date.now();
    const r = await notifyBarber({ ...d, email, emailTimeoutMs: 100 }, newBookingMessage(D));
    expect(r.email).toBe("failed");
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it("WebPushProvider אמיתי עם fetch שנתקע → abort, ואז מייל", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const p256dh = b64urlEncode(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
    raw.prepare("INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES (?, ?, ?)").run(E(1), p256dh, b64urlEncode(crypto.getRandomValues(new Uint8Array(16))));
    const v = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
    const env = {
      DB: d1,
      NOTIFY_MODE: "mock",
      NOTIFY_EMAIL: "barber@example.com",
      VAPID_PUBLIC_KEY: b64urlEncode(new Uint8Array((await crypto.subtle.exportKey("raw", v.publicKey)) as ArrayBuffer)),
      VAPID_PRIVATE_KEY: (await crypto.subtle.exportKey("jwk", v.privateKey)).d!,
      VAPID_SUBJECT: "mailto:ops@example.com",
    };
    let aborted = 0;
    const hang = (_u: string, init: RequestInit) =>
      new Promise<Response>((_, reject) =>
        init.signal!.addEventListener("abort", () => {
          aborted++;
          reject(init.signal!.reason);
        }),
      );
    const d = barberDeps(env, { fetchImpl: hang as never });
    const r = await notifyBarber({ ...d, pushBudgetMs: 400, retryDelayMs: 0 }, newBookingMessage(D));
    expect(aborted).toBeGreaterThanOrEqual(1);
    expect(r).toMatchObject({ pushSent: 0, pushFailed: 1, email: "sent" });
  });
});

describe("בלי פרטים אישיים בלוג (QA F6)", () => {
  it("מייל גיבוי, SMS אישור ופוש מדומים: אין שם, טלפון, כתובת מלאה או תוכן בלוג", async () => {
    vi.restoreAllMocks();
    const lines: string[] = [];
    const cap = (...a: unknown[]) => {
      lines.push(a.map(String).join(" "));
    };
    vi.spyOn(console, "log").mockImplementation(cap);
    vi.spyOn(console, "warn").mockImplementation(cap);
    vi.spyOn(console, "error").mockImplementation(cap);
    vi.spyOn(console, "info").mockImplementation(cap);

    // מייל גיבוי דרך הנתיב האמיתי (barberDeps + MockEmailProvider עם לוג)
    const env = { DB: d1, NOTIFY_MODE: "mock", NOTIFY_EMAIL: "kobi.barber@example.com" };
    const r = await sendBarberNotification(env, newBookingMessage(D));
    expect(r?.email).toBe("sent");
    // כל ההודעות לספר (גם בלי NOTIFY_EMAIL → אזהרה)
    await sendBarberNotification({ DB: d1, NOTIFY_MODE: "mock" }, changedMessage(D, new Date("2026-12-20T08:00:00Z")));
    // SMS אישור ללקוח
    await sendBookingConfirmation(env, { appointmentId: 7, phone: D.phone, start: D.start, link: "https://x.example/my/SECRETCODE123" });
    // ספק push מדומה (endpoint = סוד)
    const sink = new MemoryOutboxSink();
    await new MockPushProvider({ sink }).send(
      { endpoint: "https://fcm.googleapis.com/fcm/send/SECRET-ENDPOINT", p256dh: "p", auth: "a" },
      { title: "תור חדש", body: newBookingMessage(D).body },
    );

    const out = lines.join("\n");
    expect(lines.length).toBeGreaterThan(0);
    for (const pii of ["דנה", "כהן", "7654321", "972527654321", "052-7654321", "kobi.barber", "SECRETCODE123", "SECRET-ENDPOINT", "רק שיער", "תור חדש"])
      expect(out, pii).not.toContain(pii);
    // התוכן עדיין נשמר ב-outbox (נמחק אחרי 24 שעות)
    expect((raw.prepare("SELECT body FROM notification_outbox WHERE channel = 'email'").get() as { body: string }).body).toContain("דנה כהן");
  });
});
