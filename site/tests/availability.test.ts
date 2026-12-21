import { describe, expect, it } from "vitest";
import {
  addDays,
  formatShortDate,
  localDateOf,
  parseTime,
  tzOffsetMinutes,
  weekdayOf,
  zonedToUtc,
} from "../src/lib/time";
import {
  availableDays,
  bookingDates,
  checkBookable,
  findConflicts,
  mergeRanges,
  nearestAvailableDay,
  openingHoursSummary,
  slotsForDate,
  type AvailabilityInput,
  type Interval,
  type WeeklyRange,
} from "../src/lib/availability";

const H = (h: number, m = 0) => h * 60 + m;
/** רגע לפי שעון ישראל: il("2026-12-21", "10:00") */
const il = (date: string, time: string) => zonedToUtc(date, parseTime(time, true)!);
const iv = (date: string, from: string, to: string, toDate = date): Interval => ({ start: il(date, from), end: il(toDate, to) });

// א׳–ה׳ 09:00–13:00 + 16:00–19:00, ו׳ 08:00–14:00, ש׳ סגור
const WEEK: WeeklyRange[] = [
  ...[0, 1, 2, 3, 4].flatMap((wd) => [
    { weekday: wd, startMin: H(9), endMin: H(13) },
    { weekday: wd, startMin: H(16), endMin: H(19) },
  ]),
  { weekday: 5, startMin: H(8), endMin: H(14) },
];

function input(over: Partial<AvailabilityInput> = {}): AvailabilityInput {
  return { weekly: WEEK, blocks: [], appointments: [], durationMin: 30, now: il("2026-12-20", "07:00"), ...over };
}
const labels = (inp: AvailabilityInput, date: string) => slotsForDate(inp, date).map((s) => s.label);

describe("שעון ישראל", () => {
  it("חורף +2, קיץ +3", () => {
    expect(tzOffsetMinutes(new Date("2026-12-21T10:00:00Z"))).toBe(120);
    expect(tzOffsetMinutes(new Date("2026-07-01T10:00:00Z"))).toBe(180);
  });

  it("שעת קיר → UTC משני צדי מעבר השעון (27.3.2026 ו-25.10.2026)", () => {
    expect(il("2026-03-26", "09:00").toISOString()).toBe("2026-03-26T07:00:00.000Z");
    expect(il("2026-03-27", "09:00").toISOString()).toBe("2026-03-27T06:00:00.000Z");
    expect(il("2026-10-22", "09:00").toISOString()).toBe("2026-10-22T06:00:00.000Z");
    expect(il("2026-10-25", "09:00").toISOString()).toBe("2026-10-25T07:00:00.000Z");
  });

  it("שעה שלא קיימת (02:30 בקפיצה) נדחפת קדימה; שעה כפולה (01:30 בחזרה) – המופע הראשון", () => {
    expect(il("2026-03-27", "02:30").toISOString()).toBe("2026-03-27T00:30:00.000Z"); // = 03:30 קיץ
    expect(il("2026-10-25", "01:30").toISOString()).toBe("2026-10-24T22:30:00.000Z"); // 01:30 קיץ
  });

  it("חצות ותאריך מקומי", () => {
    expect(il("2026-12-21", "00:00").toISOString()).toBe("2026-12-20T22:00:00.000Z");
    expect(il("2026-12-21", "24:00").toISOString()).toBe("2026-12-21T22:00:00.000Z");
    expect(localDateOf(new Date("2026-12-20T22:30:00Z"))).toBe("2026-12-21");
    expect(weekdayOf("2026-12-20")).toBe(0); // ראשון
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(formatShortDate("2026-12-22")).toBe("ג׳ 22.12");
  });
});

describe("חלון ההזמנה: היום + 14 יום", () => {
  it("ב-13.12 היום האחרון הוא 27.12", () => {
    const d = bookingDates(il("2026-12-13", "10:00"));
    expect(d[0]).toBe("2026-12-13");
    expect(d.at(-1)).toBe("2026-12-27");
    expect(d).toHaveLength(15);
  });

  it("אחרי חצות בישראל (אבל עוד לפני חצות UTC) – היום הוא כבר המחר", () => {
    expect(bookingDates(new Date("2026-12-13T22:30:00Z"))[0]).toBe("2026-12-14");
  });

  it("יום 15 לא מוצג, ובקשה ישירה אליו נדחית", () => {
    const now = il("2026-12-13", "10:00");
    const days = availableDays(input({ now }));
    expect(days.map((d) => d.date)).not.toContain("2026-12-28");
    expect(checkBookable(input({ now }), il("2026-12-28", "09:00"))).toEqual({ ok: false, reason: "outside_window" });
    expect(checkBookable(input({ now }), il("2026-12-27", "09:00")).ok).toBe(true); // ראשון 27.12
  });

  it("כל ימי החלון מוחזרים, גם בלי שעות (שבת)", () => {
    const days = availableDays(input());
    const sat = days.find((d) => d.date === "2026-12-26")!;
    expect(sat.weekday).toBe(6);
    expect(sat.slots).toEqual([]);
  });
});

