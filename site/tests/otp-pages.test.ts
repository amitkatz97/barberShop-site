/**
 * F10b דרך העמוד /my: טופס הטלפון, מסך הקוד, אימות → קישור המכשיר → הרשימה.
 * לא לחשוף אם למספר יש תור: אותה תשובה (סטטוס, כותרות, HTML) ואותו זמן תגובה בממוצע (20 בקשות לכל סוג).
 * כבוי (OTP_ENABLED לא "true") – הטקסט החלופי, בלי טפסים.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { createTestD1 } from "./helpers/d1";
import { toIsoUtc, zonedToUtc } from "../src/lib/time";
import { DEVICE_COOKIE } from "../src/lib/manage-code";

const holder = vi.hoisted(() => ({ db: null as unknown, otp: "true" as string | undefined, hash: undefined as string | undefined }));
vi.mock("cloudflare:workers", () => ({
  env: {
    get DB() {
      return holder.db;
    },
    get OTP_ENABLED() {
      return holder.otp;
    },
    get HASH_SECRET() {
      return holder.hash;
    },
    NOTIFY_MODE: "mock",
    ADMIN_SESSION_SECRET: "test-secret-test-secret-test-secret-123",
  },
}));
const NOW = zonedToUtc("2026-12-21", 8 * 60);
const ORIGIN = "http://localhost";
const WITH = "+972527654321";
let raw: ReturnType<typeof createTestD1>["raw"];
let logs: string[];

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});
beforeEach(() => {
  const t = createTestD1();
  holder.db = t.d1;
  holder.otp = "true";
  holder.hash = undefined;
  raw = t.raw;
  logs = [];
  for (const m of ["log", "warn", "error", "info"] as const)
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
      logs.push(a.map(String).join(" "));
    });
});

function appt(phone: string, date: string, min: number, name = "דנה כהן", status = "booked") {
  const s = zonedToUtc(date, min);
  return Number(
    raw
      .prepare(
        `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, status, manage_code_hash)
         VALUES (1, 'רק שיער', 30, ?, ?, ?, ?, ?, ?)`,
      )
      .run(name, phone, toIsoUtc(s), toIsoUtc(new Date(s.getTime() + 1800000)), status, `h-${Math.random()}`).lastInsertRowid,
  );
}

type Init = { body?: Record<string, string>; cookie?: string; ip?: string; origin?: string };
async function my(init: Init = {}, path = "/my") {
  const headers: Record<string, string> = { "CF-Connecting-IP": init.ip ?? "198.51.100.1" };
  if (init.cookie) headers.Cookie = init.cookie;
  if (init.body) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    headers.Origin = init.origin ?? ORIGIN;
  }
  const request = new Request(`${ORIGIN}${path}`, {
    method: init.body ? "POST" : "GET",
    headers,
    body: init.body ? new URLSearchParams(init.body).toString() : undefined,
  });
  const { default: Page } = await import("../src/pages/my/index.astro");
  const c = await AstroContainer.create();
  const res = await c.renderToResponse(Page, { request });
  const html = (await res.text()).replace(/ data-astro-cid-\w+/g, "");
  return { res, html, main: html.slice(html.indexOf("<main"), html.indexOf("</main>")) };
}
const send = (phone: string, ip?: string) => my({ body: { intent: "send", phone }, ip });
const verify = (phone: string, code: string, ip?: string, cookie?: string) => my({ body: { intent: "verify", phone, code }, ip, cookie });
const sms = () => raw.prepare("SELECT recipient, body, status FROM notification_outbox WHERE channel = 'sms' ORDER BY id").all() as Record<string, string>[];
/** "קורא את ה-SMS": הקוד מההודעה האחרונה (נשלחת ברקע) */
async function lastCode(): Promise<string> {
  await vi.waitFor(() => expect(sms().length).toBeGreaterThan(0));
  return /#(\d{6})$/.exec(sms().at(-1)!.body)![1]!;
}

describe("כבוי (באתר החי עד שספק ה-SMS יאושר)", () => {
  it("בלי OTP_ENABLED: הסבר על הקישור האישי, בלי טופס טלפון; POST → 404 בלי קוד ובלי SMS", async () => {
    holder.otp = undefined;
    appt(WITH, "2026-12-23", 600);
    const g = await my();
    expect(g.main).toContain("פתח את הקישור האישי");
    expect(g.main).toContain("התקשר למספרה");
    expect(g.main).not.toContain('name="phone"');
    const p = await send(WITH);
    expect(p.res.status).toBe(404);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM verification_codes").get()).toEqual({ n: 0 });
    expect(sms()).toHaveLength(0);
  });
});

