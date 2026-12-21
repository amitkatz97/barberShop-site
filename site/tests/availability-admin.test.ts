import { describe, expect, it } from "vitest";
import { createTestD1 } from "./helpers/d1";
import { formatShortDate, parseTime, zonedToUtc } from "../src/lib/time";
import {
  addBlock,
  blockValuesFrom,
  deleteBlock,
  describeBlock,
  emptyBlockValues,
  listBlocks,
  loadUpcomingAppointments,
  loadWeekly,
  saveWeekly,
  validateBlock,
  validateWeek,
  weekValuesFrom,
  weekValuesFromRanges,
  type BlockValues,
  type WeekValues,
} from "../src/lib/availability-admin";

const il = (date: string, time: string) => zonedToUtc(date, parseTime(time, true)!);
const NOW = il("2026-12-21", "10:00");

function week(over: Record<number, Partial<WeekValues[number]>> = {}): WeekValues {
  return Array.from({ length: 7 }, (_, wd) => ({ closed: true, ranges: [], ...over[wd] }));
}

describe("טופס שעות קבועות", () => {
  it("כמה טווחים ביום (הפסקת צהריים), שורות ריקות מתעלמים, יום חופש בלי טווחים", () => {
    const r = validateWeek(
      week({
        0: { closed: false, ranges: [{ start: "16:00", end: "19:00" }, { start: "09:00", end: "13:00" }, { start: "", end: "" }] },
        5: { closed: true, ranges: [{ start: "08:00", end: "14:00" }] },
      }),
    );
    expect(r.ok && r.ranges).toEqual([
      { weekday: 0, startMin: 540, endMin: 780 },
      { weekday: 0, startMin: 960, endMin: 1140 },
    ]);
  });

  it("טווחים צמודים מותרים; חופפים נדחים", () => {
    expect(validateWeek(week({ 1: { closed: false, ranges: [{ start: "09:00", end: "12:00" }, { start: "12:00", end: "15:00" }] } })).ok).toBe(
      true,
    );
    const r = validateWeek(week({ 1: { closed: false, ranges: [{ start: "09:00", end: "12:00" }, { start: "11:30", end: "15:00" }] } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[1]!.join()).toContain("חופפים");
  });

  it("שגיאות: חסרה שעה, לא תקינה, לא בקפיצות של 5, סיום לפני התחלה / חוצה חצות", () => {
    const r = validateWeek(
      week({
        2: {
          closed: false,
          ranges: [
            { start: "09:00", end: "" },
            { start: "25:00", end: "26:00" },
            { start: "09:07", end: "10:00" },
            { start: "22:00", end: "02:00" },
          ],
        },
      }),
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors[2]).toHaveLength(4);
    expect(r.errors[2]![0]).toContain("חסרה שעת סיום");
    expect(r.errors[2]![2]).toContain("5 דקות");
    expect(r.errors[2]![3]).toContain("חצות");
    expect(r.values[2]!.ranges[1]!.start).toBe("25:00"); // הערכים חוזרים לטופס
  });

  it("קריאת הטופס והחזרה אליו", () => {
    const form = new Map<string, string>([
      ["d3-count", "2"],
      ["d3-start-0", "09:00"],
      ["d3-end-0", "12:00"],
      ["d3-start-1", " 13:00 "],
      ["d3-end-1", "18:00"],
      ["d6-closed", "on"],
      ["d6-count", "1"],
    ]);
    const v = weekValuesFrom((k) => form.get(k));
    expect(v[3]).toEqual({ closed: false, ranges: [{ start: "09:00", end: "12:00" }, { start: "13:00", end: "18:00" }] });
    expect(v[6]).toEqual({ closed: true, ranges: [{ start: "", end: "" }] });
    const r = validateWeek(v);
    expect(r.ok && weekValuesFromRanges(r.ranges)[3]!.ranges).toEqual(v[3]!.ranges);
    expect(weekValuesFromRanges([])[0]).toEqual({ closed: true, ranges: [] });
  });
});

describe("טופס חסימה", () => {
  const base = (over: Partial<BlockValues>): BlockValues => ({ ...emptyBlockValues(), ...over });

  it("יום שלם: מחצות לחצות בשעון ישראל", () => {
    const r = validateBlock(base({ dateFrom: "2026-12-24" }), NOW);
    expect(r.ok && [r.block.start.toISOString(), r.block.end.toISOString()]).toEqual([
      "2026-12-23T22:00:00.000Z",
      "2026-12-24T22:00:00.000Z",
    ]);
  });

  it("כמה ימים (חופש): עד תאריך כולל", () => {
    const r = validateBlock(base({ dateFrom: "2026-12-24", dateTo: "2026-12-26", reason: "חופש" }), NOW);
    expect(r.ok && r.block.end.toISOString()).toBe("2026-12-26T22:00:00.000Z");
    expect(r.ok && r.block.reason).toBe("חופש");
  });

  it("יום שלם ביום מעבר השעון: 23 שעות אמיתיות", () => {
    const r = validateBlock(base({ dateFrom: "2026-03-27" }), il("2026-03-01", "10:00"));
    expect(r.ok && (r.block.end.getTime() - r.block.start.getTime()) / 3600000).toBe(23);
  });

  it("טווח שעות ביום אחד", () => {
    const r = validateBlock(base({ dateFrom: "2026-12-24", allDay: false, timeFrom: "13:00", timeTo: "15:30" }), NOW);
    expect(r.ok && [r.block.start.toISOString(), r.block.end.toISOString()]).toEqual([
      "2026-12-24T11:00:00.000Z",
      "2026-12-24T13:30:00.000Z",
    ]);
  });

  it("שגיאות", () => {
    const cases: [Partial<BlockValues>, string][] = [
      [{ dateFrom: "" }, "dateFrom"],
      [{ dateFrom: "2026-02-30" }, "dateFrom"],
      [{ dateFrom: "2026-12-20" }, "dateFrom"], // עבר
      [{ dateFrom: "2026-12-24", dateTo: "2026-12-23" }, "dateTo"],
      [{ dateFrom: "2026-12-24", dateTo: "2028-01-01" }, "dateTo"],
      [{ dateFrom: "2026-12-24", allDay: false, timeFrom: "", timeTo: "15:00" }, "timeFrom"],
      [{ dateFrom: "2026-12-24", allDay: false, timeFrom: "13:02", timeTo: "15:00" }, "timeFrom"],
      [{ dateFrom: "2026-12-24", allDay: false, timeFrom: "15:00", timeTo: "13:00" }, "timeTo"],
      [{ dateFrom: "2026-12-24", dateTo: "2026-12-25", allDay: false, timeFrom: "13:00", timeTo: "15:00" }, "dateTo"],
      [{ dateFrom: "2026-12-21", allDay: false, timeFrom: "08:00", timeTo: "09:00" }, "timeTo"], // היום, כבר עבר
      [{ dateFrom: "2026-12-24", reason: "א".repeat(61) }, "reason"],
    ];
    for (const [over, field] of cases) {
      const r = validateBlock(base(over), NOW);
      expect(r.ok, JSON.stringify(over)).toBe(false);
      if (!r.ok) expect(Object.keys(r.errors), JSON.stringify(over)).toContain(field);
    }
  });

  it("היום, שעות שעוד לא עברו – מותר", () => {
    expect(validateBlock(base({ dateFrom: "2026-12-21", allDay: false, timeFrom: "09:00", timeTo: "12:00" }), NOW).ok).toBe(true);
  });

  it("קריאת הטופס", () => {
    const f = new Map([["dateFrom", "2026-12-24"], ["allDay", "on"], ["reason", "  חתונה   של  אח "]]);
    expect(blockValuesFrom((k) => f.get(k))).toMatchObject({ dateFrom: "2026-12-24", allDay: true, reason: "חתונה של אח" });
    expect(blockValuesFrom(() => undefined).allDay).toBe(false);
  });

  it("תיאור חסימה לרשימה", () => {
    const d = (a: string, b: string, c: string, e = a) => describeBlock({ start: il(a, b), end: il(e, c) }, formatShortDate);
    expect(d("2026-12-24", "00:00", "00:00", "2026-12-25")).toBe("ה׳ 24.12 · כל היום");
    expect(d("2026-12-24", "00:00", "00:00", "2026-12-27")).toBe("ה׳ 24.12 – ש׳ 26.12 · כל היום");
    expect(d("2026-12-24", "13:00", "15:30").replace(/[\u2066-\u2069]/g, "")).toBe("ה׳ 24.12 · 13:00–15:30");
    expect(d("2026-12-24", "13:00", "15:30")).toMatch(/^ה׳ 24\.12 · \u2066/); // מבודד LTR
  });
});

describe("מסד: שעות, חסימות ותורים", () => {
  it("שמירת שעות מחליפה את כל הקודמות", async () => {
    const { d1 } = createTestD1();
    await saveWeekly(d1, [{ weekday: 0, startMin: 540, endMin: 780 }]);
    await saveWeekly(d1, [
      { weekday: 1, startMin: 600, endMin: 660 },
      { weekday: 1, startMin: 540, endMin: 570 },
    ]);
    expect(await loadWeekly(d1)).toEqual([
      { weekday: 1, startMin: 540, endMin: 570 },
      { weekday: 1, startMin: 600, endMin: 660 },
    ]);
    await saveWeekly(d1, []);
    expect(await loadWeekly(d1)).toEqual([]);
  });

  it("שמירה שנכשלה לא מוחקת את השעות הקיימות (טרנזקציה)", async () => {
    const { d1 } = createTestD1();
    await saveWeekly(d1, [{ weekday: 0, startMin: 540, endMin: 780 }]);
    await expect(saveWeekly(d1, [{ weekday: 9, startMin: 540, endMin: 600 }])).rejects.toThrow();
    expect(await loadWeekly(d1)).toHaveLength(1);
  });

  it("חסימות: הוספה, רשימה (רק כאלה שלא נגמרו), מחיקה", async () => {
    const { d1 } = createTestD1();
    const a = await addBlock(d1, { start: il("2026-12-24", "00:00"), end: il("2026-12-25", "00:00"), reason: "חופש" });
    await addBlock(d1, { start: il("2026-12-20", "10:00"), end: il("2026-12-20", "12:00"), reason: null }); // עבר
    const list = await listBlocks(d1, NOW);
    expect(list.map((b) => [b.id, b.reason])).toEqual([[a, "חופש"]]);
    expect(await deleteBlock(d1, a)).toBe(true);
    expect(await deleteBlock(d1, a)).toBe(false);
    expect(await listBlocks(d1, NOW)).toEqual([]);
  });

  it("תורים לאזהרה: רק פעילים ושעוד לא נגמרו", async () => {
    const { d1, raw } = createTestD1();
    const ins = raw.prepare(
      `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, status, manage_code_hash)
       VALUES (1, 'רק שיער', 30, ?, '972501234567', ?, ?, ?, ?)`,
    );
    ins.run("דנה", "2026-12-24T08:00:00Z", "2026-12-24T08:30:00Z", "booked", "h1");
    ins.run("רון", "2026-12-24T09:00:00Z", "2026-12-24T09:30:00Z", "cancelled_by_customer", "h2");
    ins.run("גל", "2026-12-20T09:00:00Z", "2026-12-20T09:30:00Z", "booked", "h3");
    const list = await loadUpcomingAppointments(d1, NOW);
    expect(list.map((a) => a.customerName)).toEqual(["דנה"]);
  });
});
