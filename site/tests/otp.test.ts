/**
 * F10b – קוד אימות ב-SMS: הלוגיקה. לפי טבלת הדרישות הלא-פונקציונליות:
 * 6 ספרות, 10 דקות, שימוש אחד, נשמר כגיבוב, 5 ניסיונות; ההגבלות לפי F10 (גם למספר בלי תור); עד 200 SMS ביממה;
 * ניסיון חוזר אחד בשגיאת ספק; 3 כישלונות ב-15 דקות → מייל לתפעול.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestD1 } from "./helpers/d1";
import { toIsoUtc, zonedToUtc } from "../src/lib/time";
import {
  generateOtp,
  normalizeOtpInput,
  OTP_IP_HOUR,
  otpSmsText,
  purgeOtp,
  requestCode,
  sendOtp,
  SMS_CAP_BUCKET,
  tooManyText,
  verifyCode,
  wrongCodeText,
  type SendDeps,
} from "../src/lib/otp";
import { MemoryOutboxSink, MockEmailProvider, MockSmsProvider } from "../src/lib/notify";
import { windowStart } from "../src/lib/rate-limit";

const NOW = zonedToUtc("2026-12-21", 8 * 60);
const SECRET = "test-secret-test-secret-test-secret-123";
const WITH = "+972527654321"; // יש לו תור עתידי
const WITHOUT = "+972501111111"; // אין לו
let d1: D1Database;
let raw: ReturnType<typeof createTestD1>["raw"];

beforeEach(() => {
  const t = createTestD1();
  d1 = t.d1;
  raw = t.raw;
});

function appt(phone: string, date: string, min: number, status = "booked") {
  const s = zonedToUtc(date, min);
  return Number(
    raw
      .prepare(
        `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, status, manage_code_hash)
         VALUES (1, 'רק שיער', 30, 'דנה', ?, ?, ?, ?, ?)`,
      )
      .run(phone, toIsoUtc(s), toIsoUtc(new Date(s.getTime() + 1800000)), status, `h-${Math.random()}`).lastInsertRowid,
  );
}
const deps = (now = NOW, ip = "198.51.100.1") => ({ db: d1, secret: SECRET, now, ip });
const at = (sec: number) => new Date(NOW.getTime() + sec * 1000);
const codes = () => raw.prepare("SELECT * FROM verification_codes ORDER BY id").all() as Record<string, string | number | null>[];

/** הקוד שנוצר – ישירות מ-job (רק למספר עם תור) */
async function sendFor(phone: string, now = NOW, ip?: string) {
  const r = await requestCode(deps(now, ip), phone);
  if (r.kind !== "sent") throw new Error(`expected sent, got ${r.kind}`);
  return r;
}

describe("הקוד", () => {
  it("6 ספרות ממחולל קריפטוגרפי, כולל אפסים מובילים; פיזור סביר", () => {
    const seen = new Set<string>();
    let leadingZero = 0;
    for (let i = 0; i < 5000; i++) {
      const c = generateOtp();
      expect(c).toMatch(/^\d{6}$/);
      seen.add(c);
      if (c.startsWith("0")) leadingZero++;
    }
    expect(seen.size).toBeGreaterThan(4900);
    expect(leadingZero).toBeGreaterThan(300); // ~10%
  });

  it("קלט הקוד: רווחים, מקף וספרות ערביות-הודיות מתקבלים; אחר – לא", () => {
    expect(normalizeOtpInput("123 456")).toBe("123456");
    expect(normalizeOtpInput("123-456")).toBe("123456");
    expect(normalizeOtpInput("١٢٣٤٥٦")).toBe("123456");
    expect(normalizeOtpInput("12345")).toBeNull();
    expect(normalizeOtpInput("12345a")).toBeNull();
  });

  it("תוכן ה-SMS: הטקסט מהדרישה + שורת WebOTP; בלי פרטי תור ובלי קישור", () => {
    expect(otpSmsText("012345", "kobi.example")).toBe(
      "קוד האימות שלך לקובי טולדנו עיצוב שיער: 012345. תקף ל-10 דקות. אם לא ביקשת, התעלם.\n\n@kobi.example #012345",
    );
  });

  it("במסד: לא המספר ולא הקוד – רק HMAC", async () => {
    appt(WITH, "2026-12-23", 600);
    const r = await sendFor(WITH);
    const row = codes()[0]!;
    expect(row.phone).not.toContain("7654321");
    expect(row.code_hash).not.toContain(r.job!.code);
    expect(String(row.code_hash)).toMatch(/^[0-9a-f]{64}$/);
    expect(row.expires_at).toBe(toIsoUtc(at(600)));
  });
});

