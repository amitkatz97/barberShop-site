/**
 * F10a – הלוגיקה של ניהול התור: גבול השעתיים, ביטול ושינוי אטומיים (כולל מרוצים מול הזמנה חדשה),
 * הזזה שחופפת לשעה הישנה, וזיהוי המכשיר (קישור, ניתוק, ניקוי אחרי 30 יום).
 * "עכשיו": ב׳ 21.12.2026 08:00 בישראל. שעות: א׳–ה׳ 08:00–13:00.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createTestD1 } from "./helpers/d1";
import { zonedToUtc, toIsoUtc } from "../src/lib/time";
import {
  cancelByCustomer,
  changeOptions,
  changeTime,
  deviceOwns,
  deviceView,
  DEVICE_IDLE_MS,
  forgetDevice,
  getAppointment,
  linkDevice,
  LOCK_MS,
  manageState,
  moveAppointment,
  purgeStaleDevices,
} from "../src/lib/manage";
import { generateDeviceToken } from "../src/lib/manage-code";
import { insertAppointment } from "../src/lib/booking-submit";

const NOW = zonedToUtc("2026-12-21", 8 * 60);
let d1: D1Database;
let raw: ReturnType<typeof createTestD1>["raw"];

beforeEach(() => {
  const t = createTestD1();
  d1 = t.d1;
  raw = t.raw;
  for (const wd of [0, 1, 2, 3, 4]) raw.prepare("INSERT INTO weekly_hours (weekday, start_min, end_min) VALUES (?, 480, 780)").run(wd);
});

function add(date: string, min: number, dur = 30, status = "booked", name = "דנה כהן"): number {
  const s = zonedToUtc(date, min);
  const e = new Date(s.getTime() + dur * 60000);
  return Number(
    raw
      .prepare(
        `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, status, manage_code_hash)
         VALUES (1, 'רק שיער', ?, ?, '+972527654321', ?, ?, ?, ?)`,
      )
      .run(dur, name, toIsoUtc(s), toIsoUtc(e), status, `h-${Math.random()}`).lastInsertRowid,
  );
}
const row = (id: number) =>
  raw.prepare("SELECT status, starts_at, ends_at, ics_sequence, cancelled_at, manage_code_hash FROM appointments WHERE id = ?").get(id) as Record<string, string | number>;

describe("גבול השעתיים", () => {
  it("יותר משעתיים – פתוח; בדיוק שעתיים – חסום; התחיל – עבר", () => {
    const start = zonedToUtc("2026-12-21", 10 * 60);
    const a = { status: "booked" as const, start, end: new Date(start.getTime() + 30 * 60000) };
    expect(manageState(a, new Date(start.getTime() - LOCK_MS - 1000))).toBe("open");
    expect(manageState(a, new Date(start.getTime() - LOCK_MS))).toBe("locked");
    expect(manageState(a, new Date(start.getTime() - 60000))).toBe("locked");
    expect(manageState(a, start)).toBe("past");
    expect(manageState({ ...a, status: "cancelled_by_customer" }, NOW)).toBe("cancelled");
    expect(manageState({ ...a, status: "cancelled_by_shop" }, NOW)).toBe("cancelled_by_shop");
  });

  it("בשרת: ביטול בדיוק שעתיים לפני נדחה והתור לא משתנה; שנייה לפני הגבול – מתבטל", async () => {
    const id = add("2026-12-21", 10 * 60); // 10:00, עכשיו 08:00 = בדיוק שעתיים
    expect(await cancelByCustomer(d1, id, NOW)).toEqual({ ok: false, reason: "locked" });
    expect(row(id).status).toBe("booked");
    const r = await cancelByCustomer(d1, id, new Date(NOW.getTime() - 1000));
    expect(r).toMatchObject({ ok: true, already: false });
    expect(row(id)).toMatchObject({ status: "cancelled_by_customer", ics_sequence: 1, cancelled_at: "2026-12-21T05:59:59Z" });
  });

  it("בשרת: שינוי בדיוק שעתיים לפני נדחה, גם בקריאה ישירה לחלק האטומי", async () => {
    const id = add("2026-12-21", 10 * 60);
    const a = (await getAppointment(d1, id))!;
    const target = { start: toIsoUtc(zonedToUtc("2026-12-21", 11 * 60)), end: toIsoUtc(zonedToUtc("2026-12-21", 11 * 60 + 30)) };
    expect(await moveAppointment(d1, a, target, NOW)).toEqual({ ok: false, reason: "locked" });
    expect(row(id).starts_at).toBe(toIsoUtc(a.start));
    const opts = await changeOptions(d1, a, NOW);
    expect(await changeTime(d1, a, opts, "2026-12-21", "11:00", NOW)).toEqual({ ok: false, reason: "locked" });
  });
});

describe("ביטול", () => {
  it("פעם שנייה – already, בלי שינוי נוסף; תור שהמספרה ביטלה – לא נוגעים; לא קיים", async () => {
    const id = add("2026-12-22", 10 * 60);
    expect(await cancelByCustomer(d1, id, NOW)).toMatchObject({ ok: true, already: false });
    expect(await cancelByCustomer(d1, id, NOW)).toMatchObject({ ok: true, already: true });
    expect(row(id).ics_sequence).toBe(1);
    const shop = add("2026-12-22", 11 * 60, 30, "cancelled_by_shop");
    expect(await cancelByCustomer(d1, shop, NOW)).toEqual({ ok: false, reason: "cancelled_by_shop" });
    expect(row(shop).status).toBe("cancelled_by_shop");
    expect(await cancelByCustomer(d1, 999, NOW)).toEqual({ ok: false, reason: "not_found" });
  });

  it("השעה מתפנה מיד: אותה שעה נקבעת מחדש", async () => {
    const id = add("2026-12-22", 10 * 60);
    const book = () =>
      insertAppointment(d1, {
        service: { id: 1, name: "רק שיער", durationMin: 30 },
        name: "אחר",
        phone: "+972501234567",
        start: zonedToUtc("2026-12-22", 10 * 60),
        end: zonedToUtc("2026-12-22", 10 * 60 + 30),
        manageCodeHash: `x-${Math.random()}`,
        deviceHash: null,
        now: NOW,
      });
    expect(await book()).toEqual({ ok: false, reason: "conflict" });
    await cancelByCustomer(d1, id, NOW);
    expect((await book()).ok).toBe(true);
  });
});

describe("שינוי", () => {
  it("הזזה ברבע שעה (חופפת לשעה הישנה) מותרת: התור עצמו לא נחשב תפוס; אותו קוד אישי; ics_sequence עולה", async () => {
    const id = add("2026-12-22", 10 * 60, 45); // 10:00–10:45
    const before = row(id);
    const a = (await getAppointment(d1, id))!;
    const opts = await changeOptions(d1, a, NOW);
    const tue = opts.all.find((d) => d.date === "2026-12-22")!;
    expect(tue.slots.map((s) => s.label)).toContain("10:15");
    expect(tue.slots.map((s) => s.label)).not.toContain("10:00"); // השעה הנוכחית לא מוצגת
    const r = await changeTime(d1, a, opts, "2026-12-22", "10:15", NOW);
    expect(r).toMatchObject({ ok: true, previousStart: a.start });
    expect(row(id)).toMatchObject({
      status: "booked",
      starts_at: toIsoUtc(zonedToUtc("2026-12-22", 10 * 60 + 15)),
      ends_at: toIsoUtc(zonedToUtc("2026-12-22", 11 * 60)),
      ics_sequence: 1,
      manage_code_hash: before.manage_code_hash,
    });
    expect((raw.prepare("SELECT COUNT(*) AS n FROM appointments").get() as { n: number }).n).toBe(1);
  });

  it("אותה שעה – unchanged; שעה תפוסה על ידי אחר / בחסימה / פחות משעה מראש – נדחה והתור לא זז", async () => {
    const id = add("2026-12-22", 10 * 60);
    add("2026-12-22", 11 * 60, 30, "booked", "אחר");
    raw.prepare("INSERT INTO availability_blocks (starts_at, ends_at) VALUES (?, ?)").run(toIsoUtc(zonedToUtc("2026-12-23", 9 * 60)), toIsoUtc(zonedToUtc("2026-12-23", 10 * 60)));
    const a = (await getAppointment(d1, id))!;
    const opts = await changeOptions(d1, a, NOW);
    expect(await changeTime(d1, a, opts, "2026-12-22", "10:00", NOW)).toEqual({ ok: false, reason: "unchanged" });
    expect(await changeTime(d1, a, opts, "2026-12-22", "11:00", NOW)).toEqual({ ok: false, reason: "not_available" });
    expect(await changeTime(d1, a, opts, "2026-12-23", "09:00", NOW)).toEqual({ ok: false, reason: "not_available" });
    expect(await changeTime(d1, a, opts, "2026-12-21", "08:30", NOW)).toEqual({ ok: false, reason: "too_soon" });
    expect(await changeTime(d1, a, opts, "2027-02-01", "09:00", NOW)).toEqual({ ok: false, reason: "outside_window" });
    expect(row(id).starts_at).toBe(toIsoUtc(a.start));
  });

  it("מרוץ: הזמנה חדשה תופסת את השעה אחרי שהוצגה ולפני השמירה → conflict, התור הישן נשאר", async () => {
    const id = add("2026-12-22", 10 * 60);
    const a = (await getAppointment(d1, id))!;
    const opts = await changeOptions(d1, a, NOW); // 11:00 עוד פנויה
    const target = opts.all.find((d) => d.date === "2026-12-22")!.slots.find((s) => s.label === "11:00")!;
    const other = await insertAppointment(d1, {
      service: { id: 1, name: "רק שיער", durationMin: 30 },
      name: "מהיר",
      phone: "+972501234567",
      start: new Date(target.start),
      end: new Date(target.end),
      manageCodeHash: "other",
      deviceHash: null,
      now: NOW,
    });
    expect(other.ok).toBe(true);
    expect(await moveAppointment(d1, a, target, NOW)).toEqual({ ok: false, reason: "conflict" });
    expect(row(id)).toMatchObject({ status: "booked", starts_at: toIsoUtc(a.start), ics_sequence: 0 });
  });

  it("מרוץ הפוך: השינוי נשמר ראשון → ההזמנה החדשה לאותה שעה נדחית", async () => {
    const id = add("2026-12-22", 10 * 60);
    const a = (await getAppointment(d1, id))!;
    const opts = await changeOptions(d1, a, NOW);
    expect((await changeTime(d1, a, opts, "2026-12-22", "11:00", NOW)).ok).toBe(true);
    const other = await insertAppointment(d1, {
      service: { id: 1, name: "רק שיער", durationMin: 30 },
      name: "איטי",
      phone: "+972501234567",
      start: zonedToUtc("2026-12-22", 11 * 60),
      end: zonedToUtc("2026-12-22", 11 * 60 + 30),
      manageCodeHash: "other2",
      deviceHash: null,
      now: NOW,
    });
    expect(other).toEqual({ ok: false, reason: "conflict" });
    // והשעה הישנה כבר פנויה
    const old = await insertAppointment(d1, {
      service: { id: 1, name: "רק שיער", durationMin: 30 },
      name: "לשעה הישנה",
      phone: "+972501234567",
      start: a.start,
      end: a.end,
      manageCodeHash: "other3",
      deviceHash: null,
      now: NOW,
    });
    expect(old.ok).toBe(true);
  });

  it("שני שינויים מקבילים מאותו מצב ישן: רק אחד עובר (השני רואה שהתור כבר לא בשעה המקורית)", async () => {
    const id = add("2026-12-22", 10 * 60);
    const a = (await getAppointment(d1, id))!;
    const opts = await changeOptions(d1, a, NOW);
    const s11 = opts.all.find((d) => d.date === "2026-12-22")!.slots.find((s) => s.label === "11:00")!;
    const s12 = opts.all.find((d) => d.date === "2026-12-22")!.slots.find((s) => s.label === "12:00")!;
    expect((await moveAppointment(d1, a, s11, NOW)).ok).toBe(true);
    expect(await moveAppointment(d1, a, s12, NOW)).toEqual({ ok: false, reason: "not_active" });
    expect(row(id)).toMatchObject({ starts_at: s11.start, ics_sequence: 1 });
  });

  it("תור מבוטל לא ניתן לשינוי", async () => {
    const id = add("2026-12-22", 10 * 60, 30, "cancelled_by_customer");
    const a = (await getAppointment(d1, id))!;
    expect(await changeTime(d1, a, await changeOptions(d1, a, NOW), "2026-12-22", "11:00", NOW)).toEqual({ ok: false, reason: "not_active" });
  });
});

describe("זיהוי המכשיר", () => {
  it("קישור → המכשיר רואה את התור; תורים שעברו או שהלקוח ביטל לא מוצגים; שהמספרה ביטלה – בנפרד", async () => {
    const token = generateDeviceToken();
    const future = add("2026-12-23", 9 * 60, 30, "booked", "אבא");
    const kid = add("2026-12-22", 9 * 60, 30, "booked", "ילד");
    const past = add("2026-12-20", 9 * 60);
    const cancelled = add("2026-12-24", 9 * 60, 30, "cancelled_by_customer");
    const shop = add("2026-12-24", 10 * 60, 30, "cancelled_by_shop");
    for (const id of [future, kid, past, cancelled, shop]) await linkDevice(d1, token, id, NOW);
    const v = await deviceView(d1, token, NOW);
    expect(v.known).toBe(true);
    expect(v.upcoming.map((a) => a.customerName)).toEqual(["ילד", "אבא"]);
    expect(v.cancelledByShop.map((a) => a.id)).toEqual([shop]);
    expect(await deviceOwns(d1, token, kid, NOW)).toBe(true);
    expect(await deviceOwns(d1, generateDeviceToken(), kid, NOW)).toBe(false);
    // במסד רק גיבוב של המזהה
    expect(JSON.stringify(raw.prepare("SELECT * FROM devices").all())).not.toContain(token);
  });

  it("הסתר מהמכשיר הזה: המכשיר והקשרים נמחקים, התורים לא", async () => {
    const token = generateDeviceToken();
    const id = add("2026-12-22", 9 * 60);
    await linkDevice(d1, token, id, NOW);
    await forgetDevice(d1, token);
    expect((await deviceView(d1, token, NOW)).known).toBe(false);
    expect((raw.prepare("SELECT COUNT(*) AS n FROM device_appointments").get() as { n: number }).n).toBe(0);
    expect(row(id).status).toBe("booked");
  });

  it("30 יום בלי שימוש: לא מזוהה, ונמחק בניקוי; שימוש מחדש מאריך", async () => {
    const token = generateDeviceToken();
    const id = add("2027-01-01", 9 * 60);
    await linkDevice(d1, token, id, NOW);
    const later = new Date(NOW.getTime() + DEVICE_IDLE_MS + 1000);
    expect((await deviceView(d1, token, later)).known).toBe(false);
    expect(await deviceOwns(d1, token, id, later)).toBe(false);
    await purgeStaleDevices(d1, later);
    expect((raw.prepare("SELECT COUNT(*) AS n FROM devices").get() as { n: number }).n).toBe(0);
    expect((raw.prepare("SELECT COUNT(*) AS n FROM device_appointments").get() as { n: number }).n).toBe(0);

    const t2 = generateDeviceToken();
    await linkDevice(d1, t2, id, NOW);
    const day20 = new Date(NOW.getTime() + 20 * 86400_000);
    expect((await deviceView(d1, t2, day20)).known).toBe(true); // מעדכן last_seen_at
    expect((await deviceView(d1, t2, new Date(day20.getTime() + 20 * 86400_000))).known).toBe(true);

    // גם גישה ישירה ל-/my/t/<id> (deviceOwns) מאריכה את המכשיר בשרת, כמו את העוגייה
    const t3 = generateDeviceToken();
    await linkDevice(d1, t3, id, NOW);
    expect(await deviceOwns(d1, t3, id, day20)).toBe(true);
    expect(await deviceOwns(d1, t3, id, new Date(day20.getTime() + 20 * 86400_000))).toBe(true);
  });

  it("קישור אותו מכשיר לאותו תור פעמיים – בלי כפילות", async () => {
    const token = generateDeviceToken();
    const id = add("2026-12-22", 9 * 60);
    await linkDevice(d1, token, id, NOW);
    await linkDevice(d1, token, id, NOW);
    expect((raw.prepare("SELECT COUNT(*) AS n FROM device_appointments").get() as { n: number }).n).toBe(1);
  });
});
