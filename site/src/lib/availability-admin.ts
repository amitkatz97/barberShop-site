/**
 * F7 – ניהול זמינות: ולידציה של טפסי האדמין וגישה למסד (weekly_hours, availability_blocks).
 * החישוב עצמו של שעות פנויות – ב-availability.ts (טהור).
 */
import type { Interval, WeeklyRange } from "./availability";
import { addDays, isLocalDate, localDateOf, localMinutesOf, parseTime, toIsoUtc, zonedToUtc } from "./time";

export const MAX_RANGES_PER_DAY = 6;
export const SLOT_MIN = 5; // משבצות של 5 דקות (appointment_slots)
export const MAX_BLOCK_DAYS = 366;
export const REASON_MAX = 60;

/* ---------------- שעות קבועות ---------------- */

export interface RangeValues {
  start: string;
  end: string;
}
export interface DayValues {
  closed: boolean;
  ranges: RangeValues[];
}
/** 7 ימים, 0 = ראשון. */
export type WeekValues = DayValues[];

export type WeekValidation =
  | { ok: true; ranges: WeeklyRange[] }
  | { ok: false; errors: Record<number, string[]>; values: WeekValues };

/** קורא את טופס השבוע. שמות השדות: d<יום>-closed, d<יום>-count, d<יום>-start-<i>, d<יום>-end-<i>. */
export function weekValuesFrom(get: (key: string) => unknown): WeekValues {
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return Array.from({ length: 7 }, (_, wd) => {
    const count = Math.min(Math.max(Number(str(get(`d${wd}-count`))) || 0, 0), MAX_RANGES_PER_DAY + 1);
    const ranges = Array.from({ length: count }, (_, i) => ({
      start: str(get(`d${wd}-start-${i}`)).trim(),
      end: str(get(`d${wd}-end-${i}`)).trim(),
    }));
    return { closed: get(`d${wd}-closed`) === "on", ranges };
  });
}

export function weekValuesFromRanges(weekly: WeeklyRange[]): WeekValues {
  const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return Array.from({ length: 7 }, (_, wd) => {
    const ranges = weekly
      .filter((r) => r.weekday === wd)
      .sort((a, b) => a.startMin - b.startMin)
      .map((r) => ({ start: fmt(r.startMin), end: fmt(r.endMin) }));
    return { closed: ranges.length === 0, ranges };
  });
}

export function validateWeek(values: WeekValues): WeekValidation {
  const errors: Record<number, string[]> = {};
  const ranges: WeeklyRange[] = [];

  values.forEach((day, wd) => {
    const dayErrors: string[] = [];
    if (day.closed) return; // יום חופש: אין טווחים
    const parsed: { startMin: number; endMin: number; n: number }[] = [];
    day.ranges.forEach((r, i) => {
      const n = i + 1;
      if (!r.start && !r.end) return; // שורה ריקה – מתעלמים
      if (!r.start || !r.end) return void dayErrors.push(`טווח ${n}: חסרה שעת ${!r.start ? "התחלה" : "סיום"}.`);
      const s = parseTime(r.start);
      const e = parseTime(r.end);
      if (s === null || e === null) return void dayErrors.push(`טווח ${n}: שעה לא תקינה. כותבים כך: 09:00.`);
      if (s % SLOT_MIN || e % SLOT_MIN) return void dayErrors.push(`טווח ${n}: שעות בקפיצות של 5 דקות (למשל 09:00 או 09:05).`);
      if (e <= s)
        return void dayErrors.push(`טווח ${n}: שעת הסיום צריכה להיות אחרי שעת ההתחלה (טווח לא עובר את חצות).`);
      parsed.push({ startMin: s, endMin: e, n });
    });
    if (parsed.length > MAX_RANGES_PER_DAY) dayErrors.push(`עד ${MAX_RANGES_PER_DAY} טווחים ביום.`);
    const sorted = [...parsed].sort((a, b) => a.startMin - b.startMin);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i]!.startMin < sorted[i - 1]!.endMin)
        dayErrors.push(`טווחים ${sorted[i - 1]!.n} ו-${sorted[i]!.n} חופפים. כל שעה צריכה להופיע רק פעם אחת.`);
    }
    if (dayErrors.length) errors[wd] = dayErrors;
    else for (const p of sorted) ranges.push({ weekday: wd, startMin: p.startMin, endMin: p.endMin });
  });

  if (Object.keys(errors).length) return { ok: false, errors, values };
  return { ok: true, ranges };
}