describe("בקשת קוד – אותו דבר למספר עם תור ובלי תור", () => {
  it("נייד לא ישראלי / קווי / שגוי → נדחה בלי לבדוק תור ובלי לספור", async () => {
    for (const p of ["02-6234567", "+15551234567", "abc", ""]) {
      expect((await requestCode(deps(), p)).kind).toBe("invalid_phone");
    }
    expect(codes()).toHaveLength(0);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM rate_limits").get()).toEqual({ n: 0 });
  });

  it("עם תור: sent + job; בלי תור / תור שעבר / מבוטל: sent בלי job – ונוצר קוד בשני המקרים", async () => {
    appt(WITH, "2026-12-23", 600);
    appt("+972502222222", "2026-12-20", 600); // עבר
    appt("+972503333333", "2026-12-23", 600, "cancelled_by_customer");
    const a = await requestCode(deps(), "052-7654321");
    expect(a).toMatchObject({ kind: "sent", phone: WITH, waitSec: 60, job: { to: WITH } });
    for (const p of [WITHOUT, "+972502222222", "+972503333333"]) {
      expect(await requestCode(deps(), p)).toEqual({ kind: "sent", phone: p, waitSec: 60, job: null });
    }
    expect(codes()).toHaveLength(4);
  });

  it.each([
    ["עם תור", WITH],
    ["בלי תור", WITHOUT],
  ])("הגבלות לפי מספר (%s): 60 שניות, 3 בשעה, 5 ביממה – ההודעה עם הזמן הנכון", async (_l, phone) => {
    appt(WITH, "2026-12-30", 600);
    const req = (sec: number) => requestCode(deps(at(sec), `198.51.100.${sec % 200}`), phone);
    expect((await req(0)).kind).toBe("sent");
    expect(await req(30)).toEqual({ kind: "limited", phone, retryAfterSec: 30 });
    expect((await req(61)).kind).toBe("sent");
    expect((await req(122)).kind).toBe("sent");
    // 4 בשעה – חסום עד שהראשון יוצא מהשעה
    expect(await req(200)).toEqual({ kind: "limited", phone, retryAfterSec: 3400 });
    expect((await req(3601)).kind).toBe("sent");
    expect((await req(3700)).kind).toBe("sent");
    // 6 ביממה – חסום עד 24 שעות אחרי הראשון
    const r = await req(7300);
    expect(r).toEqual({ kind: "limited", phone, retryAfterSec: 86400 - 7300 });
    expect(codes()).toHaveLength(5);
  });

  it("הגבלה לפי IP: 10 בשעה (גם למספרים שונים ובלי תור), ה-11 נחסם בלי קוד; 30 ביממה", async () => {
    for (let i = 0; i < OTP_IP_HOUR.limit; i++) expect((await requestCode(deps(at(i)), `+9725010000${String(i).padStart(2, "0")}`)).kind).toBe("sent");
    const r = await requestCode(deps(at(20)), "+972501000099");
    expect(r.kind).toBe("limited");
    expect(codes()).toHaveLength(10);
    // מכתובת אחרת – עובד
    expect((await requestCode(deps(at(21), "203.0.113.5"), "+972501000099")).kind).toBe("sent");
    // יממה: 30 מאותה כתובת, בשעות שונות
    const ip = "203.0.113.77";
    let sent = 0;
    for (let h = 0; h < 4; h++)
      for (let i = 0; i < 10; i++) {
        const x = await requestCode(deps(at(h * 3600 + i), ip), `+97250200${h}${String(i).padStart(3, "0")}`);
        if (x.kind === "sent") sent++;
      }
    expect(sent).toBe(30);
  });

  it("תקרה יומית 200: מעבר לה – אותה הודעה לשני סוגי המספרים, ולא נוצר קוד", async () => {
    appt(WITH, "2026-12-23", 600);
    raw.prepare("INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 200)").run(SMS_CAP_BUCKET, toIsoUtc(windowStart(NOW, 86400)));
    expect(await requestCode(deps(), WITH)).toEqual({ kind: "cap", phone: WITH });
    expect(await requestCode(deps(NOW, "198.51.100.2"), WITHOUT)).toEqual({ kind: "cap", phone: WITHOUT });
    expect(codes()).toHaveLength(0);
  });

  it("טקסט ההגבלה", () => {
    expect(tooManyText(30)).toBe("ביקשת יותר מדי קודים. נסה שוב בעוד דקה, או השתמש בקישור האישי מהיומן");
    expect(tooManyText(3400)).toBe("ביקשת יותר מדי קודים. נסה שוב בעוד 57 דקות, או השתמש בקישור האישי מהיומן");
  });
});