describe("לפחות שעה מראש", () => {
  it("תור ב-11:00 מוצג עד 10:00 כולל, ולא מ-10:01", () => {
    expect(labels(input({ now: il("2026-12-21", "10:00") }), "2026-12-21")).toContain("11:00");
    const later = labels(input({ now: il("2026-12-21", "10:01") }), "2026-12-21");
    expect(later).not.toContain("11:00");
    expect(later[0]).toBe("11:15");
  });

  it("שעות שעברו לא מוצגות", () => {
    expect(labels(input({ now: il("2026-12-21", "17:00") }), "2026-12-21")).toEqual(["18:00", "18:15", "18:30"]);
  });

  it("בדיקת שרת: פחות משעה – too_soon", () => {
    expect(checkBookable(input({ now: il("2026-12-21", "10:01") }), il("2026-12-21", "11:00"))).toEqual({
      ok: false,
      reason: "too_soon",
    });
  });
});

describe("מקום רצוף למשך התספורת", () => {
  it("סוף היום: 16:00–19:00, 45 דקות → אחרון 18:15", () => {
    const l = labels(input({ durationMin: 45 }), "2026-12-21");
    expect(l).toContain("18:15");
    expect(l).not.toContain("18:30");
    expect(l).toContain("12:15");
    expect(l).not.toContain("12:30"); // היה נגמר 13:15, בהפסקת הצהריים
  });

  it("טווחים צמודים מתאחדים: 09–12 + 12–15, שעה → 11:30 מוצגת", () => {
    const weekly = [
      { weekday: 1, startMin: H(9), endMin: H(12) },
      { weekday: 1, startMin: H(12), endMin: H(15) },
    ];
    expect(labels(input({ weekly, durationMin: 60 }), "2026-12-21")).toContain("11:30");
    expect(mergeRanges(weekly)).toEqual([{ startMin: H(9), endMin: H(15) }]);
  });

  it("משך ארוך מהטווח – אין שעות", () => {
    expect(labels(input({ weekly: [{ weekday: 1, startMin: H(9), endMin: H(9, 30) }], durationMin: 45 }), "2026-12-21")).toEqual(
      [],
    );
  });
});

describe("תורים קיימים: בלי הפסקה ביניהם", () => {
  it("תור 09:00–09:30 → 09:30 פנויה, 09:00 ו-09:15 לא", () => {
    const l = labels(input({ appointments: [iv("2026-12-21", "09:00", "09:30")] }), "2026-12-21");
    expect(l).not.toContain("09:00");
    expect(l).not.toContain("09:15");
    expect(l[0]).toBe("09:30");
  });

  it("תור שנגמר מחוץ לרשת (09:40) – 09:40 מוצעת מיד", () => {
    const l = labels(input({ appointments: [iv("2026-12-21", "09:00", "09:40")] }), "2026-12-21");
    expect(l.slice(0, 2)).toEqual(["09:40", "09:45"]);
  });

  it("תור בהמשך: התספורת חייבת להיגמר לפניו", () => {
    const l = labels(input({ durationMin: 45, appointments: [iv("2026-12-21", "10:00", "10:30")] }), "2026-12-21");
    expect(l).toContain("09:15"); // 09:15–10:00
    expect(l).not.toContain("09:30");
    expect(l).not.toContain("09:45");
  });

  it("בדיקת שרת: שעה תפוסה או לא מהרשימה – not_available", () => {
    const inp = input({ appointments: [iv("2026-12-21", "09:00", "09:30")] });
    expect(checkBookable(inp, il("2026-12-21", "09:15"))).toEqual({ ok: false, reason: "not_available" });
    expect(checkBookable(inp, il("2026-12-21", "09:07"))).toEqual({ ok: false, reason: "not_available" });
    expect(checkBookable(inp, il("2026-12-21", "14:00"))).toEqual({ ok: false, reason: "not_available" }); // הפסקה
    const ok = checkBookable(inp, il("2026-12-21", "09:30"));
    expect(ok.ok && ok.slot).toEqual({ start: "2026-12-21T07:30:00Z", end: "2026-12-21T08:00:00Z", label: "09:30" });
  });
});

