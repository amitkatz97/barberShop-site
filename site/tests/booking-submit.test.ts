/**
 * F4: שמירה אטומית, שעות חלופיות, הגבלת קצב, קוד אישי ו-SMS. "עכשיו" קבוע: ב׳ 21.12.2026 08:00 בישראל.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestD1 } from "./helpers/d1";
import { zonedToUtc } from "../src/lib/time";
import {
  alternativeSlots,
  BOOKING_RATE_LIMIT,
  confirmationSmsText,
  insertAppointment,
  parseDetailsForm,
  submitBooking,
  type DetailsForm,
  type NewAppointment,
} from "../src/lib/booking-submit";
import {
  deviceCookie,
  findByManageCode,
  generateDeviceToken,
  codeFromFormKey,
  generateFormKey,
  generateManageCode,
  hashDeviceToken,
  hashManageCode,
  ipBucket,
  isWellFormedManageCode,
  manageUrl,
  MANAGE_CODE_RATE_LIMIT,
} from "../src/lib/manage-code";
import { availableDays, type DaySlots } from "../src/lib/availability";
import { sendBookingConfirmation } from "../src/lib/booking-notify";
import { redactSecrets } from "../src/lib/notify/mock";

const NOW = zonedToUtc("2026-12-21", 8 * 60);
const at = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return zonedToUtc(date, h * 60 + m);
};

let d1: D1Database;
let raw: ReturnType<typeof createTestD1>["raw"];

beforeEach(() => {
  const t = createTestD1();
  d1 = t.d1;
  raw = t.raw;
});

/** א׳–ה׳ 08:00–13:00 */
function seedHours() {
  for (const wd of [0, 1, 2, 3, 4]) raw.prepare("INSERT INTO weekly_hours (weekday, start_min, end_min) VALUES (?, 480, 780)").run(wd);
}

const svc = { id: 1, name: "תספורת מלאה", durationMin: 45 };
let seq = 0;
function appt(startHHMM: string, endHHMM: string, extra: Partial<NewAppointment> = {}): NewAppointment {
  return {
    service: svc,
    name: "ישראל",
    phone: "+972501234567",
    start: at("2026-12-22", startHHMM),
    end: at("2026-12-22", endHHMM),
    manageCodeHash: `hash-${++seq}`,
    deviceHash: null,
    now: NOW,
    ...extra,
  };
}
const count = () => (raw.prepare("SELECT COUNT(*) AS n FROM appointments WHERE status = 'booked'").get() as { n: number }).n;