describe("אימות", () => {
  it("קוד נכון → התורים העתידיים של המספר (כולל שבוטל ע״י המספרה); פעם שנייה – לא בתוקף", async () => {
    const a = appt(WITH, "2026-12-24", 600);
    const b = appt(WITH, "2026-12-22", 600);
    const shop = appt(WITH, "2026-12-25", 600, "cancelled_by_shop");
    appt(WITH, "2026-12-20", 600); // עבר
    appt(WITH, "2026-12-26", 600, "cancelled_by_customer");
    appt("+972509999999", "2026-12-24", 700); // מספר אחר
    const { job } = await sendFor(WITH);
    expect(await verifyCode(deps(at(30)), "0527654321", job!.code)).toEqual({ kind: "ok", phone: WITH, appointmentIds: [b, a, shop] });
    expect(await verifyCode(deps(at(40)), WITH, job!.code)).toEqual({ kind: "expired" });
  });

  it("אחרי 10 דקות – לא בתוקף", async () => {
    appt(WITH, "2026-12-24", 600);
    const { job } = await sendFor(WITH);
    expect(await verifyCode(deps(at(601)), WITH, job!.code)).toEqual({ kind: "expired" });
  });

  it("קוד חדש מבטל את הקודם", async () => {
    appt(WITH, "2026-12-24", 600);
    const first = await sendFor(WITH);
    const second = await sendFor(WITH, at(61));
    expect(await verifyCode(deps(at(70)), WITH, first.job!.code)).toMatchObject({ kind: first.job!.code === second.job!.code ? "ok" : "expired" });
    expect((await verifyCode(deps(at(71)), WITH, second.job!.code)).kind).toBe(first.job!.code === second.job!.code ? "expired" : "ok");
  });

  it("5 ניסיונות: 'נשארו 4…1', השגוי החמישי מבטל, והשישי נדחה גם עם הקוד הנכון", async () => {
    appt(WITH, "2026-12-24", 600);
    const { job } = await sendFor(WITH);
    const wrong = job!.code === "000000" ? "111111" : "000000";
    const seen = [];
    for (let i = 0; i < 5; i++) seen.push(await verifyCode(deps(at(10 + i)), WITH, wrong));
    expect(seen).toEqual([
      { kind: "wrong", remaining: 4 },
      { kind: "wrong", remaining: 3 },
      { kind: "wrong", remaining: 2 },
      { kind: "wrong", remaining: 1 },
      { kind: "expired" },
    ]);
    expect(await verifyCode(deps(at(20)), WITH, job!.code)).toEqual({ kind: "expired" });
    expect(wrongCodeText(4)).toBe("הקוד שגוי. נשארו 4 ניסיונות");
    expect(wrongCodeText(1)).toBe("הקוד שגוי. נשאר ניסיון אחד");
  });

  it("ניחושים מקבילים: לא יותר מ-5 ניסיונות לקוד", async () => {
    appt(WITH, "2026-12-24", 600);
    const { job } = await sendFor(WITH);
    const guesses = Array.from({ length: 30 }, (_, i) => String(i).padStart(6, "0")).filter((g) => g !== job!.code);
    await Promise.all(guesses.map((g, i) => verifyCode(deps(at(5), `198.51.100.${i + 10}`), WITH, g)));
    expect(codes()[0]!.attempts).toBe(5);
    expect(await verifyCode(deps(at(6)), WITH, job!.code)).toEqual({ kind: "expired" });
  });

  it("20 קודים שגויים מאותה כתובת בשעה → חסימה, גם עם קוד נכון למספר אחר; מכתובת אחרת – עובד", async () => {
    appt(WITH, "2026-12-24", 600);
    for (let i = 0; i < 20; i++) await verifyCode(deps(at(i), "192.0.2.9"), `+9725030000${String(i).padStart(2, "0")}`, "123456");
    const { job } = await sendFor(WITH, at(30));
    const r = await verifyCode(deps(at(40), "192.0.2.9"), WITH, job!.code);
    expect(r.kind).toBe("blocked");
    expect((await verifyCode(deps(at(41), "192.0.2.10"), WITH, job!.code)).kind).toBe("ok");
  });

  it("קוד ישן אחרי 'שלח שוב': 'לא בתוקף', בלי לשרוף ניסיון של הקוד החדש ובלי לספור ל-IP", async () => {
    appt(WITH, "2026-12-24", 600);
    const first = await sendFor(WITH);
    let second = await sendFor(WITH, at(61));
    for (let t = 122; second.job!.code === first.job!.code; t += 61) second = await sendFor(WITH, at(t)); // צירוף מקרים נדיר
    const old = first.job!.code;
    for (let i = 0; i < 3; i++) expect(await verifyCode(deps(at(70 + i)), WITH, old)).toEqual({ kind: "expired" });
    expect(codes().at(-1)!.attempts).toBe(0);
    expect(raw.prepare("SELECT COALESCE(SUM(count), 0) AS n FROM rate_limits WHERE bucket LIKE 'otp-verify%'").get()).toEqual({ n: 0 });
    // הקוד החדש עדיין עם 5 ניסיונות
    const wrong = ["000000", "111111"].find((c) => c !== second.job!.code && c !== old)!;
    expect(await verifyCode(deps(at(80)), WITH, wrong)).toEqual({ kind: "wrong", remaining: 4 });
    expect((await verifyCode(deps(at(81)), WITH, second.job!.code)).kind).toBe("ok");
  });

  it("קוד משומש, גם אחרי שנשלח קוד חדש: 'לא בתוקף' בלי לשרוף ניסיון", async () => {
    appt(WITH, "2026-12-24", 600);
    const first = await sendFor(WITH);
    expect((await verifyCode(deps(at(5)), WITH, first.job!.code)).kind).toBe("ok");
    const second = await sendFor(WITH, at(61));
    if (second.job!.code !== first.job!.code) {
      expect(await verifyCode(deps(at(70)), WITH, first.job!.code)).toEqual({ kind: "expired" });
      expect(codes().at(-1)!.attempts).toBe(0);
    }
  });

  it("חסימת IP אטומית: 40 ניחושים שגויים במקביל מאותה כתובת → בדיוק 20 נספרים, השאר חסומים", async () => {
    for (let i = 0; i < 40; i++) await requestCode(deps(at(i), `10.0.${i}.1`), `+9725040000${String(i).padStart(2, "0")}`);
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => verifyCode(deps(at(100), "192.0.2.99"), `+9725040000${String(i).padStart(2, "0")}`, "123456")),
    );
    const blocked = results.filter((r) => r.kind === "blocked").length;
    expect(blocked).toBe(20);
    const attempts = (raw.prepare("SELECT SUM(attempts) AS n FROM verification_codes").get() as { n: number }).n;
    expect(attempts).toBe(20);
  });

  it("קוד נכון לא נספר בחסימת ה-IP", async () => {
    appt(WITH, "2026-12-24", 600);
    const { job } = await sendFor(WITH);
    expect((await verifyCode(deps(at(5)), WITH, job!.code)).kind).toBe("ok");
    expect(raw.prepare("SELECT COALESCE(SUM(count), 0) AS n FROM rate_limits WHERE bucket LIKE 'otp-verify%'").get()).toEqual({ n: 0 });
  });

  it("קוד לא בפורמט – לא צורך ניסיון", async () => {
    appt(WITH, "2026-12-24", 600);
    await sendFor(WITH);
    expect(await verifyCode(deps(), WITH, "12")).toEqual({ kind: "bad_format" });
    expect(codes()[0]!.attempts).toBe(0);
  });
});

