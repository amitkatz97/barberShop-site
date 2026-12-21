import { describe, expect, it } from "vitest";
import { createTestD1 } from "./helpers/d1";
import { parseTime, zonedToUtc } from "../src/lib/time";
import { availableDays, checkBookable, dedupeLabels, slotsForDate, type WeeklyRange } from "../src/lib/availability";
import {
  bookingUrl,
  buildBookingView,
  buildDayOptions,
  dayFullMessage,
  loadBookingData,
  parseBookingQuery,
  slotRange,
  spokenDate,
  windowEnd,
  type BookingData,
  type BookingQuery,
  type SummaryStep,
  type TimeStep,
} from "../src/lib/booking";
import type { Service } from "../src/lib/services";

const H = (h: number, m = 0) => h * 60 + m;
const il = (date: string, time: string) => zonedToUtc(date, parseTime(time, true)!);

// א׳–ה׳ 09:00–13:00 + 16:00–19:00, ו׳ 08:00–14:00, ש׳ סגור
const WEEK: WeeklyRange[] = [
  ...[0, 1, 2, 3, 4].flatMap((wd) => [
    { weekday: wd, startMin: H(9), endMin: H(13) },
    { weekday: wd, startMin: H(16), endMin: H(19) },
  ]),
  { weekday: 5, startMin: H(8), endMin: H(14) },
];

const svc = (id: number, name: string, durationMin: number, price: number | null = null): Service => ({
  id,
  name,
  description: null,
  durationMin,
  price,
  sortOrder: id,
  active: true,
});
const SERVICES = [svc(1, "תספורת מלאה", 45), svc(2, "רק שיער", 30), svc(3, "רק זקן", 15, 40)];

// ב׳ 21.12.2026, 08:00 בישראל
const NOW = il("2026-12-21", "08:00");

function data(over: Partial<BookingData> = {}): BookingData {
  return { services: SERVICES, weekly: WEEK, blocks: [], appointments: [], ...over };
}
function q(params: Record<string, string>): BookingQuery {
  return parseBookingQuery(new URLSearchParams(params));
}