/* ---------------- חסימות חד-פעמיות ---------------- */

export interface BlockValues {
  dateFrom: string;
  dateTo: string;
  allDay: boolean;
  timeFrom: string;
  timeTo: string;
  reason: string;
}
export type BlockField = "dateFrom" | "dateTo" | "timeFrom" | "timeTo" | "reason";

export type BlockValidation =
  | { ok: true; block: { start: Date; end: Date; reason: string | null } }
  | { ok: false; errors: Partial<Record<BlockField, string>>; values: BlockValues };

export function blockValuesFrom(get: (key: string) => unknown): BlockValues {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return {
    dateFrom: str(get("dateFrom")),
    dateTo: str(get("dateTo")),
    allDay: get("allDay") === "on",
    timeFrom: str(get("timeFrom")),
    timeTo: str(get("timeTo")),
    reason: str(get("reason")).replace(/\s+/g, " "),
  };
}

export function emptyBlockValues(): BlockValues {
  return { dateFrom: "", dateTo: "", allDay: true, timeFrom: "", timeTo: "", reason: "" };
}

export function validateBlock(values: BlockValues, now: Date): BlockValidation {
  const errors: Partial<Record<BlockField, string>> = {};
  const today = localDateOf(now);

  if (!values.dateFrom) errors.dateFrom = "צריך תאריך.";
  else if (!isLocalDate(values.dateFrom)) errors.dateFrom = "תאריך לא תקין.";
  else if (values.dateFrom < today) errors.dateFrom = "התאריך כבר עבר.";

  if (values.reason.length > REASON_MAX) errors.reason = `עד ${REASON_MAX} תווים.`;

  let start: Date | null = null;
  let end: Date | null = null;

  if (values.allDay) {
    const to = values.dateTo || values.dateFrom;
    if (values.dateTo && !isLocalDate(values.dateTo)) errors.dateTo = "תאריך לא תקין.";
    else if (!errors.dateFrom && values.dateFrom && to < values.dateFrom)
      errors.dateTo = "תאריך הסיום צריך להיות באותו יום או אחרי תאריך ההתחלה.";
    else if (!errors.dateFrom && values.dateFrom && to > addDays(values.dateFrom, MAX_BLOCK_DAYS - 1))
      errors.dateTo = `עד ${MAX_BLOCK_DAYS} ימים בחסימה אחת.`;
    if (!errors.dateFrom && !errors.dateTo && values.dateFrom) {
      start = zonedToUtc(values.dateFrom, 0);
      end = zonedToUtc(addDays(to, 1), 0);
    }
  } else {
    if (values.dateTo && values.dateTo !== values.dateFrom)
      errors.dateTo = "טווח שעות הוא ביום אחד. לכמה ימים – סמן \"כל היום\".";
    const s = values.timeFrom ? parseTime(values.timeFrom) : null;
    const e = values.timeTo ? parseTime(values.timeTo) : null;
    if (!values.timeFrom) errors.timeFrom = "צריך שעת התחלה, או לסמן \"כל היום\".";
    else if (s === null) errors.timeFrom = "שעה לא תקינה. כותבים כך: 13:00.";
    else if (s % SLOT_MIN) errors.timeFrom = "בקפיצות של 5 דקות.";
    if (!values.timeTo) errors.timeTo = "צריך שעת סיום.";
    else if (e === null) errors.timeTo = "שעה לא תקינה. כותבים כך: 15:30.";
    else if (e % SLOT_MIN) errors.timeTo = "בקפיצות של 5 דקות.";
    else if (s !== null && e <= s) errors.timeTo = "שעת הסיום צריכה להיות אחרי שעת ההתחלה.";
    if (!errors.dateFrom && !errors.timeFrom && !errors.timeTo && values.dateFrom && s !== null && e !== null) {
      start = zonedToUtc(values.dateFrom, s);
      end = zonedToUtc(values.dateFrom, e);
    }
  }

  if (start && end && end.getTime() <= now.getTime() && !errors.timeTo) errors.timeTo = "השעה הזו כבר עברה.";

  if (Object.keys(errors).length || !start || !end) return { ok: false, errors, values };
  return { ok: true, block: { start, end, reason: values.reason || null } };
}