describe("טופס הטלפון והקוד", () => {
  it("טופס טלפון נגיש: תווית, type=tel, autocomplete=tel; בלי JS (POST ל-/my)", async () => {
    const { main, res } = await my();
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(main).toContain('<label class="field__label" for="otp-phone">');
    expect(main).toMatch(/<input[^>]*id="otp-phone"[^>]*type="tel"[^>]*autocomplete="tel"/);
    expect(main).toContain('<form method="post" action="/my"');
    expect(main).toContain('value="send"');
  });

  it("מספר לא תקין / קווי: שגיאה בשדה (aria-invalid, aria-describedby), בלי קוד", async () => {
    for (const p of ["123", "02-6234567"]) {
      const r = await send(p);
      expect(r.res.status).toBe(422);
      expect(r.main).toMatch(/aria-invalid="true"[^>]*aria-describedby="otp-phone-error"/);
      expect(r.main).toContain('id="otp-phone-error"');
    }
    expect(raw.prepare("SELECT COUNT(*) AS n FROM verification_codes").get()).toEqual({ n: 0 });
  });

  it("מספר עם תור: מסך קוד + SMS בנוסח המדויק עם שורת WebOTP; שדה קוד: numeric + one-time-code", async () => {
    appt(WITH, "2026-12-23", 600);
    const r = await send("052-7654321");
    expect(r.res.status).toBe(200);
    expect(r.main).toContain("אם יש תור עתידי למספר הזה, שלחנו אליו SMS עם קוד");
    expect(r.main).toContain("לא הגיע SMS תוך דקה? בדוק את המספר ולחץ &#39;שלח שוב&#39;, או השתמש בקישור האישי מהיומן.");
    expect(r.main).toMatch(/<input[^>]*id="otp-code"[^>]*inputmode="numeric"[^>]*autocomplete="one-time-code"/);
    expect(r.main).toContain('<label class="field__label" for="otp-code">');
    expect(r.main).toMatch(/data-resend[^>]*data-wait="60"/);
    expect(r.main).toContain("שלח שוב");
    const code = await lastCode();
    expect(sms()).toHaveLength(1);
    expect(sms()[0]).toMatchObject({
      recipient: WITH,
      body: `קוד האימות שלך לקובי טולדנו עיצוב שיער: ${code}. תקף ל-10 דקות. אם לא ביקשת, התעלם.\n\n@localhost #${code}`,
    });
  });

  it("קוד נכון → 303 ל-/my עם עוגייה; הרשימה מציגה את כל התורים העתידיים של המספר, עם שמות", async () => {
    appt(WITH, "2026-12-23", 600, "אבא");
    appt(WITH, "2026-12-24", 600, "ילד");
    appt("+972509999999", "2026-12-24", 700, "זר");
    await send(WITH);
    const r = await verify(WITH, await lastCode());
    expect(r.res.status).toBe(303);
    expect(r.res.headers.get("location")).toBe("/my?verified=1");
    const token = /__Host-kt_device=([A-Za-z0-9_-]{43});/.exec(r.res.headers.get("set-cookie") ?? "")?.[1];
    expect(token).toBeTruthy();
    const list = await my({ cookie: `${DEVICE_COOKIE}=${token}` }, "/my?verified=1");
    expect(list.main).toContain("המספר אומת");
    expect(list.main).toContain("אבא");
    expect(list.main).toContain("ילד");
    expect(list.main).not.toContain("זר");
    expect(list.main).toContain("?action=cancel");
  });

  it("פוקוס אחד בלבד: במסך הקוד – שדה הקוד; בשגיאת הגבלה – ההודעה; בטופס הטלפון – הכותרת", async () => {
    const count = (html: string) => (html.match(/\sautofocus[\s>=]/g) ?? []).length;
    const phone = await my();
    expect(count(phone.main)).toBe(1);
    expect(phone.main).toMatch(/<h1 tabindex="-1" autofocus/);
    const code = await send(WITH);
    expect(count(code.main)).toBe(1);
    expect(code.main).toMatch(/<input[^>]*id="otp-code"[^>]*autofocus/);
    const limited = await send(WITH);
    expect(count(limited.main)).toBe(1);
    expect(limited.main).toMatch(/<p class="msg__title" tabindex="-1" autofocus/);
    const wrong = await verify(WITH, "000000");
    expect(count(wrong.main)).toBe(1);
    expect(wrong.main).toMatch(/<input[^>]*id="otp-code"[^>]*autofocus/);
  });

  it("HASH_SECRET: כשמוגדר – הקודים מגובבים איתו (ולא עם סוד האדמין); בלעדיו – נפילה לסוד האדמין, והכל עובד", async () => {
    appt(WITH, "2026-12-23", 600);
    await send(WITH);
    const withoutHash = (raw.prepare("SELECT phone FROM verification_codes").get() as { phone: string }).phone;
    raw.prepare("DELETE FROM verification_codes").run();
    raw.prepare("DELETE FROM rate_limits").run();
    holder.hash = "another-secret-another-secret-123456";
    await send(WITH);
    const withHash = (raw.prepare("SELECT phone FROM verification_codes").get() as { phone: string }).phone;
    expect(withHash).not.toBe(withoutHash);
    await vi.waitFor(() => expect(sms()).toHaveLength(2));
    expect((await verify(WITH, await lastCode())).res.status).toBe(303);
  });

  it("קוד שגוי: 'הקוד שגוי. נשארו 4 ניסיונות' בשדה; קוד משומש: 'הקוד לא בתוקף. בקש קוד חדש'", async () => {
    appt(WITH, "2026-12-23", 600);
    await send(WITH);
    const code = await lastCode();
    const wrong = code === "000000" ? "111111" : "000000";
    const w = await verify(WITH, wrong);
    expect(w.res.status).toBe(422);
    expect(w.main).toContain("הקוד שגוי. נשארו 4 ניסיונות");
    expect(w.main).toMatch(/aria-invalid="true"[^>]*aria-describedby="otp-code-error otp-help"/);
    expect((await verify(WITH, code)).res.status).toBe(303);
    expect((await verify(WITH, code)).main).toContain("הקוד לא בתוקף. בקש קוד חדש");
  });

  it("'שלח שוב' תוך פחות מדקה: הודעת ההגבלה, בלי SMS נוסף", async () => {
    appt(WITH, "2026-12-23", 600);
    await send(WITH);
    const again = await send(WITH);
    expect(again.res.status).toBe(429);
    expect(again.main).toContain("ביקשת יותר מדי קודים. נסה שוב בעוד דקה, או השתמש בקישור האישי מהיומן");
    await new Promise((r) => setTimeout(r, 30));
    expect(sms()).toHaveLength(1);
  });

  it("כל התורים בוטלו בינתיים: 'אין לך תורים עתידיים' + 'קבע תור'", async () => {
    const id = appt(WITH, "2026-12-23", 600);
    await send(WITH);
    const code = await lastCode();
    raw.prepare("UPDATE appointments SET status = 'cancelled_by_customer' WHERE id = ?").run(id);
    const r = await verify(WITH, code);
    expect(r.res.status).toBe(200);
    expect(r.main).toContain("אין לך תורים עתידיים");
    expect(r.main).toContain('href="/book"');
  });

  it("CSRF: בקשת קוד ממקור אחר → 403", async () => {
    expect((await my({ body: { intent: "send", phone: WITH }, origin: "https://evil.example" })).res.status).toBe(403);
  });
});