describe("תאריכים לתצוגה ולקורא מסך", () => {
  it('"יום שלישי 22 בדצמבר"', () => {
    expect(spokenDate("2026-12-22")).toBe("יום שלישי 22 בדצמבר");
    expect(spokenDate("2027-01-01")).toBe("יום שישי 1 בינואר");
    expect(spokenDate("2026-12-26")).toBe("יום שבת 26 בדצמבר");
  });

  it("רשימת הימים: כל 15 ימי החלון, הקרוב ראשון, עם תווית קצרה ומלאה; יום בלי שעות – מושבת", () => {
    const input = { weekly: WEEK, blocks: [], appointments: [], durationMin: 30, now: NOW };
    const days = buildDayOptions(availableDays(input), input);
    expect(days[0]).toMatchObject({ date: "2026-12-21", weekdayShort: "ב׳", dayMonth: "21.12", label: "יום שני 21 בדצמבר", status: "open" });
    expect(days).toHaveLength(15);
    expect(days.find((d) => d.date === "2026-12-26")).toMatchObject({ status: "closed", slots: [] }); // שבת סגורה – מוצגת מושבתת
    expect(days.at(-1)!.date).toBe("2027-01-04"); // 21.12 + 14
    expect(days.filter((d) => d.status === "open").every((d) => d.slots.length > 0)).toBe(true);
  });

  it('סטטוס יום: "מלא" (תפוס), "אין תורים" (שעות שנשארו בתוך השעה שלפני / קצרות), "סגור" (בלי שעות / חסום / אחרי הסגירה)', () => {
    const weekly = [0, 1, 2, 3, 4].map((wd) => ({ weekday: wd, startMin: H(9), endMin: H(10) }));
    const blocks = [{ start: il("2026-12-23", "00:00"), end: il("2026-12-24", "00:00") }];
    // 22.12: חסימה חלקית + תור על השאר = מלא; 23.12: חסום כולו = סגור
    const blocks2 = [...blocks, { start: il("2026-12-22", "09:00"), end: il("2026-12-22", "09:30") }];
    const appointments = [{ start: il("2026-12-22", "09:30"), end: il("2026-12-22", "10:00") }];
    const at = (now: Date) => {
      const input = { weekly, blocks: blocks2, appointments, durationMin: 30, now };
      return Object.fromEntries(buildDayOptions(availableDays(input), input).map((d) => [d.date, d.status]));
    };
    const s = at(NOW);
    expect(s["2026-12-21"]).toBe("open");
    expect(s["2026-12-22"]).toBe("full");
    expect(s["2026-12-23"]).toBe("closed");
    expect(s["2026-12-25"]).toBe("closed"); // ו׳ בלי שעות
    // היום, 09:30: המספרה עוד פתוחה עד 10:00, אבל אין תור שמתחיל שעה מראש – "אין תורים", לא "סגור"
    expect(at(il("2026-12-21", "09:30"))["2026-12-21"]).toBe("none");
    // אחרי שעת הסגירה – סגור
    expect(at(il("2026-12-21", "10:00"))["2026-12-21"]).toBe("closed");
    expect(at(il("2026-12-21", "18:00"))["2026-12-21"]).toBe("closed");
    // יש זמן עבודה, אבל קצר מהתספורת (75 דק׳ בטווח של שעה) ואין תורים – "אין תורים"
    const input = { weekly, blocks: [], appointments: [], durationMin: 75, now: NOW };
    expect(buildDayOptions(availableDays(input), input)[0]!.status).toBe("none");
    // היום, 08:30: התורים שנשארו אחרי השעה שלפני תפוסים – מלא
    const busy = { weekly, blocks: [], appointments: [{ start: il("2026-12-21", "09:30"), end: il("2026-12-21", "10:00") }], durationMin: 30, now: il("2026-12-21", "08:30") };
    expect(buildDayOptions(availableDays(busy), busy)[0]!.status).toBe("full");
  });

  it("טווח שעה לסיכום", () => {
    expect(slotRange({ start: "2026-12-22T08:15:00Z", end: "2026-12-22T09:00:00Z", label: "10:15" })).toBe("10:15–11:00");
  });
});

describe("קריאת הכתובת (לא סומכים על שום ערך)", () => {
  it("ערכים תקינים", () => {
    expect(q({ service: "2", day: "2026-12-22", time: "10:15" })).toEqual({
      serviceId: 2,
      day: "2026-12-22",
      time: "10:15",
      step: null,
      error: null,
    });
  });

  it("service: רק מספר שלם חיובי", () => {
    for (const bad of ["0", "-1", "1e3", "2.5", "abc", "1 OR 1=1", "99999999999", "٢"]) {
      expect(q({ service: bad }).serviceId, bad).toBeNull();
    }
    expect(q({ service: " 3 " }).serviceId).toBe(3);
  });

  it("day: רק תאריך קיים בפורמט YYYY-MM-DD", () => {
    for (const bad of ["2026-02-30", "2026-13-01", "22.12.2026", "2026-1-5", "<script>"]) expect(q({ day: bad }).day, bad).toBeNull();
  });

  it("time: רק HH:MM תקין", () => {
    for (const bad of ["9:00", "24:00", "10:60", "10:15:00", "1015", "10:15Z"]) expect(q({ time: bad }).time, bad).toBeNull();
    expect(q({ time: "00:00" }).time).toBe("00:00");
  });

  it("step ו-err: רק ערכים מוכרים", () => {
    expect(q({ step: "1" }).step).toBe(1);
    expect(q({ step: "2" }).step).toBe(2);
    expect(q({ step: "3" }).step).toBeNull();
    expect(q({ err: "too_soon" }).error).toBe("too_soon");
    expect(q({ err: "<b>x</b>" }).error).toBeNull();
  });

  it("bookingUrl בונה כתובת מקודדת, רק עם מה שיש", () => {
    expect(bookingUrl({})).toBe("/book");
    expect(bookingUrl({ service: 1, day: "2026-12-22", time: "10:15" })).toBe("/book?service=1&day=2026-12-22&time=10%3A15");
    expect(bookingUrl({ step: 1, service: 1, day: null })).toBe("/book?step=1&service=1");
    // הכתובת נקראת בחזרה לאותם ערכים
    const back = parseBookingQuery(new URL(bookingUrl({ step: 2, service: 3, day: "2026-12-22", time: "10:15", err: "not_available" }), "http://x").searchParams);
    expect(back).toMatchObject({ step: 2, serviceId: 3, day: "2026-12-22", time: "10:15", error: "not_available" });
  });
});