describe("שליחה (ברקע)", () => {
  function sendDeps(over: Partial<SendDeps> = {}) {
    const sink = new MemoryOutboxSink();
    const sms = new MockSmsProvider({ sink, log: false });
    const email = new MockEmailProvider({ sink, log: false });
    return { sink, sms, email, d: { db: d1, sms, email, opsEmail: "ops@example.com", host: "kobi.example", now: NOW, ...over } as SendDeps };
  }

  it("שגיאת ספק → ניסיון חוזר אחד; שתי שגיאות → נכשל, בלי שהלקוח יודע", async () => {
    const x = sendDeps();
    x.sms.failNext = 1;
    expect(await sendOtp(x.d, { to: WITH, code: "123456" })).toBe("sent");
    expect(x.sink.entries.map((e) => e.status)).toEqual(["failed", "sent"]);
    const y = sendDeps();
    y.sms.failNext = 2;
    expect(await sendOtp(y.d, { to: WITH, code: "123456" })).toBe("failed");
    expect(y.sink.entries).toHaveLength(2);
  });

  it("3 כישלונות בתוך 15 דקות → מייל אחד לתפעול, בלי מספר ובלי קוד", async () => {
    const x = sendDeps();
    x.sms.failNext = 8;
    for (let i = 0; i < 4; i++) await sendOtp(x.d, { to: WITH, code: "123456" });
    const mails = x.sink.entries.filter((e) => e.channel === "email");
    expect(mails).toHaveLength(1);
    expect(mails[0]!.recipient).toBe("ops@example.com");
    expect(mails[0]!.body).not.toMatch(/7654321|123456/);
  });

  it("תקרה: ה-200 נשלח + מייל לתפעול פעם אחת; ה-201 לא נשלח", async () => {
    raw.prepare("INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 199)").run(SMS_CAP_BUCKET, toIsoUtc(windowStart(NOW, 86400)));
    const x = sendDeps();
    expect(await sendOtp(x.d, { to: WITH, code: "123456" })).toBe("sent");
    expect(await sendOtp(x.d, { to: WITH, code: "123456" })).toBe("cap");
    expect(x.sink.entries.filter((e) => e.channel === "sms")).toHaveLength(1);
    expect(x.sink.entries.filter((e) => e.channel === "email")).toHaveLength(1);
  });

  it("בלי OPS_EMAIL: רק שורה בלוג, בלי פרטים", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const x = sendDeps({ opsEmail: null });
    x.sms.failNext = 6;
    for (let i = 0; i < 3; i++) await sendOtp(x.d, { to: WITH, code: "123456" });
    const out = warn.mock.calls.flat().join("\n");
    expect(out).toContain("ops alert");
    expect(out).not.toMatch(/7654321|123456/);
    warn.mockRestore();
  });
});

it("ניקוי: קודים ורישומי הגבלה בני יותר מ-24 שעות נמחקים", async () => {
  await requestCode(deps(), WITHOUT);
  await purgeOtp(d1, at(86400 + 3600));
  expect(codes()).toHaveLength(0);
  expect(raw.prepare("SELECT COUNT(*) AS n FROM rate_limits").get()).toEqual({ n: 0 });
});