describe("חסימות", () => {
  it("יום שלם חסום – אין שעות", () => {
    expect(labels(input({ blocks: [iv("2026-12-22", "00:00", "00:00", "2026-12-23")] }), "2026-12-22")).toEqual([]);
  });

  it("חסימה שעוברת את חצות: ג׳ 22:00 עד ד׳ 10:00 → ביום ד׳ מתחילים ב-10:00", () => {
    const blocks = [iv("2026-12-22", "22:00", "10:00", "2026-12-23")];
    const l = labels(input({ blocks }), "2026-12-23");
    expect(l[0]).toBe("10:00");
    expect(labels(input({ blocks }), "2026-12-22")).toContain("18:30");
  });

  it("טווח שעות חסום באמצע היום", () => {
    const l = labels(input({ blocks: [iv("2026-12-21", "10:00", "11:00")] }), "2026-12-21");
    expect(l).toContain("09:30");
    expect(l).not.toContain("09:45");
    expect(l).not.toContain("10:30");
    expect(l).toContain("11:00");
  });
});

describe("ימי מעבר שעון", () => {
  it("יום הקפיצה לשעון קיץ (ו׳ 27.3.2026): 08:00 בישראל = 05:00Z", () => {
    const now = il("2026-03-26", "08:00");
    const s = slotsForDate(input({ now }), "2026-03-27");
    expect(s[0]).toEqual({ start: "2026-03-27T05:00:00Z", end: "2026-03-27T05:30:00Z", label: "08:00" });
    expect(s.at(-1)!.label).toBe("13:30");
  });

  it("יום החזרה לשעון חורף (א׳ 25.10.2026): 09:00 = 07:00Z, ואורך היום לא משתנה", () => {
    const now = il("2026-10-24", "08:00");
    const s = slotsForDate(input({ now }), "2026-10-25");
    expect(s[0]!.start).toBe("2026-10-25T07:00:00Z");
    expect(s.map((x) => x.label)).toEqual(slotsForDate(input({ now: il("2026-10-31", "08:00") }), "2026-11-01").map((x) => x.label));
  });

  it("טווח שחוצה את השעה שלא קיימת: 01:00–04:00 בליל הקפיצה = שעתיים אמיתיות, בלי 02:xx", () => {
    const weekly = [{ weekday: 5, startMin: H(1), endMin: H(4) }];
    const l = labels(input({ weekly, now: il("2026-03-26", "08:00") }), "2026-03-27");
    expect(l).toContain("01:45");
    expect(l).toContain("03:00");
    expect(l.some((x) => x.startsWith("02:"))).toBe(false);
    expect(l.at(-1)).toBe("03:30");
  });

  it("חלון של 14 יום מעל מעבר השעון", () => {
    const d = bookingDates(il("2026-10-20", "12:00"));
    expect(d.at(-1)).toBe("2026-11-03");
  });
});

describe("היום הפנוי הקרוב", () => {
  it("שבת סגורה → ראשון", () => {
    const days = availableDays(input());
    expect(nearestAvailableDay(days, "2026-12-26")!.date).toBe("2026-12-27");
    expect(nearestAvailableDay(days, "2027-01-30")).toBeNull();
  });
});

describe("אזהרה: תורים קיימים מחוץ לזמינות (F7)", () => {
  const appts = [
    { id: 1, ...iv("2026-12-21", "09:00", "09:30") }, // בתוך השעות
    { id: 2, ...iv("2026-12-21", "13:00", "13:30") }, // בהפסקה
    { id: 3, ...iv("2026-12-22", "10:00", "10:45") }, // יום שייחסם
    { id: 4, ...iv("2026-12-19", "10:00", "10:30") }, // עבר
    { id: 5, ...iv("2026-12-21", "12:30", "13:15") }, // חורג מסוף הטווח
  ];
  it("מחזיר רק תורים עתידיים שמחוץ לשעות או בתוך חסימה", () => {
    const c = findConflicts(appts, WEEK, [iv("2026-12-22", "00:00", "00:00", "2026-12-23")], il("2026-12-20", "12:00"));
    expect(c.map((x) => [x.appointment.id, x.reason])).toEqual([
      [5, "outside_hours"],
      [2, "outside_hours"],
      [3, "blocked"],
    ]);
  });

  it("סגירת יום שלם מסמנת את כל התורים שבו", () => {
    const weekly = WEEK.filter((r) => r.weekday !== 1);
    const c = findConflicts([appts[0]!], weekly, [], il("2026-12-20", "12:00"));
    expect(c).toHaveLength(1);
  });
});

describe("שעות פתיחה לתצוגה", () => {
  it("ימים רצופים עם אותן שעות מאוחדים", () => {
    expect(openingHoursSummary(WEEK)).toEqual([
      { days: "א׳–ה׳", hours: "09:00–13:00, 16:00–19:00", closed: false },
      { days: "ו׳", hours: "08:00–14:00", closed: false },
      { days: "ש׳", hours: "סגור", closed: true },
    ]);
  });

  it("בלי שעות בכלל → null (טקסט זמני)", () => {
    expect(openingHoursSummary([])).toBeNull();
  });
});