describe("ליל החזרה לשעון חורף (הערת QA ל-F7): כל שעה מוצגת פעם אחת", () => {
  // א׳ 25.10.2026: 02:00 קיץ → 01:00 חורף, ולכן 01:00–01:59 קורות פעמיים
  const weekly: WeeklyRange[] = [{ weekday: 0, startMin: H(0), endMin: H(4) }];
  const input = { weekly, blocks: [], appointments: [], durationMin: 15, now: il("2026-10-24", "08:00") };

  it("בלי תוויות כפולות, ונשאר המופע הראשון (שעון קיץ)", () => {
    const s = slotsForDate(input, "2026-10-25");
    const labels = s.map((x) => x.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels.filter((l) => l === "01:15")).toHaveLength(1);
    expect(s.find((x) => x.label === "01:00")!.start).toBe("2026-10-24T22:00:00Z"); // 01:00 קיץ = UTC+3
    expect(labels.slice(0, 9)).toEqual(["00:00", "00:15", "00:30", "00:45", "01:00", "01:15", "01:30", "01:45", "02:00"]);
    expect(labels.at(-1)).toBe("03:45");
  });

  it("בדיקת השרת מסכימה עם התצוגה: המופע השני נדחה", () => {
    expect(checkBookable(input, new Date("2026-10-24T22:15:00Z")).ok).toBe(true); // 01:15 קיץ
    expect(checkBookable(input, new Date("2026-10-24T23:15:00Z"))).toEqual({ ok: false, reason: "not_available" }); // 01:15 חורף
  });

  it("כשהמופע הראשון תפוס, המופע השני מוצג – ובחירה לפי התווית מוצאת אותו", () => {
    const busy = { start: new Date("2026-10-24T22:00:00Z"), end: new Date("2026-10-24T23:00:00Z") }; // 01:00–02:00 קיץ
    const s = slotsForDate({ ...input, appointments: [busy] }, "2026-10-25");
    expect(s.find((x) => x.label === "01:00")!.start).toBe("2026-10-24T23:00:00Z"); // 01:00 חורף
    const view = buildBookingView(
      data({ weekly, appointments: [busy], services: [svc(3, "רק זקן", 15)] }),
      q({ service: "3", day: "2026-10-25", time: "01:00" }),
      il("2026-10-24", "08:00"),
    );
    expect(view.step).toBe(3);
    expect((view as SummaryStep).slot.start).toBe("2026-10-24T23:00:00Z");
  });

  it("dedupeLabels שומר על הסדר ועל המופע הראשון", () => {
    const a = { start: "a", end: "b", label: "01:00" };
    const b = { start: "c", end: "d", label: "01:00" };
    const c = { start: "e", end: "f", label: "01:15" };
    expect(dedupeLabels([a, c, b])).toEqual([a, c]);
  });
});

describe("שלב 1 – בחירת תספורת (F2)", () => {
  it("בלי service: שלב 1, בלי בחירה מראש", () => {
    const v = buildBookingView(data(), q({}), NOW);
    expect(v).toMatchObject({ step: 1, selectedId: null, notice: null });
  });

  it("?service=<id> תקין ופעיל מדלג לשלב 2 (design.md 5.2)", () => {
    expect(buildBookingView(data(), q({ service: "1" }), NOW).step).toBe(2);
  });

  it("step=1: חוזרים לבחירה, עם הסוג הנוכחי מסומן והיום שנבחר נשמר", () => {
    expect(buildBookingView(data(), q({ step: "1", service: "2", day: "2026-12-23" }), NOW)).toMatchObject({
      step: 1,
      selectedId: 2,
      day: "2026-12-23",
    });
  });

  it("סוג מוסתר או לא קיים: שלב 1 עם הודעה עדינה; ערך זבל – בשקט", () => {
    expect(buildBookingView(data(), q({ service: "99" }), NOW)).toMatchObject({ step: 1, selectedId: null, notice: "service_unavailable" });
    expect(buildBookingView(data(), q({ service: "abc" }), NOW)).toMatchObject({ step: 1, notice: null });
  });

  it("אין סוגים פעילים: שלב 1 עם רשימה ריקה", () => {
    expect(buildBookingView(data({ services: [] }), q({ service: "1" }), NOW)).toMatchObject({ step: 1, services: [] });
  });
});

