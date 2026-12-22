/**
 * F9 – יומן תורים לספר: תצוגת יום ושבוע, וביטול תור על ידי המספרה.
 *
 * - הכל לפי שעון ישראל: יום = מחצות לחצות בישראל (גם ביום מעבר שעון: 23 או 25 שעות).
 *   שבוע = ראשון עד שבת (כמו weekly_hours).
 * - שאילתה אחת לתצוגה (db.batch): תורים, חסימות ושעות קבועות.
 * - תור שנמצא מחוץ לזמינות הנוכחית (למשל נקבע לפני ששינו שעות) מסומן – הוא לא מתבטל לבד (QA F7).
 * - ביטול על ידי המספרה: status = cancelled_by_shop. השעה מתפנה מיד, כי מניעת הכפילות
 *   (INSERT … WHERE NOT EXISTS + האינדקס החלקי 0004) מתחשבת רק בתורים booked.
 *   לא נשלחת שום הודעה: לא לספר (F6: "ביטול שהספר עצמו עושה לא שולח לו התראה"),
 *   ולא ללקוח (requirements: "הודעה על ביטול מצד המספרה" מחוץ לתכולה).
 */
import { findConflicts, mergeRanges, type Interval, type WeeklyRange } from "./availability";
import { formatLocalMobile } from "./phone";
import {
  addDays,
  formatLocalTime,
  formatMinutes,
  isLocalDate,
  localDateOf,
  toIsoUtc,
  weekdayOf,
  zonedToUtc,
} from "./time";

export type JournalView = "day" | "week";

export interface JournalQuery {
  view: JournalView;
  /** YYYY-MM-DD בישראל */
  date: string;
  /** להציג גם תורים מבוטלים */
  showCancelled: boolean;
}

const MIN_DATE = "2020-01-01";
const MAX_DATE = "2100-12-31";

/** ?view=day|week&date=YYYY-MM-DD&show=all. ערך לא תקין → ברירת מחדל (יום, היום). */
export function parseJournalQuery(params: URLSearchParams, now: Date): JournalQuery {
  const v = params.get("view");
  const d = params.get("date") ?? "";
  const date = isLocalDate(d) && d >= MIN_DATE && d <= MAX_DATE ? d : localDateOf(now);
  return { view: v === "week" ? "week" : "day", date, showCancelled: params.get("show") === "all" };
}

export function journalUrl(q: { view: JournalView; date: string; showCancelled?: boolean }, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams({ view: q.view, date: q.date });
  if (q.showCancelled) p.set("show", "all");
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return `/admin/appointments?${p}`;
}

/** ראשון של השבוע שבו נמצא התאריך. */
export function weekStart(date: string): string {
  return addDays(date, -weekdayOf(date));
}

