/**
 * F9 – יומן תורים: טווחי תאריכים (כולל שבועות של מעבר שעון), קיבוץ לימים, סימון "מחוץ לשעות",
 * שאילתה אחת לתצוגה, וביטול על ידי המספרה.
 */
import { describe, expect, it, vi } from "vitest";
import { createTestD1 } from "./helpers/d1";
import {
  weekOpenDate,
  buildJournal,
  cancelByShop,
  journalUrl,
  loadJournal,
  parseJournalQuery,
  rangeUtc,
  stepDate,
  viewDates,
  weekStart,
  type JournalAppointment,
  type JournalAppointmentItem,
  type JournalBlockItem,
  type JournalData,
} from "../src/lib/journal";
import { zonedToUtc } from "../src/lib/time";

const NOW = zonedToUtc("2026-12-21", 12 * 60); // ב׳ 21.12.2026 12:00 בישראל
const H = 3600_000;

describe("פרמטרים וטווחים", () => {
  it("ברירת מחדל: יום, היום; ערכים לא תקינים נדחים", () => {
    expect(parseJournalQuery(new URLSearchParams(""), NOW)).toEqual({ view: "day", date: "2026-12-21", showCancelled: false });
    expect(parseJournalQuery(new URLSearchParams("view=week&date=2027-01-05&show=all"), NOW)).toEqual({
      view: "week",
      date: "2027-01-05",
      showCancelled: true,
    });
    for (const bad of ["2026-02-30", "26-12-21", "1999-01-01", "2101-01-01", "<script>", ""])
      expect(parseJournalQuery(new URLSearchParams({ date: bad, view: "month" }), NOW)).toMatchObject({ view: "day", date: "2026-12-21" });
  });

  it("שבוע = ראשון עד שבת (ישראל)", () => {
    expect(weekStart("2026-12-21")).toBe("2026-12-20"); // ב׳ → א׳
    expect(weekStart("2026-12-20")).toBe("2026-12-20");
    expect(weekStart("2026-12-26")).toBe("2026-12-20"); // שבת
    expect(viewDates("week", "2026-12-31")).toEqual(["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(viewDates("day", "2026-12-31")).toEqual(["2026-12-31"]);
  });

  it("טווח UTC: מחצות לחצות בישראל", () => {
    const r = rangeUtc(["2026-12-21"]);
    expect(r.start.toISOString()).toBe("2026-12-20T22:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-12-21T22:00:00.000Z");
  });

  it("שבוע עם מעבר לשעון קיץ (ו׳ 26.3.2027): 167 שעות; שבוע עם חזרה לחורף (א׳ 25.10.2026): 169", () => {
    const spring = rangeUtc(viewDates("week", "2027-03-24"));
    expect(spring.start.toISOString()).toBe("2027-03-20T22:00:00.000Z");
    expect(spring.end.toISOString()).toBe("2027-03-27T21:00:00.000Z");
    expect((spring.end.getTime() - spring.start.getTime()) / H).toBe(167);
    const autumn = rangeUtc(viewDates("week", "2026-10-27"));
    expect(autumn.start.toISOString()).toBe("2026-10-24T21:00:00.000Z");
    expect(autumn.end.toISOString()).toBe("2026-10-31T22:00:00.000Z");
    expect((autumn.end.getTime() - autumn.start.getTime()) / H).toBe(169);
  });

  it("הקודם / הבא; כתובת", () => {
    expect(stepDate("day", "2026-12-31", 1)).toBe("2027-01-01");
    expect(stepDate("week", "2026-12-23", -1)).toBe("2026-12-13");
    expect(stepDate("week", "2026-12-23", 1)).toBe("2026-12-27");
    expect(journalUrl({ view: "week", date: "2026-12-21", showCancelled: true }, { cancelled: "5" })).toBe(
      "/admin/appointments?view=week&date=2026-12-21&show=all&cancelled=5",
    );
  });
});

/* ---------------- בניית התצוגה ---------------- */

let nextId = 1;
function appt(date: string, startMin: number, durMin: number, extra: Partial<JournalAppointment> = {}): JournalAppointment {
  const start = zonedToUtc(date, startMin);
  return {
    id: nextId++,
    customerName: "דנה כהן",
    phone: "+972527654321",
    serviceName: "רק שיער",
    status: "booked",
    start,
    end: new Date(start.getTime() + durMin * 60000),
    ...extra,
  };
}
// א׳–ה׳ 09:00–13:00 + 16:00–19:00
const weekly = [0, 1, 2, 3, 4].flatMap((weekday) => [
  { weekday, startMin: 540, endMin: 780 },
  { weekday, startMin: 960, endMin: 1140 },
]);

describe("buildJournal", () => {
  it("קיבוץ לימים, סדר כרונולוגי, טקסטים לתצוגה", () => {
    const a1 = appt("2026-12-22", 10 * 60, 30);
    const a0 = appt("2026-12-22", 9 * 60 + 15, 45);
    const a2 = appt("2026-12-24", 16 * 60, 30);
    const data: JournalData = { appointments: [a1, a0, a2], blocks: [], weekly };
    const days = buildJournal(data, viewDates("week", "2026-12-22"), NOW);
    expect(days.map((d) => d.date)).toEqual(["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"]);
    const tue = days[2]!;
    expect(tue.items.map((i) => (i as JournalAppointmentItem).timeRange)).toEqual(["09:15–10:00", "10:00–10:30"]);
    expect(tue.activeCount).toBe(2);
    expect(tue.hours).toEqual(["09:00–13:00", "16:00–19:00"]);
    const first = tue.items[0] as JournalAppointmentItem;
    expect(first).toMatchObject({ phoneDisplay: "052-7654321", phone: "+972527654321", flag: null, timeState: "future", cancellable: true });
    expect(days[4]!.activeCount).toBe(1);
    expect(days[5]!.hours).toEqual([]); // שישי סגור
    expect(days[1]!.isToday).toBe(true);
    expect(days[0]!.isPast).toBe(true);
  });

  it('תור מחוץ לשעות הנוכחיות (נקבע לפני ששינו שעות) מסומן; תור בזמן חסימה – "blocked"', () => {
    const inside = appt("2026-12-22", 12 * 60 + 30, 30); // 12:30–13:00 בתוך
    const spill = appt("2026-12-22", 12 * 60 + 45, 30); // 12:45–13:15 גולש
    const evening = appt("2026-12-22", 14 * 60, 30); // בהפסקה
    const friday = appt("2026-12-25", 10 * 60, 30); // יום סגור
    const inBlock = appt("2026-12-23", 10 * 60, 30);
    const block = { id: 1, reason: "רופא", start: zonedToUtc("2026-12-23", 9 * 60 + 30), end: zonedToUtc("2026-12-23", 11 * 60) };
    const days = buildJournal({ appointments: [inside, spill, evening, friday, inBlock], blocks: [block], weekly }, viewDates("week", "2026-12-22"), NOW);
    const flags = Object.fromEntries(
      days.flatMap((d) => d.items.filter((i): i is JournalAppointmentItem => i.kind === "appointment").map((i) => [i.id, i.flag])),
    );
    expect(flags).toEqual({ [inside.id]: null, [spill.id]: "outside_hours", [evening.id]: "outside_hours", [friday.id]: "outside_hours", [inBlock.id]: "blocked" });
  });

  it("גם תור שעבר מסומן אם הוא מחוץ לשעות; תור שעבר לא ניתן לביטול; תור עכשיו – כן", () => {
    const past = appt("2026-12-21", 9 * 60, 30);
    const now = appt("2026-12-21", 11 * 60 + 45, 30);
    const pastOutside = appt("2026-12-20", 7 * 60, 30);
    const days = buildJournal({ appointments: [past, now, pastOutside], blocks: [], weekly }, viewDates("week", "2026-12-21"), NOW);
    const items = days.flatMap((d) => d.items) as JournalAppointmentItem[];
    const byId = (id: number) => items.find((i) => i.id === id)!;
    expect(byId(past.id)).toMatchObject({ timeState: "past", cancellable: false });
    expect(byId(now.id)).toMatchObject({ timeState: "now", cancellable: true });
    expect(byId(pastOutside.id)).toMatchObject({ timeState: "past", flag: "outside_hours" });
  });

  it("מבוטלים: מוצגים רק אם נטענו, לא נספרים ולא מסומנים", () => {
    const c = appt("2026-12-22", 10 * 60, 30, { status: "cancelled_by_customer" });
    const s = appt("2026-12-22", 14 * 60, 30, { status: "cancelled_by_shop" });
    const day = buildJournal({ appointments: [c, s], blocks: [], weekly }, ["2026-12-22"], NOW)[0]!;
    expect(day.activeCount).toBe(0);
    expect(day.items).toHaveLength(2);
    expect((day.items as JournalAppointmentItem[]).every((i) => i.flag === null && !i.cancellable)).toBe(true);
  });

  it("חסימה של כמה ימים נחתכת לכל יום: 'כל היום' באמצע, שעות בקצוות", () => {
    const block = { id: 9, reason: null, start: zonedToUtc("2026-12-22", 15 * 60), end: zonedToUtc("2026-12-24", 11 * 60) };
    const a = appt("2026-12-22", 9 * 60, 30);
    const days = buildJournal({ appointments: [a], blocks: [block], weekly }, viewDates("week", "2026-12-22"), NOW);
    const blk = (i: number) => days[i]!.items.filter((x): x is JournalBlockItem => x.kind === "block");
    expect(blk(2).map((b) => b.timeRange)).toEqual(["15:00–24:00"]);
    expect(blk(3).map((b) => [b.timeRange, b.allDay])).toEqual([["כל היום", true]]);
    expect(blk(4).map((b) => b.timeRange)).toEqual(["00:00–11:00"]);
    expect(blk(5)).toEqual([]);
    // סדר: תור 09:00 לפני חסימה 15:00
    expect(days[2]!.items.map((i) => i.kind)).toEqual(["appointment", "block"]);
  });

  it("ביום מעבר שעון השעות המקומיות נכונות", () => {
    const a = appt("2027-03-26", 10 * 60, 30); // שישי, יום המעבר לקיץ
    const b = appt("2026-10-25", 9 * 60, 30); // ראשון, יום החזרה לחורף
    expect(a.start.toISOString()).toBe("2027-03-26T07:00:00.000Z");
    const d1 = buildJournal({ appointments: [a], blocks: [], weekly }, ["2027-03-26"], NOW)[0]!;
    expect((d1.items[0] as JournalAppointmentItem).timeRange).toBe("10:00–10:30");
    const d2 = buildJournal({ appointments: [b], blocks: [], weekly }, ["2026-10-25"], NOW)[0]!;
    expect((d2.items[0] as JournalAppointmentItem)).toMatchObject({ timeRange: "09:00–09:30", flag: null });
  });
});

/* ---------------- מסד ---------------- */

function insertAppt(raw: ReturnType<typeof createTestD1>["raw"], startIso: string, endIso: string, status = "booked", name = "לקוח") {
  return Number(
    raw
      .prepare(
        `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, status, manage_code_hash)
         VALUES (1, 'רק שיער', 30, ?, '+972501234567', ?, ?, ?, ?)`,
      )
      .run(name, startIso, endIso, status, `h-${Math.random()}`).lastInsertRowid,
  );
}

describe("loadJournal", () => {
  it("שאילתה אחת (batch) לתצוגה; גבולות הטווח לפי ישראל; מבוטלים רק עם show=all", async () => {
    const { d1, raw } = createTestD1();
    insertAppt(raw, "2026-12-20T21:30:00Z", "2026-12-20T22:00:00Z", "booked", "לפני"); // 23:30 ב-20.12 – מחוץ
    insertAppt(raw, "2026-12-20T22:00:00Z", "2026-12-20T22:30:00Z", "booked", "חצות"); // 00:00 ב-21.12 – בפנים
    insertAppt(raw, "2026-12-21T21:30:00Z", "2026-12-21T22:00:00Z", "booked", "סוף"); // 23:30 ב-21.12 – בפנים
    insertAppt(raw, "2026-12-21T22:00:00Z", "2026-12-21T22:30:00Z", "booked", "אחרי"); // 00:00 ב-22.12 – מחוץ
    insertAppt(raw, "2026-12-21T08:00:00Z", "2026-12-21T08:30:00Z", "cancelled_by_customer", "בוטל");
    raw.prepare("INSERT INTO availability_blocks (starts_at, ends_at, reason) VALUES ('2026-12-19T22:00:00Z', '2026-12-22T22:00:00Z', 'חופש')").run();
    raw.prepare("INSERT INTO weekly_hours (weekday, start_min, end_min) VALUES (1, 540, 780)").run();
    const batch = vi.spyOn(d1, "batch");
    const prepare = vi.spyOn(d1, "prepare");
    const data = await loadJournal(d1, rangeUtc(["2026-12-21"]), false);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledTimes(3);
    expect(data.appointments.map((a) => a.customerName)).toEqual(["חצות", "סוף"]);
    expect(data.blocks).toHaveLength(1);
    expect(data.weekly).toEqual([{ weekday: 1, startMin: 540, endMin: 780 }]);
    const all = await loadJournal(d1, rangeUtc(["2026-12-21"]), true);
    expect(all.appointments.map((a) => a.customerName)).toEqual(["חצות", "בוטל", "סוף"]);
  });
});

describe("cancelByShop", () => {
  it("מבטל: סטטוס, cancelled_at, ics_sequence+1; פעם שנייה – already בלי שינוי", async () => {
    const { d1, raw } = createTestD1();
    const id = insertAppt(raw, "2026-12-22T08:00:00Z", "2026-12-22T08:30:00Z");
    const r = await cancelByShop(d1, id, NOW);
    expect(r).toMatchObject({ ok: true, already: false, appointment: { id, status: "cancelled_by_shop" } });
    const row = raw.prepare("SELECT status, cancelled_at, updated_at, ics_sequence FROM appointments WHERE id = ?").get(id);
    expect(row).toEqual({ status: "cancelled_by_shop", cancelled_at: "2026-12-21T10:00:00Z", updated_at: "2026-12-21T10:00:00Z", ics_sequence: 1 });
    const again = await cancelByShop(d1, id, new Date(NOW.getTime() + 60000));
    expect(again).toMatchObject({ ok: true, already: true });
    expect(raw.prepare("SELECT cancelled_at, ics_sequence FROM appointments WHERE id = ?").get(id)).toEqual({ cancelled_at: "2026-12-21T10:00:00Z", ics_sequence: 1 });
  });

  it("תור שהלקוח ביטל בינתיים – already, נשאר 'בוטל ע״י הלקוח'", async () => {
    const { d1, raw } = createTestD1();
    const id = insertAppt(raw, "2026-12-22T08:00:00Z", "2026-12-22T08:30:00Z", "cancelled_by_customer");
    expect(await cancelByShop(d1, id, NOW)).toMatchObject({ ok: true, already: true, appointment: { status: "cancelled_by_customer" } });
  });

  it("תור שנגמר – past; לא קיים – not_found; תור שמתקיים עכשיו – אפשר", async () => {
    const { d1, raw } = createTestD1();
    const past = insertAppt(raw, "2026-12-21T07:00:00Z", "2026-12-21T07:30:00Z");
    expect(await cancelByShop(d1, past, NOW)).toEqual({ ok: false, reason: "past" });
    expect(raw.prepare("SELECT status FROM appointments WHERE id = ?").get(past)).toEqual({ status: "booked" });
    expect(await cancelByShop(d1, 9999, NOW)).toEqual({ ok: false, reason: "not_found" });
    const current = insertAppt(raw, "2026-12-21T09:45:00Z", "2026-12-21T10:15:00Z");
    expect(await cancelByShop(d1, current, NOW)).toMatchObject({ ok: true, already: false });
  });
});

describe("weekOpenDate (תצוגת שבוע)", () => {
  const day = (date: string, activeCount = 0, isToday = false) => ({ date, activeCount, isToday });
  it("השבוע הנוכחי – היום, גם אם יש תורים קודם", () => {
    expect(weekOpenDate([day("2027-01-03", 2), day("2027-01-04", 0, true), day("2027-01-05", 1)])).toBe("2027-01-04");
  });
  it("שבוע אחר – היום הראשון עם תורים פעילים", () => {
    expect(weekOpenDate([day("2027-01-10"), day("2027-01-11"), day("2027-01-12", 3), day("2027-01-13", 1)])).toBe("2027-01-12");
  });
  it("שבוע בלי תורים – היום הראשון; בלי ימים – undefined", () => {
    expect(weekOpenDate([day("2027-01-10"), day("2027-01-11")])).toBe("2027-01-10");
    expect(weekOpenDate([])).toBeUndefined();
  });
});