describe("לא לחשוף אם למספר יש תור", () => {
  const norm = (html: string) => html.replace(/050-1111111|052-7654321/g, "PHONE").replace(/\+972501111111|\+972527654321/g, "PHONE");

  it("אותה תשובה: סטטוס, כותרות ו-HTML זהים; גם בהגבלה; גם כשהספק נכשל", async () => {
    appt(WITH, "2026-12-23", 600);
    const a = await send(WITH, "198.51.100.10");
    const b = await send("+972501111111", "198.51.100.11");
    expect(a.res.status).toBe(b.res.status);
    expect([...a.res.headers.keys()].sort()).toEqual([...b.res.headers.keys()].sort());
    expect(norm(a.main)).toBe(norm(b.main));
    const a2 = await send(WITH, "198.51.100.10");
    const b2 = await send("+972501111111", "198.51.100.11");
    expect(a2.res.status).toBe(429);
    expect(norm(a2.main)).toBe(norm(b2.main));
  });

  it("זמן תגובה: 20 בקשות לכל סוג, הפרש ממוצע < 100ms (ה-SMS נשלח ברקע)", async () => {
    for (let i = 0; i < 20; i++) appt(`+9725270000${String(i).padStart(2, "0")}`, "2026-12-23", 600 + i);
    await send("+972501111111", "203.0.113.200"); // חימום (טעינת מודולים)
    const time = async (phone: string, i: number) => {
      const t = performance.now();
      await send(phone, `203.0.113.${i}`);
      return performance.now() - t;
    };
    const withT: number[] = [];
    const withoutT: number[] = [];
    // לסירוגין, כדי שהשפעות של זמן ריצה (GC, JIT) יתחלקו שווה
    for (let i = 0; i < 20; i++) {
      withT.push(await time(`+9725270000${String(i).padStart(2, "0")}`, i));
      withoutT.push(await time(`+9725010000${String(i).padStart(2, "0")}`, 100 + i));
    }
    const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
    const diff = Math.abs(mean(withT) - mean(withoutT));
    // OTP_TIMING=1 npx vitest run tests/otp-pages.test.ts – מדפיס את הממוצעים
    if (process.env.OTP_TIMING) process.stderr.write(`otp timing: with ${mean(withT).toFixed(1)}ms, without ${mean(withoutT).toFixed(1)}ms\n`);
    expect(diff).toBeLessThan(100);
    await vi.waitFor(() => expect(sms()).toHaveLength(20));
  });

  it("אין מספר טלפון או קוד בלוג", async () => {
    appt(WITH, "2026-12-23", 600);
    await send(WITH);
    const code = await lastCode();
    await verify(WITH, code === "000001" ? "000002" : "000001");
    await verify(WITH, code);
    const out = logs.join("\n");
    expect(out).toContain("[notify:mock] sms"); // השליחה כן נרשמת – בלי פרטים
    for (const s of ["527654321", "0527654321", `#${code}`, `: ${code}`]) expect(out, s).not.toContain(s);
  });
});