describe("שלב 2 – יום ושעה (F3)", () => {
  it("ברירת מחדל: היום הפנוי הקרוב נבחר, והשעות שלו מחושבות לפי המשך ו'עכשיו'", () => {
    const v = buildBookingView(data(), q({ service: "1" }), NOW) as TimeStep;
    expect(v.selected!.date).toBe("2026-12-21");
    expect(v.selected!.slots[0]!.label).toBe("09:00");
    expect(v.selected!.slots.map((s) => s.label)).not.toContain("12:30"); // 45 דקות לא נכנסות עד 13:00
    expect(v.selected!.slots.map((s) => s.label)).toContain("12:15");
    expect(v.dayNotice).toBeNull();
  });

  it("שעה מראש: ב-10:01 התור של 11:00 כבר לא מוצג", () => {
    const v = buildBookingView(data(), q({ service: "2" }), il("2026-12-21", "10:01")) as TimeStep;
    expect(v.selected!.slots[0]!.label).toBe("11:15");
  });

  it("כשהיום של היום כבר נגמר, הקרוב הוא מחר", () => {
    const v = buildBookingView(data(), q({ service: "2" }), il("2026-12-21", "18:30")) as TimeStep;
    expect(v.selected!.date).toBe("2026-12-22");
  });

  it("יום שנבחר בלי שעות → מוצג היום הפנוי הקרוב, עם הודעה", () => {
    const v = buildBookingView(data(), q({ service: "1", day: "2026-12-26" }), NOW) as TimeStep; // שבת
    expect(v.selected!.date).toBe("2026-12-27");
    expect(v.dayNotice).toEqual({ kind: "day_full", requested: "2026-12-26", shown: "2026-12-27" });
    expect(dayFullMessage(v.dayNotice!, NOW)).toBe("אין שעות פנויות ביום שבת 26 בדצמבר. היום הפנוי הקרוב: יום ראשון 27 בדצמבר.");
  });

  it("יום מלא אחרי היום הפנוי האחרון → הקרוב לפניו", () => {
    // רק ימי ג׳ פתוחים: 22.12, 29.12 (5.1 כבר מחוץ לחלון)
    const weekly = [{ weekday: 2, startMin: H(9), endMin: H(10) }];
    const v = buildBookingView(data({ weekly }), q({ service: "2", day: "2027-01-03" }), NOW) as TimeStep;
    expect(v.selected!.date).toBe("2026-12-29");
  });

  it("יום מחוץ לחלון → הודעה מתאימה והיום הקרוב", () => {
    const v = buildBookingView(data(), q({ service: "1", day: "2027-03-01" }), NOW) as TimeStep;
    expect(dayFullMessage(v.dayNotice!, NOW)).toMatch(/^אי אפשר לקבוע תור בתאריך שבחרת\./);
    expect(v.selected!.date).toBe("2026-12-21");
  });

  it("יום חסום מושבת ושעות של תורים קיימים לא מוצגות; בלי הפסקה בין תורים", () => {
    const blocks = [{ start: il("2026-12-22", "00:00"), end: il("2026-12-23", "00:00") }];
    const appointments = [{ start: il("2026-12-21", "09:00"), end: il("2026-12-21", "09:30") }];
    const v = buildBookingView(data({ blocks, appointments }), q({ service: "2" }), NOW) as TimeStep;
    expect(v.days.find((d) => d.date === "2026-12-22")).toMatchObject({ status: "closed", slots: [] }); // מושבת, לא נבחר
    const labels = v.selected!.slots.map((s) => s.label);
    expect(labels).not.toContain("09:00");
    expect(labels).not.toContain("09:15");
    expect(labels[0]).toBe("09:30");
  });

  it("אין שום שעה פנויה בחלון → selected = null (מצב ריק)", () => {
    const empty = buildBookingView(data({ weekly: [] }), q({ service: "1" }), NOW) as TimeStep;
    expect(empty).toMatchObject({ step: 2, selected: null });
    expect(empty.days.every((d) => d.status === "closed")).toBe(true);
    expect(buildBookingView(data({ weekly: [] }), q({ service: "1", day: "2026-12-22" }), NOW)).toMatchObject({ dayNotice: null });
  });

  it("step=2 עם time: חוזרים לבחירה, והשעה מסומנת", () => {
    const v = buildBookingView(data(), q({ step: "2", service: "1", day: "2026-12-22", time: "10:15" }), NOW) as TimeStep;
    expect(v).toMatchObject({ step: 2, selectedTime: "10:15" });
    expect(v.selected!.date).toBe("2026-12-22");
  });

  it("הודעת שגיאה מהכתובת עוברת לתצוגה", () => {
    expect(buildBookingView(data(), q({ service: "1", err: "not_available" }), NOW)).toMatchObject({ error: "not_available" });
  });
});

