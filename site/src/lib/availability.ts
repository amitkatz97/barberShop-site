/**
 * F7 + F3: חישוב שעות פנויות. מודול טהור (בלי מסד ובלי שעון מערכת) – כל הקלט מועבר מבחוץ.
 *
 * כללים (requirements F3):
 * - רק בתוך הזמינות הקבועה (weekly_hours, שעון קיר בישראל), ובמקום רצוף למשך התספורת.
 * - לא בחסימות (availability_blocks) ולא על תורים קיימים. אין הפסקה בין תורים: תור יכול
 *   להתחיל בדיוק כשהקודם נגמר.
 * - חלון: מהיום ועד 14 יום קדימה (תאריכים בישראל; ב-13.12 היום האחרון הוא 27.12).
 * - לפחות 60 דקות מראש: תור ב-11:00 מוצג עד 10:00 כולל.
 * - הכל לפי שעון ישראל, כולל ימי מעבר שעון.
 */
import { addDays, formatLocalTime, formatMinutes, localDateOf, toIsoUtc, WEEKDAY_SHORT, weekdayOf, zonedToUtc } from "./time";

export interface WeeklyRange {
  /** 0 = ראשון ... 6 = שבת */
  weekday: number;
  /** דקות מחצות, שעון קיר בישראל */
  startMin: number;
  endMin: number;
}

/** קטע זמן ב-UTC (חסימה או תור). */
export interface Interval {
  start: Date;
  end: Date;
}

export interface AvailabilityRules {
  /** כמה ימים קדימה (בנוסף להיום). ברירת מחדל 14. */
  windowDays: number;
  /** מינימום דקות בין עכשיו לתחילת התור. ברירת מחדל 60. */
  leadMin: number;
  /** כל כמה דקות מוצעת שעת התחלה (בנוסף לשעות שבהן תור/חסימה נגמרים). */
  stepMin: number;
}

/**
 * stepMin = 15 (docs/decisions.md, 2026-12-21).
 * בכל מקרה, שעת סיום של תור קיים או של חסימה מוצעת תמיד כשעת התחלה (בלי "חור").
 */
export const DEFAULT_RULES: AvailabilityRules = { windowDays: 14, leadMin: 60, stepMin: 15 };

export interface Slot {
  start: string; // ISO UTC
  end: string; // ISO UTC
  /** שעת קיר בישראל, "09:30" */
  label: string;
}

export interface DaySlots {
  date: string; // YYYY-MM-DD בישראל
  weekday: number;
  slots: Slot[];
}

export interface AvailabilityInput {
  weekly: WeeklyRange[];
  blocks: Interval[];
  /** תורים פעילים בלבד (status = booked). */
  appointments: Interval[];
  durationMin: number;
  now: Date;
  rules?: Partial<AvailabilityRules>;
}

/** מאחד טווחים חופפים או צמודים של אותו יום (9–12 + 12–15 = 9–15). */
export function mergeRanges(ranges: { startMin: number; endMin: number }[]): { startMin: number; endMin: number }[] {
  const sorted = ranges.filter((r) => r.endMin > r.startMin).sort((a, b) => a.startMin - b.startMin);
  const out: { startMin: number; endMin: number }[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.startMin <= last.endMin) last.endMin = Math.max(last.endMin, r.endMin);
    else out.push({ startMin: r.startMin, endMin: r.endMin });
  }
  return out;
}

function overlaps(aStart: number, aEnd: number, b: Interval): boolean {
  return aStart < b.end.getTime() && b.start.getTime() < aEnd;
}

/** הטווחים של תאריך מקומי, כקטעי UTC. */
export function dayRangesUtc(weekly: WeeklyRange[], date: string): Interval[] {
  const wd = weekdayOf(date);
  return mergeRanges(weekly.filter((r) => r.weekday === wd)).map((r) => ({
    start: zonedToUtc(date, r.startMin),
    end: zonedToUtc(date, r.endMin),
  }));
}

/** רשימת התאריכים בחלון ההזמנה: מהיום (בישראל) ועד windowDays קדימה, כולל. */
export function bookingDates(now: Date, windowDays = DEFAULT_RULES.windowDays): string[] {
  const today = localDateOf(now);
  return Array.from({ length: windowDays + 1 }, (_, i) => addDays(today, i));
}

/** השעות הפנויות ליום אחד. */
export function slotsForDate(input: AvailabilityInput, date: string): Slot[] {
  const rules = { ...DEFAULT_RULES, ...input.rules };
  const durMs = input.durationMin * 60000;
  const earliest = input.now.getTime() + rules.leadMin * 60000;
  const busy = [...input.blocks, ...input.appointments];
  const result = new Map<number, Slot>();

  for (const range of dayRangesUtc(input.weekly, date)) {
    const rs = range.start.getTime();
    const re = range.end.getTime();
    const candidates = new Set<number>();
    for (let t = rs; t < re; t += rules.stepMin * 60000) candidates.add(t);
    // מיד כשתור או חסימה נגמרים – בלי הפסקה בין תורים
    for (const b of busy) {
      const e = b.end.getTime();
      if (e >= rs && e < re) candidates.add(e);
    }
    for (const t of candidates) {
      const end = t + durMs;
      if (end > re || t < earliest) continue;
      if (busy.some((b) => overlaps(t, end, b))) continue;
      const start = new Date(t);
      result.set(t, { start: toIsoUtc(start), end: toIsoUtc(new Date(end)), label: formatLocalTime(start) });
    }
  }
  return dedupeLabels([...result.entries()].sort((a, b) => a[0] - b[0]).map(([, s]) => s));
}