export interface BlockRow extends Interval {
  id: number;
  reason: string | null;
}

/** תיאור חסימה לרשימה: "ב׳ 24.12 · כל היום" / "ב׳ 24.12 – ד׳ 26.12 · כל היום" / "ב׳ 24.12 · 13:00–15:00". */
export function describeBlock(b: Interval, short: (date: string) => string): string {
  const sd = localDateOf(b.start);
  const sm = localMinutesOf(b.start);
  const lastInstant = new Date(b.end.getTime() - 1);
  const ed = localDateOf(lastInstant);
  const em = localMinutesOf(b.end);
  // שעות בתוך LRI…PDI: בטקסט עברי (RTL) טווח "13:00–15:30" היה מתהפך ל-"15:30–13:00"
  const fmt = (m: number) => `\u2066${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}\u2069`;
  if (sm === 0 && em === 0) return sd === ed ? `${short(sd)} · כל היום` : `${short(sd)} – ${short(ed)} · כל היום`;
  if (sd === localDateOf(b.end)) return `${short(sd)} · \u2066${fmt(sm)}–${fmt(em)}\u2069`;
  return `${short(sd)} ${fmt(sm)} – ${short(localDateOf(b.end))} ${fmt(em)}`;
}

/* ---------------- מסד נתונים ---------------- */

export async function loadWeekly(db: D1Database): Promise<WeeklyRange[]> {
  const { results } = await db
    .prepare("SELECT weekday, start_min, end_min FROM weekly_hours ORDER BY weekday, start_min")
    .all<{ weekday: number; start_min: number; end_min: number }>();
  return results.map((r) => ({ weekday: r.weekday, startMin: r.start_min, endMin: r.end_min }));
}

/** מחליף את כל השעות הקבועות בפעולה אחת (batch = טרנזקציה ב-D1). */
export async function saveWeekly(db: D1Database, ranges: WeeklyRange[]): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM weekly_hours"),
    ...ranges.map((r) =>
      db.prepare("INSERT INTO weekly_hours (weekday, start_min, end_min) VALUES (?1, ?2, ?3)").bind(r.weekday, r.startMin, r.endMin),
    ),
  ]);
}

/** חסימות שעוד לא נגמרו, לפי סדר. */
export async function listBlocks(db: D1Database, now: Date): Promise<BlockRow[]> {
  const { results } = await db
    .prepare("SELECT id, starts_at, ends_at, reason FROM availability_blocks WHERE ends_at > ?1 ORDER BY starts_at, id")
    .bind(toIsoUtc(now))
    .all<{ id: number; starts_at: string; ends_at: string; reason: string | null }>();
  return results.map((r) => ({ id: r.id, start: new Date(r.starts_at), end: new Date(r.ends_at), reason: r.reason }));
}

export async function addBlock(db: D1Database, block: { start: Date; end: Date; reason: string | null }): Promise<number> {
  const row = await db
    .prepare("INSERT INTO availability_blocks (starts_at, ends_at, reason) VALUES (?1, ?2, ?3) RETURNING id")
    .bind(toIsoUtc(block.start), toIsoUtc(block.end), block.reason)
    .first<{ id: number }>();
  return row!.id;
}

export async function deleteBlock(db: D1Database, id: number): Promise<boolean> {
  const r = await db.prepare("DELETE FROM availability_blocks WHERE id = ?1").bind(id).run();
  return Boolean(r.meta.changes);
}

export interface AppointmentRow extends Interval {
  id: number;
  customerName: string;
  serviceName: string;
}

/** תורים פעילים שעוד לא נגמרו (לאזהרה, ובהמשך לחישוב שעות פנויות). */
export async function loadUpcomingAppointments(db: D1Database, now: Date): Promise<AppointmentRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, customer_name, service_name, starts_at, ends_at FROM appointments
       WHERE status = 'booked' AND ends_at > ?1 ORDER BY starts_at`,
    )
    .bind(toIsoUtc(now))
    .all<{ id: number; customer_name: string; service_name: string; starts_at: string; ends_at: string }>();
  return results.map((r) => ({
    id: r.id,
    customerName: r.customer_name,
    serviceName: r.service_name,
    start: new Date(r.starts_at),
    end: new Date(r.ends_at),
  }));
}