describe("שלב 3 – בדיקה חוזרת בשרת (checkBookable)", () => {
  it("שעה פנויה → סיכום", () => {
    const v = buildBookingView(data(), q({ service: "1", day: "2026-12-22", time: "10:15" }), NOW) as SummaryStep;
    expect(v.step).toBe(3);
    expect(v.slot).toEqual({ start: "2026-12-22T08:15:00Z", end: "2026-12-22T09:00:00Z", label: "10:15" });
    expect(v.day.label).toBe("יום שלישי 22 בדצמבר");
  });

  it("שעה שנתפסה בינתיים → חזרה לבחירת שעה באותו יום, not_available", () => {
    const appointments = [{ start: il("2026-12-22", "10:00"), end: il("2026-12-22", "10:30") }];
    const v = buildBookingView(data({ appointments }), q({ service: "1", day: "2026-12-22", time: "10:15" }), NOW);
    expect(v).toEqual({ step: "redirect", location: "/book?service=1&day=2026-12-22&err=not_available" });
  });

  it("פחות משעה מראש → too_soon", () => {
    const v = buildBookingView(data(), q({ service: "1", day: "2026-12-21", time: "09:00" }), il("2026-12-21", "08:30"));
    expect(v).toEqual({ step: "redirect", location: "/book?service=1&day=2026-12-21&err=too_soon" });
  });

  it("שעה שכבר עברה → too_soon", () => {
    const v = buildBookingView(data(), q({ service: "1", day: "2026-12-21", time: "09:00" }), il("2026-12-21", "12:00"));
    expect(v).toMatchObject({ location: expect.stringContaining("err=too_soon") });
  });

  it("מחוץ לחלון 14 הימים → outside_window, בלי היום", () => {
    const v = buildBookingView(data(), q({ service: "1", day: "2027-01-05", time: "10:00" }), NOW);
    expect(v).toEqual({ step: "redirect", location: "/book?service=1&err=outside_window" });
  });

  it("שעה שלא ברשת (10:05), מחוץ לשעות (20:00) או בלי יום → not_available", () => {
    for (const p of <Record<string, string>[]>[
      { service: "1", day: "2026-12-22", time: "10:05" },
      { service: "1", day: "2026-12-22", time: "20:00" },
      { service: "1", time: "10:00" },
    ]) {
      expect(buildBookingView(data(), q(p), NOW), JSON.stringify(p)).toMatchObject({ location: expect.stringContaining("err=not_available") });
    }
  });

  it("המשך לא נכנס בגלל תספורת ארוכה יותר (שינוי סוג אחרי בחירת שעה) → not_available", () => {
    // 12:30 מתאים ל-30 דקות אבל לא ל-45
    expect(buildBookingView(data(), q({ service: "2", day: "2026-12-22", time: "12:30" }), NOW).step).toBe(3);
    expect(buildBookingView(data(), q({ service: "1", day: "2026-12-22", time: "12:30" }), NOW)).toMatchObject({ step: "redirect" });
  });
});