describe("שמירה אטומית – מניעת תור כפול (F4)", () => {
  it("50 בקשות מקבילות לאותה שעה: בדיוק אחת נשמרת", async () => {
    const results = await Promise.all(Array.from({ length: 50 }, () => insertAppointment(d1, appt("10:00", "10:45"))));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === "conflict")).toBe(true);
    expect(count()).toBe(1);
  });

  it("שתי בקשות מקבילות לשעות חופפות (לא אותה התחלה): רק אחת", async () => {
    const [a, b] = await Promise.all([
      insertAppointment(d1, appt("10:00", "10:45")),
      insertAppointment(d1, appt("10:30", "11:00")),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(count()).toBe(1);
  });

  it("הבדיקה במסד עצמו: חפיפה נדחית גם בלי בדיקה מוקדמת בקוד", async () => {
    expect((await insertAppointment(d1, appt("10:00", "10:45"))).ok).toBe(true);
    for (const [s, e] of [
      ["09:30", "10:15"], // חופף בתחילה
      ["10:15", "10:30"], // בתוך
      ["10:40", "11:10"], // חופף בסוף
      ["09:00", "12:00"], // עוטף
    ] as const) {
      expect((await insertAppointment(d1, appt(s, e))).ok, `${s}-${e}`).toBe(false);
    }
    expect(count()).toBe(1);
  });

  it("צמוד מותר (בלי הפסקה בין תורים): לפני ואחרי", async () => {
    expect((await insertAppointment(d1, appt("10:00", "10:45"))).ok).toBe(true);
    expect((await insertAppointment(d1, appt("10:45", "11:15"))).ok).toBe(true);
    expect((await insertAppointment(d1, appt("09:30", "10:00"))).ok).toBe(true);
    expect(count()).toBe(3);
  });

  it("חופף לחסימה – נדחה; צמוד לחסימה – מותר", async () => {
    raw
      .prepare("INSERT INTO availability_blocks (starts_at, ends_at, reason) VALUES (?, ?, 'x')")
      .run("2026-12-22T09:00:00Z", "2026-12-22T10:00:00Z"); // 11:00–12:00 בישראל
    expect((await insertAppointment(d1, appt("10:30", "11:15"))).ok).toBe(false);
    expect((await insertAppointment(d1, appt("11:30", "11:45"))).ok).toBe(false);
    expect((await insertAppointment(d1, appt("10:15", "11:00"))).ok).toBe(true);
    expect((await insertAppointment(d1, appt("12:00", "12:30"))).ok).toBe(true);
  });

  it("תור מבוטל לא תופס את השעה", async () => {
    expect((await insertAppointment(d1, appt("10:00", "10:45"))).ok).toBe(true);
    raw.prepare("UPDATE appointments SET status = 'cancelled_by_customer'").run();
    expect((await insertAppointment(d1, appt("10:00", "10:45"))).ok).toBe(true);
  });

  it("גיבוי (migrations/0004): אינדקס ייחודי על שעת ההתחלה של תורים פעילים", () => {
    const ins = raw.prepare(
      `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, status, manage_code_hash)
       VALUES (1, 'x', 30, 'x', '+972500000000', '2026-12-22T08:00:00Z', '2026-12-22T08:30:00Z', ?, ?)`,
    );
    ins.run("booked", "a");
    expect(() => ins.run("booked", "b")).toThrow(/UNIQUE constraint failed: appointments\.starts_at/);
    ins.run("cancelled_by_shop", "c"); // מבוטל – מותר
  });

  it("נשמר: שם, טלפון E.164, זמנים ב-UTC, גיבוב הקוד (לא הקוד)", async () => {
    const code = generateManageCode();
    const r = await insertAppointment(d1, appt("10:00", "10:45", { manageCodeHash: await hashManageCode(code) }));
    expect(r.ok).toBe(true);
    const row = raw.prepare("SELECT * FROM appointments").get() as Record<string, unknown>;
    expect(row).toMatchObject({
      service_id: 1,
      service_name: "תספורת מלאה",
      duration_min: 45,
      customer_name: "ישראל",
      customer_phone: "+972501234567",
      starts_at: "2026-12-22T08:00:00Z",
      ends_at: "2026-12-22T08:45:00Z",
      status: "booked",
      created_at: "2026-12-21T06:00:00Z",
    });
    expect(row.manage_code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(code);
  });

  it("מכשיר: נשמר רק גיבוב, ומקושר לתור; אותו מכשיר לשני תורים", async () => {
    const token = generateDeviceToken();
    const deviceHash = await hashDeviceToken(token);
    expect((await insertAppointment(d1, appt("10:00", "10:45", { deviceHash }))).ok).toBe(true);
    expect((await insertAppointment(d1, appt("11:00", "11:30", { deviceHash }))).ok).toBe(true);
    const devices = raw.prepare("SELECT token_hash FROM devices").all() as { token_hash: string }[];
    expect(devices).toEqual([{ token_hash: deviceHash }]);
    expect(deviceHash).not.toContain(token);
    expect((raw.prepare("SELECT COUNT(*) AS n FROM device_appointments").get() as { n: number }).n).toBe(2);
  });

  it("מכשיר: תור שנדחה לא יוצר מכשיר ולא קישור", async () => {
    expect((await insertAppointment(d1, appt("10:00", "10:45"))).ok).toBe(true);
    const deviceHash = await hashDeviceToken(generateDeviceToken());
    expect((await insertAppointment(d1, appt("10:00", "10:45", { deviceHash }))).ok).toBe(false);
    expect((raw.prepare("SELECT COUNT(*) AS n FROM devices").get() as { n: number }).n).toBe(0);
    expect((raw.prepare("SELECT COUNT(*) AS n FROM device_appointments").get() as { n: number }).n).toBe(0);
  });
});

describe("submitBooking – כל הזרימה", () => {
  const form = (patch: Partial<DetailsForm> = {}): DetailsForm => ({
    serviceId: 1,
    day: "2026-12-22",
    time: "10:15",
    name: "ישראל ישראלי",
    phone: "050-1234567",
    formKey: null,
    timeInvalid: false,
    ...patch,
  });
  const ctx = (bucket = "booking:ip:test") => ({ db: d1, now: NOW, rateBucket: bucket, deviceToken: generateDeviceToken() });

  it("הצלחה: תור נשמר עם טלפון מנורמל, ומוחזר קוד אישי תקין", async () => {
    seedHours();
    const r = await submitBooking(ctx(), form());
    expect(r.kind).toBe("booked");
    if (r.kind !== "booked") return;
    expect(isWellFormedManageCode(r.code)).toBe(true);
    expect(r.phone).toBe("+972501234567");
    const row = raw.prepare("SELECT customer_phone, manage_code_hash, starts_at FROM appointments").get() as Record<string, string>;
    expect(row.customer_phone).toBe("+972501234567");
    expect(row.manage_code_hash).toBe(await hashManageCode(r.code));
    expect(row.starts_at).toBe("2026-12-22T08:15:00Z");
  });

  it("שני לקוחות באותו רגע על אותה שעה: אחד נקבע, השני מקבל הודעה ושעות חלופיות", async () => {
    seedHours();
    const [a, b] = await Promise.all([
      submitBooking(ctx("b:1"), form({ name: "ראשון" })),
      submitBooking(ctx("b:2"), form({ name: "שני", phone: "0527654321" })),
    ]);
    const kinds = [a.kind, b.kind].sort();
    expect(kinds).toEqual(["booked", "form"]);
    const loser = (a.kind === "form" ? a : b) as Extract<typeof a, { kind: "form" }>;
    expect(loser.status).toBe(409);
    // שתי הבקשות עברו את הבדיקה המוקדמת (המרוץ האמיתי), והמסד עצר את השנייה
    expect(loser.state.alert?.kind === "slot" && loser.state.alert.reason).toBe("conflict");
    expect(loser.state.alert?.text).toContain("10:15");
    expect(loser.state.alert?.text).toContain("נתפסה ממש עכשיו");
    expect(loser.state.values.name).toMatch(/ראשון|שני/);
    expect(loser.state.alternatives.length).toBeGreaterThan(0);
    expect(loser.state.alternatives.map((x) => x.value)).not.toContain("2026-12-22|10:15");
    expect(count()).toBe(1);
  });

  it("שעה שכבר נתפסה לפני השליחה: 409 עם שעות חלופיות ובלי לאבד שם וטלפון", async () => {
    seedHours();
    await insertAppointment(d1, appt("10:00", "11:00"));
    const r = await submitBooking(ctx(), form());
    expect(r.kind).toBe("form");
    if (r.kind !== "form") return;
    expect(r.status).toBe(409);
    expect(r.state.slot).toBeNull();
    expect(r.state.values).toEqual({ name: "ישראל ישראלי", phone: "050-1234567" });
    // הקרובות לשעה המבוקשת: 09:15 (נגמרת ב-10:00) ו-11:00 ואילך
    expect(r.state.alternatives.map((x) => x.label)).toEqual(expect.arrayContaining(["09:15", "11:00"]));
  });

  it("שם או טלפון שגויים: 422, לא נשמר כלום", async () => {
    seedHours();
    const r = await submitBooking(ctx(), form({ name: "", phone: "03-1234567" }));
    expect(r.kind).toBe("form");
    if (r.kind !== "form") return;
    expect(r.status).toBe(422);
    expect(Object.keys(r.state.errors).sort()).toEqual(["name", "phone"]);
    expect(r.state.errors.phone).toContain("נייד");
    expect(count()).toBe(0);
  });

  it("לא נבחרה שעה (שעות חלופיות בלי בחירה): הודעה, בלי לאבד את הפרטים", async () => {
    seedHours();
    const r = await submitBooking(ctx(), form({ time: null }));
    expect(r.kind === "form" && r.state.alert?.text).toBe("לא נבחרה שעה, והתור לא נקבע.");
  });

  it("פחות משעה מראש / מחוץ לחלון: נדחה בשרת", async () => {
    seedHours();
    const soon = await submitBooking(ctx(), form({ day: "2026-12-21", time: "08:45" }));
    expect(soon.kind === "form" && soon.state.alert?.kind === "slot" && soon.state.alert.reason).toBe("too_soon");
    const far = await submitBooking(ctx(), form({ day: "2027-01-05", time: "10:00" }));
    expect(far.kind === "form" && far.state.alert?.kind === "slot" && far.state.alert.reason).toBe("outside_window");
    expect(count()).toBe(0);
  });

  it("תספורת מוסתרת: חזרה לשלב 1", async () => {
    raw.prepare("UPDATE services SET active = 0 WHERE id = 1").run();
    const r = await submitBooking(ctx(), form());
    expect(r).toEqual({ kind: "redirect", location: "/book?service=1&day=2026-12-22" });
  });

  it(`הגבלת קצב: ${BOOKING_RATE_LIMIT.limit} שליחות ב-15 דקות, ה-${BOOKING_RATE_LIMIT.limit + 1} נחסמת (429) ולא נשמרת`, async () => {
    seedHours();
    for (let i = 0; i < BOOKING_RATE_LIMIT.limit; i++) {
      const r = await submitBooking(ctx(), form({ name: "" }));
      expect(r.kind === "form" && r.status).toBe(422);
    }
    const r = await submitBooking(ctx(), form());
    expect(r.kind === "form" && r.status).toBe(429);
    expect(r.kind === "form" && r.retryAfterSec).toBeGreaterThan(0);
    expect(count()).toBe(0);
    // IP אחר לא מושפע
    expect((await submitBooking(ctx("booking:ip:other"), form())).kind).toBe("booked");
  });

  it("שליחה חוזרת של אותו טופס (אותו fk ואותם פרטים): אותו תור ואותו קוד, בלי תור נוסף", async () => {
    seedHours();
    const fk = generateFormKey();
    const a = await submitBooking(ctx(), form({ formKey: fk }));
    const b = await submitBooking(ctx(), form({ formKey: fk, phone: "+972 50 123 4567" })); // אותו מספר, צורה אחרת
    expect(a.kind).toBe("booked");
    expect(b).toMatchObject({ kind: "booked", duplicate: true });
    if (a.kind !== "booked" || b.kind !== "booked") return;
    expect(b.code).toBe(a.code);
    expect(b.appointmentId).toBe(a.appointmentId);
    expect(a.code).toBe(await codeFromFormKey(fk));
    expect(count()).toBe(1);
  });

  it("שתי שליחות מקבילות של אותו טופס (לחיצה כפולה בלי JS): שתיהן לאותו אישור", async () => {
    seedHours();
    const fk = generateFormKey();
    const [a, b] = await Promise.all([submitBooking(ctx("d:1"), form({ formKey: fk })), submitBooking(ctx("d:2"), form({ formKey: fk }))]);
    expect([a.kind, b.kind]).toEqual(["booked", "booked"]);
    expect([a, b].filter((x) => x.kind === "booked" && x.duplicate)).toHaveLength(1);
    expect(count()).toBe(1);
  });

  it("אותו fk עם פרטים אחרים (שעה / טלפון / תספורת): לא מחזיר את התור הקיים", async () => {
    seedHours();
    const fk = generateFormKey();
    const a = await submitBooking(ctx(), form({ formKey: fk }));
    expect(a.kind).toBe("booked");
    // טלפון אחר, אותה שעה → השעה תפוסה (409), בלי קוד
    const otherPhone = await submitBooking(ctx(), form({ formKey: fk, phone: "0527654321" }));
    expect(otherPhone).toMatchObject({ kind: "form", status: 409 });
    // תספורת אחרת, אותה שעה → 409
    expect(await submitBooking(ctx(), form({ formKey: fk, serviceId: 2 }))).toMatchObject({ kind: "form", status: 409 });
    // שעה אחרת עם אותו fk → תור חדש, עם קוד אקראי (לא הקוד של התור הראשון)
    const other = await submitBooking(ctx(), form({ formKey: fk, time: "11:30" }));
    expect(other).toMatchObject({ kind: "booked" });
    if (a.kind === "booked" && other.kind === "booked") {
      expect(other.duplicate).toBeUndefined();
      expect(other.code).not.toBe(a.code);
    }
    expect(count()).toBe(2);
  });

  it("insertAppointment: קוד אישי שכבר קיים → code_taken (לא 503)", async () => {
    expect((await insertAppointment(d1, appt("10:00", "10:45", { manageCodeHash: "same" }))).ok).toBe(true);
    expect(await insertAppointment(d1, appt("11:00", "11:30", { manageCodeHash: "same" }))).toEqual({ ok: false, reason: "code_taken" });
    expect(count()).toBe(1);
  });

  /** D1 שמכניס תור "מקביל" עם אותו מפתח טופס רגע לפני ה-batch הראשון (אחרי findDuplicate). */
  function racingDb(fk: string, time: string, phone = "+972501234567") {
    let fired = false;
    return new Proxy(d1, {
      get(target, prop) {
        if (prop === "batch") {
          return async (stmts: unknown[]) => {
            if (!fired && (stmts as { sql: string }[]).some((x) => /INSERT INTO appointments/.test(x.sql))) {
              fired = true;
              const [h, m] = time.split(":").map(Number) as [number, number];
              const st = zonedToUtc("2026-12-22", h * 60 + m);
              raw
                .prepare(
                  `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, manage_code_hash)
                   VALUES (1, 'תספורת מלאה', 45, 'x', ?, ?, ?, ?)`,
                )
                .run(phone, st.toISOString().replace(/\.\d{3}Z$/, "Z"), new Date(st.getTime() + 45 * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"), await hashManageCode(await codeFromFormKey(fk)));
            }
            return target.batch(stmts as never);
          };
        }
        const v = Reflect.get(target, prop);
        return typeof v === "function" ? v.bind(target) : v;
      },
    }) as D1Database;
  }

  it("מרוץ: אותו fk בשעות שונות כמעט במקביל → התור השני נשמר עם קוד אקראי (לא 503)", async () => {
    seedHours();
    const fk = generateFormKey();
    const db = racingDb(fk, "12:00"); // ה"מקבילה" נשמרה ל-12:00, אנחנו מבקשים 10:15
    const spy = vi.spyOn(db, "batch");
    const r = await submitBooking({ db, now: NOW, rateBucket: "race", deviceToken: null }, form({ formKey: fk }));
    expect(r.kind).toBe("booked");
    if (r.kind !== "booked") return;
    expect(r.duplicate).toBeUndefined();
    expect(r.code).not.toBe(await codeFromFormKey(fk));
    expect(isWellFormedManageCode(r.code)).toBe(true);
    expect(count()).toBe(2);
    expect(spy).toHaveBeenCalledTimes(3); // טעינת הנתונים + ניסיון ראשון (code_taken) + ניסיון חוזר
  });

  it("תור שבוטל: שליחה חוזרת לא מחזירה אותו", async () => {
    seedHours();
    const fk = generateFormKey();
    await submitBooking(ctx(), form({ formKey: fk }));
    raw.prepare("UPDATE appointments SET status = 'cancelled_by_customer'").run();
    const again = await submitBooking(ctx(), form({ formKey: fk }));
    expect(again).toMatchObject({ kind: "booked" });
    expect(again.kind === "booked" && again.duplicate).toBeFalsy();
  });

  it("שעה לא תקינה (25:00): הודעה כללית, בלי להציג את הערך", async () => {
    seedHours();
    const f = new FormData();
    for (const [k, v] of Object.entries({ service: "1", day: "2026-12-22", time: "25:00", name: "ישראל", phone: "0501234567" })) f.set(k, v);
    const parsed = parseDetailsForm(f);
    expect(parsed).toMatchObject({ time: null, timeInvalid: true });
    const r = await submitBooking(ctx(), parsed);
    expect(r.kind === "form" && r.state.alert?.text).toBe("השעה שבחרת לא תקינה, והתור לא נקבע.");
  });

  it("parseDetailsForm: slot גובר על day+time; ערכים זדוניים נזרקים", () => {
    const f = new FormData();
    f.set("service", "1");
    f.set("day", "2026-12-22");
    f.set("time", "10:15");
    f.set("slot", "2026-12-23|11:00");
    f.set("name", "x".repeat(500));
    expect(parseDetailsForm(f)).toMatchObject({ serviceId: 1, day: "2026-12-23", time: "11:00" });
    expect(parseDetailsForm(f).name).toHaveLength(200);
    const bad = new FormData();
    bad.set("service", "1' OR 1=1");
    bad.set("day", "2026-02-30");
    bad.set("time", "<b>");
    expect(parseDetailsForm(bad)).toMatchObject({ serviceId: null, day: null, time: null, name: "", phone: "", formKey: null });
    for (const t of ["25:00", "99:99", "12:60", "24:00"]) {
      const g = new FormData();
      g.set("time", t);
      expect(parseDetailsForm(g), t).toMatchObject({ time: null, timeInvalid: true });
    }
    const k = new FormData();
    k.set("fk", "short");
    expect(parseDetailsForm(k).formKey).toBeNull();
  });
});

describe("שעות חלופיות", () => {
  const days = (): DaySlots[] => {
    seedHours();
    return availableDays({ weekly: [0, 1, 2, 3, 4].map((wd) => ({ weekday: wd, startMin: 480, endMin: 780 })), blocks: [], appointments: [], durationMin: 30, now: NOW });
  };

  it("קודם באותו יום, הקרובות לשעה המבוקשת, לפי סדר הזמן", () => {
    const alts = alternativeSlots(days(), at("2026-12-22", "10:15"), 4);
    expect(alts.map((a) => a.value)).toEqual(["2026-12-22|09:45", "2026-12-22|10:00", "2026-12-22|10:15", "2026-12-22|10:30"]);
    expect(alts[0]!.dayLabel).toBe("יום שלישי 22 בדצמבר");
  });

  it("יום מלא: הימים הבאים", () => {
    const d = days().map((x) => (x.date === "2026-12-22" ? { ...x, slots: [] } : x));
    const alts = alternativeSlots(d, at("2026-12-22", "10:15"), 3);
    expect(alts.map((a) => a.value)).toEqual(["2026-12-23|08:00", "2026-12-23|08:15", "2026-12-23|08:30"]);
  });

  it("בלי שעה מבוקשת: הראשונות בחלון", () => {
    expect(alternativeSlots(days(), null, 2).map((a) => a.value)).toEqual(["2026-12-21|09:00", "2026-12-21|09:15"]);
  });
});

describe("קוד אישי ועוגיית מכשיר", () => {
  it("1,000 קודים שונים, 128 ביט, base64url", async () => {
    const codes = new Set(Array.from({ length: 1000 }, generateManageCode));
    expect(codes.size).toBe(1000);
    for (const c of codes) expect(c).toMatch(/^[A-Za-z0-9_-]{22}$/);
    // 22 תווי base64url = 132 ביט שמכילים 16 בייט אקראיים
    expect(atob(`${[...codes][0]!.replace(/-/g, "+").replace(/_/g, "/")}==`).length).toBe(16);
  });

  it("גיבוב: SHA-256 hex, קבוע, ושונה מהקוד", async () => {
    const c = generateManageCode();
    const h = await hashManageCode(c);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashManageCode(c)).toBe(h);
    expect(await hashManageCode(generateManageCode())).not.toBe(h);
  });

  it("צורת קוד: אורך ותווים", () => {
    expect(isWellFormedManageCode(generateManageCode())).toBe(true);
    for (const bad of ["", "abc", "a".repeat(23), "a".repeat(21) + "/", "a".repeat(21) + "=", null, undefined]) {
      expect(isWellFormedManageCode(bad as string)).toBe(false);
    }
  });

  it("קישור מלא", () => {
    expect(manageUrl("https://example.com/", "ABC")).toBe("https://example.com/my/ABC");
  });

  it("עוגייה: HttpOnly, Secure, SameSite=Lax, 30 יום, __Host-, רק מזהה אקראי", () => {
    const t = generateDeviceToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(deviceCookie(t)).toBe(`__Host-kt_device=${t}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`);
  });

  it("IP לא נשמר כמו שהוא", async () => {
    const b = await ipBucket("booking", "203.0.113.7", "s".repeat(32));
    expect(b).toMatch(/^booking:ip:[0-9a-f]{32}$/);
    expect(b).not.toContain("203.0.113.7");
    expect(await ipBucket("booking", "203.0.113.7", undefined)).not.toBe(b);
  });

  it(`חיפוש לפי קוד: ${MANAGE_CODE_RATE_LIMIT.limit} ניסיונות כושלים בדקה, ה-${MANAGE_CODE_RATE_LIMIT.limit + 1} נחסם – גם עם קוד נכון`, async () => {
    const code = generateManageCode();
    await insertAppointment(d1, appt("10:00", "10:45", { manageCodeHash: await hashManageCode(code) }));
    expect((await findByManageCode(d1, code, "m:ip:x", NOW)).kind).toBe("found");
    for (let i = 0; i < MANAGE_CODE_RATE_LIMIT.limit; i++) {
      expect((await findByManageCode(d1, generateManageCode(), "m:ip:x", NOW)).kind).toBe("not_found");
    }
    expect((await findByManageCode(d1, generateManageCode(), "m:ip:x", NOW)).kind).toBe("rate_limited");
    expect((await findByManageCode(d1, code, "m:ip:x", NOW)).kind).toBe("rate_limited");
    // אחרי דקה – שוב אפשר
    expect((await findByManageCode(d1, code, "m:ip:x", new Date(NOW.getTime() + 60_000))).kind).toBe("found");
    // קוד נכון לא נספר כניסיון כושל
    for (let i = 0; i < 30; i++) expect((await findByManageCode(d1, code, "m:ip:y", NOW)).kind).toBe("found");
  });
});

describe("SMS אישור (F4)", () => {
  it("הטקסט המדויק מהדרישות", () => {
    expect(confirmationSmsText(at("2026-12-22", "10:15"), "https://example.com/my/ABC")).toBe(
      "התור שלך אצל קובי טולדנו עיצוב שיער: יום שלישי 22.12 ב-10:15. לשינוי או ביטול: https://example.com/my/ABC",
    );
  });

  it("שעון ישראל גם בקיץ", () => {
    expect(confirmationSmsText(new Date("2027-06-01T06:30:00Z"), "L")).toContain("יום שלישי 1.6 ב-09:30");
  });

  it("נשלח לספק המדומה (outbox), בלוג בלי טלפון ובלי הקוד", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const ok = await sendBookingConfirmation(
      { DB: d1, NOTIFY_MODE: "mock" },
      { appointmentId: 7, phone: "+972501234567", start: at("2026-12-22", "10:15"), link: "https://e.com/my/SECRETcode0123456789ab" },
    );
    expect(ok).toBe(true);
    const rows = raw.prepare("SELECT channel, provider, recipient, body, status FROM notification_outbox").all();
    expect(rows).toEqual([
      {
        channel: "sms",
        provider: "mock",
        recipient: "+972501234567",
        body: "התור שלך אצל קובי טולדנו עיצוב שיער: יום שלישי 22.12 ב-10:15. לשינוי או ביטול: https://e.com/my/SECRETcode0123456789ab",
        status: "sent",
      },
    ]);
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).not.toContain("972501234567");
    expect(logged).not.toContain("SECRETcode");
    log.mockRestore();
  });

  it("כישלון ספק לא זורק (התור כבר נשמר)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ok = await sendBookingConfirmation({ DB: d1, NOTIFY_MODE: "real-not-implemented" }, {
      appointmentId: 1,
      phone: "+972501234567",
      start: NOW,
      link: "x",
    });
    expect(ok).toBe(false);
    expect(warn.mock.calls.flat().join(" ")).not.toContain("972501234567");
    warn.mockRestore();
  });

  it("ניקוי: הודעות ורישומי הגבלה בני יותר מ-24 שעות נמחקים", async () => {
    raw.prepare("INSERT INTO notification_outbox (channel, provider, recipient, body, status, created_at) VALUES ('sms','mock','x','old','sent','2000-01-01T00:00:00Z')").run();
    raw.prepare("INSERT INTO rate_limits (bucket, window_start, count) VALUES ('b', '2000-01-01T00:00:00Z', 3)").run();
    vi.spyOn(console, "log").mockImplementation(() => {});
    await sendBookingConfirmation({ DB: d1 }, { appointmentId: 1, phone: "+972501234567", start: NOW, link: "x" });
    expect(raw.prepare("SELECT body FROM notification_outbox").all()).toEqual([{ body: expect.stringContaining("התור שלך") }]);
    expect(raw.prepare("SELECT * FROM rate_limits").all()).toEqual([]);
    vi.restoreAllMocks();
  });

  it("redactSecrets", () => {
    expect(redactSecrets("a https://x.com/my/Ab_-9 b")).toBe("a https://x.com/my/*** b");
  });
});
