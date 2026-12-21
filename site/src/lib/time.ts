/**
 * זמנים: הכל נשמר ב-UTC, ומוצג ומחושב לפי שעון ישראל (Asia/Jerusalem), כולל מעבר שעון קיץ/חורף.
 * תאריך מקומי = מחרוזת "YYYY-MM-DD". שעת קיר = דקות מחצות (0–1440).
 * רק Intl, בלי ספריות.
 */

export const TIME_ZONE = "Asia/Jerusalem";

const partsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function zonedParts(instant: Date): ZonedParts {
  const out: Record<string, number> = {};
  for (const p of partsFmt.formatToParts(instant)) if (p.type !== "literal") out[p.type] = Number(p.value);
  return out as unknown as ZonedParts;
}

/** הפרש שעון ישראל מ-UTC בדקות ברגע נתון (120 בחורף, 180 בקיץ). */
export function tzOffsetMinutes(instant: Date): number {
  const p = zonedParts(instant);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60000);
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function isLocalDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function ymd(date: string): [number, number, number] {
  return date.split("-").map(Number) as [number, number, number];
}

/** התאריך המקומי (ישראל) של רגע נתון. */
export function localDateOf(instant: Date): string {
  const p = zonedParts(instant);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** שעת הקיר בישראל של רגע נתון, בדקות מחצות. */
export function localMinutesOf(instant: Date): number {
  const p = zonedParts(instant);
  return p.hour * 60 + p.minute;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = ymd(date);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** יום בשבוע של תאריך מקומי: 0 = ראשון ... 6 = שבת (כמו weekly_hours.weekday). */
export function weekdayOf(date: string): number {
  const [y, m, d] = ymd(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * תאריך מקומי + שעת קיר (דקות, עד 1440) → רגע ב-UTC.
 * שעה שלא קיימת (בקפיצה לשעון קיץ) נדחפת קדימה; שעה כפולה (בחזרה לחורף) – המופע הראשון.
 */
export function zonedToUtc(date: string, minutes: number): Date {
  const [y, m, d] = ymd(date);
  const base = Date.UTC(y, m - 1, d, 0, minutes);
  // ההפרש לפני ואחרי (יום אחורה/קדימה מכסה מעבר שעון סביב התאריך)
  const offsets = [...new Set([tzOffsetMinutes(new Date(base - 864e5)), tzOffsetMinutes(new Date(base + 864e5)), tzOffsetMinutes(new Date(base))])];
  const valid = offsets.map((o) => base - o * 60000).filter((utc, i) => tzOffsetMinutes(new Date(utc)) === offsets[i]);
  if (valid.length > 0) return new Date(Math.min(...valid)); // כפולה → המוקדם
  // שעה שלא קיימת (קפיצה קדימה): לפי ההפרש הקטן → נדחפת קדימה
  return new Date(base - Math.min(...offsets) * 60000);
}

/** "09:30" */
export function formatMinutes(minutes: number): string {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** "09:30" → 570. ערך לא תקין → null. "24:00" מתקבל רק אם allow24. */
export function parseTime(s: string, allow24 = false): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59) return null;
  if (h === 24 && min === 0 && allow24) return 1440;
  if (h > 23) return null;
  return h * 60 + min;
}

/** שעת הקיר של רגע ב-UTC, לתצוגה: "09:30". */
export function formatLocalTime(instant: Date): string {
  return formatMinutes(localMinutesOf(instant));
}

export const WEEKDAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"] as const;
export const WEEKDAY_SHORT = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"] as const;

/** "ג׳ 23.12" */
export function formatShortDate(date: string): string {
  const [, m, d] = ymd(date);
  return `${WEEKDAY_SHORT[weekdayOf(date)]} ${d}.${m}`;
}

/** "יום שלישי 23.12.2026" */
export function formatLongDate(date: string): string {
  const [y, m, d] = ymd(date);
  return `יום ${WEEKDAY_NAMES[weekdayOf(date)]} ${d}.${m}.${y}`;
}

/** ISO ב-UTC בלי מילישניות, כמו בשאר המסד: 2026-12-20T07:30:00Z */
export function toIsoUtc(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}