describe("טעינה מהמסד (D1) – סיבוב אחד", () => {
  async function seeded() {
    const { d1, raw } = createTestD1();
    for (const r of WEEK) raw.prepare("INSERT INTO weekly_hours (weekday, start_min, end_min) VALUES (?, ?, ?)").run(r.weekday, r.startMin, r.endMin);
    const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
    const appt = (start: Date, end: Date, status = "booked", code = Math.random().toString(36)) =>
      raw
        .prepare(
          `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, status, manage_code_hash)
           VALUES (1, 'תספורת מלאה', 45, 'בדיקה', '972500000000', ?, ?, ?, ?)`,
        )
        .run(iso(start), iso(end), status, code);
    appt(il("2026-12-22", "10:00"), il("2026-12-22", "10:45")); // פעיל
    appt(il("2026-12-22", "16:00"), il("2026-12-22", "16:45"), "cancelled_by_customer"); // מבוטל – לא תופס
    appt(il("2026-12-20", "10:00"), il("2026-12-20", "10:45")); // עבר
    appt(il("2027-02-01", "10:00"), il("2027-02-01", "10:45")); // אחרי החלון
    raw
      .prepare("INSERT INTO availability_blocks (starts_at, ends_at, reason) VALUES (?, ?, ?)")
      .run(iso(il("2026-12-23", "00:00")), iso(il("2026-12-24", "00:00")), "חופש");
    raw.prepare("UPDATE services SET active = 0 WHERE name = 'תספורת ילד'").run();
    raw.prepare("UPDATE services SET price_ils = 80 WHERE name = 'רק שיער'").run();
    return d1;
  }

  it("טוען סוגים פעילים, שעות, חסימות ותורים פעילים בחלון – ב-batch אחד", async () => {
    const d1 = await seeded();
    let batches = 0;
    let alls = 0;
    const counting = new Proxy(d1, {
      get(t, k) {
        if (k === "batch") return (s: D1PreparedStatement[]) => (batches++, t.batch(s));
        if (k === "prepare")
          return (sql: string) => {
            const st = t.prepare(sql);
            const all = st.all.bind(st);
            return Object.assign(st, { all: (...a: []) => (alls++, all(...a)) });
          };
        return Reflect.get(t, k);
      },
    });
    const d = await loadBookingData(counting as D1Database, NOW);
    expect(batches).toBe(1);
    expect(alls).toBe(0);
    expect(d.services.map((s) => s.name)).toEqual(["תספורת מלאה", "רק שיער", "רק זקן"]);
    expect(d.services.find((s) => s.name === "רק שיער")!.price).toBe(80);
    expect(d.weekly).toHaveLength(WEEK.length);
    expect(d.blocks).toHaveLength(1);
    expect(d.appointments).toEqual([{ start: il("2026-12-22", "10:00"), end: il("2026-12-22", "10:45") }]);
  });

  it("שלב 1: רק סוגי התספורת", async () => {
    const d = await loadBookingData(await seeded(), NOW, false);
    expect(d.services).toHaveLength(3);
    expect(d.weekly).toEqual([]);
  });

  it("מקצה לקצה: הנתונים מהמסד → שעות פנויות", async () => {
    const d = await loadBookingData(await seeded(), NOW);
    const [full] = d.services;
    const v = buildBookingView(d, q({ service: String(full!.id), day: "2026-12-22" }), NOW) as TimeStep;
    const labels = v.selected!.slots.map((s) => s.label);
    expect(labels).not.toContain("10:00");
    expect(labels).toContain("10:45"); // מיד כשהתור נגמר
    expect(labels).toContain("16:00"); // התור המבוטל לא תופס
    expect(v.days.find((x) => x.date === "2026-12-23")?.status).toBe("closed"); // יום חסום – מושבת
    const hidden = buildBookingView(d, q({ service: "4" }), NOW);
    expect(hidden).toMatchObject({ step: 1, notice: "service_unavailable" });
  });

  it("windowEnd: חצות שאחרי היום האחרון בחלון", () => {
    expect(windowEnd(NOW).toISOString()).toBe("2027-01-04T22:00:00.000Z");
  });
});