/** התאריכים שהתצוגה מכסה: יום אחד, או ראשון–שבת. */
export function viewDates(view: JournalView, date: string): string[] {
  if (view === "day") return [date];
  const start = weekStart(date);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** הטווח ב-UTC: מחצות הראשון עד חצות שאחרי האחרון (בישראל). */
export function rangeUtc(dates: string[]): Interval {
  return { start: zonedToUtc(dates[0]!, 0), end: zonedToUtc(addDays(dates[dates.length - 1]!, 1), 0) };
}

/** לאן מעבירים "הקודם / הבא". */
export function stepDate(view: JournalView, date: string, dir: -1 | 1): string {
  return view === "day" ? addDays(date, dir) : addDays(weekStart(date), 7 * dir);
}

/* ---------------- נתונים ---------------- */

export type AppointmentStatus = "booked" | "cancelled_by_customer" | "cancelled_by_shop";

export interface JournalAppointment extends Interval {
  id: number;
  customerName: string;
  /** E.164 */
  phone: string;
  serviceName: string;
  status: AppointmentStatus;
}

export interface JournalBlock extends Interval {
  id: number;
  reason: string | null;
}

export interface JournalData {
  appointments: JournalAppointment[];
  blocks: JournalBlock[];
  weekly: WeeklyRange[];
}

/** שאילתה אחת (batch) לכל התצוגה. */
export async function loadJournal(db: D1Database, range: Interval, showCancelled: boolean): Promise<JournalData> {
  const from = toIsoUtc(range.start);
  const to = toIsoUtc(range.end);
  const [a, b, w] = await db.batch([
    db
      .prepare(
        `SELECT id, customer_name, customer_phone, service_name, starts_at, ends_at, status FROM appointments
         WHERE starts_at < ?2 AND ends_at > ?1 ${showCancelled ? "" : "AND status = 'booked'"}
         ORDER BY starts_at, id`,
      )
      .bind(from, to),
    db
      .prepare("SELECT id, starts_at, ends_at, reason FROM availability_blocks WHERE starts_at < ?2 AND ends_at > ?1 ORDER BY starts_at, id")
      .bind(from, to),
    db.prepare("SELECT weekday, start_min, end_min FROM weekly_hours ORDER BY weekday, start_min"),
  ]);
  type ARow = { id: number; customer_name: string; customer_phone: string; service_name: string; starts_at: string; ends_at: string; status: AppointmentStatus };
  type BRow = { id: number; starts_at: string; ends_at: string; reason: string | null };
  type WRow = { weekday: number; start_min: number; end_min: number };
  return {
    appointments: ((a!.results ?? []) as ARow[]).map((r) => ({
      id: r.id,
      customerName: r.customer_name,
      phone: r.customer_phone,
      serviceName: r.service_name,
      status: r.status,
      start: new Date(r.starts_at),
      end: new Date(r.ends_at),
    })),
    blocks: ((b!.results ?? []) as BRow[]).map((r) => ({ id: r.id, reason: r.reason, start: new Date(r.starts_at), end: new Date(r.ends_at) })),
    weekly: ((w!.results ?? []) as WRow[]).map((r) => ({ weekday: r.weekday, startMin: r.start_min, endMin: r.end_min })),
  };
}

/* ---------------- בניית התצוגה ---------------- */

export type AvailabilityFlag = "outside_hours" | "blocked" | null;
export type TimeState = "past" | "now" | "future";

export interface JournalAppointmentItem {
  kind: "appointment";
  id: number;
  start: Date;
  end: Date;
  /** "09:30–10:15" */
  timeRange: string;
  customerName: string;
  phone: string;
  /** "050-1234567" */
  phoneDisplay: string;
  serviceName: string;
  status: AppointmentStatus;
  timeState: TimeState;
  /** רק לתורים פעילים */
  flag: AvailabilityFlag;
  /** אפשר לבטל: פעיל ועוד לא נגמר */
  cancellable: boolean;
}

export interface JournalBlockItem {
  kind: "block";
  id: number;
  start: Date;
  end: Date;
  /** "13:00–15:00" או "כל היום" (החלק של החסימה ביום הזה) */
  timeRange: string;
  allDay: boolean;
  reason: string | null;
}

export type JournalItem = JournalAppointmentItem | JournalBlockItem;

export interface JournalDay {
  date: string;
  weekday: number;
  isToday: boolean;
  isPast: boolean;
  /** שעות הפתיחה של היום: ["09:00–13:00", "16:00–19:00"]; ריק = סגור */
  hours: string[];
  items: JournalItem[];
  /** תורים פעילים בלבד */
  activeCount: number;
}

/** "09:30–10:15"; סוף בחצות של יום אחר → "24:00" */
function timeRangeText(start: Date, end: Date, dayEnd: Date): string {
  const e = end.getTime() >= dayEnd.getTime() ? "24:00" : formatLocalTime(end);
  return `${formatLocalTime(start)}–${e}`;
}

export const FLAG_TEXT: Record<Exclude<AvailabilityFlag, null>, string> = {
  outside_hours: "מחוץ לשעות",
  blocked: "בזמן חסימה",
};

export const STATUS_TEXT: Record<Exclude<AppointmentStatus, "booked">, string> = {
  cancelled_by_customer: "בוטל ע״י הלקוח",
  cancelled_by_shop: "בוטל ע״י המספרה",
};

export function buildJournal(data: JournalData, dates: string[], now: Date): JournalDay[] {
  const active = data.appointments.filter((a) => a.status === "booked");
  // סימון לפי הזמינות הנוכחית, גם לתורים שעברו (now = 0: לא מדלגים על אף תור)
  const flags = new Map(findConflicts(active, data.weekly, data.blocks, new Date(0)).map((c) => [c.appointment.id, c.reason]));
  const today = localDateOf(now);
  const t = now.getTime();

  return dates.map((date) => {
    const dayStart = zonedToUtc(date, 0);
    const dayEnd = zonedToUtc(addDays(date, 1), 0);
    const inDay = (i: Interval) => i.start.getTime() < dayEnd.getTime() && i.end.getTime() > dayStart.getTime();
    const wd = weekdayOf(date);

    // תור שייך ליום שבו הוא מתחיל (תור לא חוצה חצות בפועל)
    const appts: JournalAppointmentItem[] = data.appointments
      .filter((a) => localDateOf(a.start) === date)
      .map((a) => {
        const timeState: TimeState = a.end.getTime() <= t ? "past" : a.start.getTime() <= t ? "now" : "future";
        return {
          kind: "appointment",
          id: a.id,
          start: a.start,
          end: a.end,
          timeRange: timeRangeText(a.start, a.end, dayEnd),
          customerName: a.customerName,
          phone: a.phone,
          phoneDisplay: formatLocalMobile(a.phone),
          serviceName: a.serviceName,
          status: a.status,
          timeState,
          flag: a.status === "booked" ? (flags.get(a.id) ?? null) : null,
          cancellable: a.status === "booked" && timeState !== "past",
        };
      });

    const blocks: JournalBlockItem[] = data.blocks.filter(inDay).map((b) => {
      const s = new Date(Math.max(b.start.getTime(), dayStart.getTime()));
      const e = new Date(Math.min(b.end.getTime(), dayEnd.getTime()));
      const allDay = s.getTime() === dayStart.getTime() && e.getTime() === dayEnd.getTime();
      return { kind: "block", id: b.id, start: s, end: e, timeRange: allDay ? "כל היום" : timeRangeText(s, e, dayEnd), allDay, reason: b.reason };
    });

    const items: JournalItem[] = [...appts, ...blocks].sort(
      (x, y) => x.start.getTime() - y.start.getTime() || (x.kind === y.kind ? x.id - y.id : x.kind === "block" ? -1 : 1),
    );
    return {
      date,
      weekday: wd,
      isToday: date === today,
      isPast: date < today,
      hours: mergeRanges(data.weekly.filter((r) => r.weekday === wd)).map((r) => `${formatMinutes(r.startMin)}–${formatMinutes(r.endMin)}`),
      items,
      activeCount: appts.filter((a) => a.status === "booked").length,
    };
  });
}

/* ---------------- ביטול על ידי המספרה ---------------- */

export interface CancelTarget {
  id: number;
  customerName: string;
  phone: string;
  serviceName: string;
  start: Date;
  end: Date;
  status: AppointmentStatus;
}

export async function findAppointment(db: D1Database, id: number): Promise<CancelTarget | null> {
  const r = await db
    .prepare("SELECT id, customer_name, customer_phone, service_name, starts_at, ends_at, status FROM appointments WHERE id = ?1")
    .bind(id)
    .first<{ id: number; customer_name: string; customer_phone: string; service_name: string; starts_at: string; ends_at: string; status: AppointmentStatus }>();
  if (!r) return null;
  return {
    id: r.id,
    customerName: r.customer_name,
    phone: r.customer_phone,
    serviceName: r.service_name,
    start: new Date(r.starts_at),
    end: new Date(r.ends_at),
    status: r.status,
  };
}

export type CancelResult =
  | { ok: true; appointment: CancelTarget; already: boolean }
  | { ok: false; reason: "not_found" | "past" };

/**
 * מבטל תור פעיל. פקודה אחת (אטומית): רק אם הוא עדיין booked ועוד לא נגמר.
 * פעם שנייה (רענון, לחיצה כפולה, תור שהלקוח ביטל בינתיים) → already, בלי שינוי.
 * ics_sequence עולה, כדי שעדכון יומן עתידי (F10) יחליף את האירוע הישן.
 */
export async function cancelByShop(db: D1Database, id: number, now: Date): Promise<CancelResult> {
  const nowIso = toIsoUtc(now);
  const updated = await db
    .prepare(
      `UPDATE appointments
       SET status = 'cancelled_by_shop', cancelled_at = ?2, updated_at = ?2, ics_sequence = ics_sequence + 1
       WHERE id = ?1 AND status = 'booked' AND ends_at > ?2
       RETURNING id`,
    )
    .bind(id, nowIso)
    .first<{ id: number }>();
  const appt = await findAppointment(db, id);
  if (!appt) return { ok: false, reason: "not_found" };
  if (updated) return { ok: true, appointment: appt, already: false };
  if (appt.status !== "booked") return { ok: true, appointment: appt, already: true };
  return { ok: false, reason: "past" };
}

/**
 * תצוגת שבוע: איזה יום נפתח מראש. השבוע של היום – היום; שבוע אחר – היום הראשון שיש בו תורים פעילים
 * (אם אין תורים בכלל – היום הראשון בשבוע).
 */
export function weekOpenDate(days: readonly Pick<JournalDay, "date" | "isToday" | "activeCount">[]): string | undefined {
  return (days.find((d) => d.isToday) ?? days.find((d) => d.activeCount > 0) ?? days[0])?.date;
}