/**
 * ליל החזרה לשעון חורף: השעה 01:00–01:59 קורית פעמיים, ולכן אותה תווית ("01:15") יכולה להופיע פעמיים.
 * ללקוח מוצגת כל שעה פעם אחת – נשאר המופע הראשון (המוקדם, כמו zonedToUtc). הרשימה ממוינת לפי זמן.
 * כך גם checkBookable דוחה את המופע השני, והתצוגה והבדיקה בשרת תמיד מסכימות.
 */
export function dedupeLabels(slots: Slot[]): Slot[] {
  const seen = new Set<string>();
  return slots.filter((s) => (seen.has(s.label) ? false : (seen.add(s.label), true)));
}

/** כל ימי החלון, כל אחד עם השעות הפנויות שלו (גם ימים בלי שעות; התצוגה מחליטה מה להראות). */
export function availableDays(input: AvailabilityInput): DaySlots[] {
  const rules = { ...DEFAULT_RULES, ...input.rules };
  return bookingDates(input.now, rules.windowDays).map((date) => ({
    date,
    weekday: weekdayOf(date),
    slots: slotsForDate(input, date),
  }));
}

/** היום הפנוי הקרוב מתאריך נתון והלאה (F3: "אם אין שעה פנויה ביום שנבחר, מוצג היום הפנוי הקרוב"). */
export function nearestAvailableDay(days: DaySlots[], fromDate: string): DaySlots | null {
  return days.find((d) => d.date >= fromDate && d.slots.length > 0) ?? null;
}

/**
 * בדיקה בצד השרת (F3/F4): האם אפשר לקבוע תור שמתחיל בדיוק ב-start. אותם כללים כמו בתצוגה.
 * מחזיר סיבה ברורה כשלא.
 */
export function checkBookable(
  input: AvailabilityInput,
  start: Date,
): { ok: true; slot: Slot } | { ok: false; reason: "outside_window" | "too_soon" | "not_available" } {
  const rules = { ...DEFAULT_RULES, ...input.rules };
  const date = localDateOf(start);
  const dates = bookingDates(input.now, rules.windowDays);
  if (date < dates[0]! || date > dates[dates.length - 1]!) return { ok: false, reason: "outside_window" };
  if (start.getTime() < input.now.getTime() + rules.leadMin * 60000) return { ok: false, reason: "too_soon" };
  const slot = slotsForDate(input, date).find((s) => s.start === toIsoUtc(start));
  if (!slot) return { ok: false, reason: "not_available" };
  return { ok: true, slot };
}

export interface Conflict<T extends Interval = Interval> {
  appointment: T;
  reason: "outside_hours" | "blocked";
}

/**
 * F7: תורים קיימים (עתידיים) שכבר לא בתוך הזמינות – מחוץ לשעות הקבועות, או בתוך חסימה.
 * התורים לא מתבטלים; זה רק בשביל האזהרה לספר.
 */
export function findConflicts<T extends Interval>(
  appointments: T[],
  weekly: WeeklyRange[],
  blocks: Interval[],
  now: Date,
): Conflict<T>[] {
  const out: Conflict<T>[] = [];
  for (const a of appointments) {
    if (a.end.getTime() <= now.getTime()) continue;
    const s = a.start.getTime();
    const e = a.end.getTime();
    if (blocks.some((b) => overlaps(s, e, b))) {
      out.push({ appointment: a, reason: "blocked" });
      continue;
    }
    const inside = dayRangesUtc(weekly, localDateOf(a.start)).some((r) => r.start.getTime() <= s && e <= r.end.getTime());
    if (!inside) out.push({ appointment: a, reason: "outside_hours" });
  }
  return out.sort((x, y) => x.appointment.start.getTime() - y.appointment.start.getTime());
}

export interface HoursLine {
  /** "א׳–ה׳" / "ו׳" */
  days: string;
  /** "09:00–13:00, 16:00–19:00" או "סגור" */
  hours: string;
  closed: boolean;
}

/**
 * שעות הפתיחה לתצוגה (F1: "שעות הפתיחה מוצגות לפי הזמינות שהספר הגדיר").
 * ימים רצופים עם אותן שעות מאוחדים לשורה אחת. אין שעות בכלל → null (מוצג טקסט זמני).
 */
export function openingHoursSummary(weekly: WeeklyRange[]): HoursLine[] | null {
  if (!weekly.some((r) => r.endMin > r.startMin)) return null;
  const perDay = Array.from({ length: 7 }, (_, wd) =>
    mergeRanges(weekly.filter((r) => r.weekday === wd))
      .map((r) => `${formatMinutes(r.startMin)}–${formatMinutes(r.endMin)}`)
      .join(", "),
  );
  const lines: HoursLine[] = [];
  let i = 0;
  while (i < 7) {
    let j = i;
    while (j + 1 < 7 && perDay[j + 1] === perDay[i]) j++;
    lines.push({
      days: i === j ? WEEKDAY_SHORT[i]! : `${WEEKDAY_SHORT[i]}–${WEEKDAY_SHORT[j]}`,
      hours: perDay[i] || "סגור",
      closed: !perDay[i],
    });
    i = j + 1;
  }
  return lines;
}
