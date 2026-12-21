/**
 * F2 + F3 – שלבי ההזמנה הראשונים ב-/book: בחירת תספורת, ואז יום ושעה.
 *
 * כל המצב נמצא בכתובת (GET), בלי מידע אישי: ?service=<id>&day=YYYY-MM-DD&time=HH:MM.
 * כך הדף עובד בלי JavaScript, ורענון / כפתור "חזרה" בדפדפן לא מאבדים את הבחירה.
 *
 * החלוקה כאן:
 * - parseBookingQuery: קריאה וולידציה של הכתובת (לא סומכים על שום ערך).
 * - loadBookingData: כל מה שצריך מהמסד, בסיבוב אחד (batch).
 * - buildBookingView: טהור – מחליט איזה שלב להציג ומה בו. השעות מחושבות רק ב-availability.ts.
 */
import {
  availableDays,
  checkBookable,
  dayRangesUtc,
  DEFAULT_RULES,
  nearestAvailableDay,
  type AvailabilityInput,
  type DaySlots,
  type Interval,
  type Slot,
  type WeeklyRange,
} from "./availability";
import { rowToService, type Service } from "./services";
import { addDays, formatLocalTime, formatMinutes, isLocalDate, localDateOf, parseTime, toIsoUtc, WEEKDAY_NAMES, WEEKDAY_SHORT, weekdayOf, zonedToUtc } from "./time";

/* ---------------- תאריכים לתצוגה ---------------- */

export const MONTH_NAMES = [
  "ינואר",
  "פברואר",
  "מרץ",
  "אפריל",
  "מאי",
  "יוני",
  "יולי",
  "אוגוסט",
  "ספטמבר",
  "אוקטובר",
  "נובמבר",
  "דצמבר",
] as const;

/** "יום שלישי 22 בדצמבר" – לקורא מסך ולכותרות. */
export function spokenDate(date: string): string {
  const [, m, d] = date.split("-").map(Number) as [number, number, number];
  return `יום ${WEEKDAY_NAMES[weekdayOf(date)]} ${d} ב${MONTH_NAMES[m - 1]}`;
}

export interface DayOption {
  date: string;
  /** "ג׳" */
  weekdayShort: string;
  /** "22.12" */
  dayMonth: string;
  /** "יום שלישי 22 בדצמבר" */
  label: string;
  slots: Slot[];
  /**
   * open = יש שעה פנויה (אפשר לבחור).
   * full = נשארו שעות עבודה שאפשר לקבוע בהן, ותורים קיימים תופסים אותן ("מלא").
   * none = נשארו שעות עבודה, אבל אין בהן תור אפשרי: הן בתוך השעה שלפני (רק היום), או קצרות מהתספורת ("אין תורים").
   * closed = לא נשארו ביום שעות עבודה: יום בלי שעות, חסום, או שהיום כבר אחרי שעת הסגירה ("סגור").
   * full/none/closed מוצגים מושבתים (החלטת הבעלים 2026-12-21).
   */
  status: DayStatus;
}

export type DayStatus = "open" | "full" | "none" | "closed";

export const DAY_STATUS_TEXT: Record<Exclude<DayStatus, "open">, string> = { full: "מלא", none: "אין תורים", closed: "סגור" };

/** שעות העבודה של יום (UTC) מרגע from והלאה, בלי החסימות. */
export function workingTimeFrom(input: AvailabilityInput, date: string, from: number): Interval[] {
  let parts: Interval[] = dayRangesUtc(input.weekly, date)
    .filter((r) => r.end.getTime() > from)
    .map((r) => ({ start: new Date(Math.max(r.start.getTime(), from)), end: r.end }));
  for (const b of input.blocks) {
    const bs = b.start.getTime();
    const be = b.end.getTime();
    parts = parts.flatMap((p) => {
      const ps = p.start.getTime();
      const pe = p.end.getTime();
      if (be <= ps || bs >= pe) return [p];
      const out: Interval[] = [];
      if (bs > ps) out.push({ start: p.start, end: new Date(bs) });
      if (be < pe) out.push({ start: new Date(be), end: p.end });
      return out;
    });
  }
  return parts;
}

/** הסטטוס של יום בלי שעה פנויה (ראו DayOption.status). */
export function emptyDayStatus(input: AvailabilityInput, date: string): Exclude<DayStatus, "open"> {
  const now = input.now.getTime();
  if (workingTimeFrom(input, date, now).length === 0) return "closed";
  const leadMin = input.rules?.leadMin ?? DEFAULT_RULES.leadMin;
  const bookable = workingTimeFrom(input, date, now + leadMin * 60000);
  const booked = bookable.some((w) =>
    input.appointments.some((a) => a.start.getTime() < w.end.getTime() && w.start.getTime() < a.end.getTime()),
  );
  return booked ? "full" : "none";
}

export function toDayOption(d: DaySlots, status: DayStatus = "open"): DayOption {
  const [, m, day] = d.date.split("-").map(Number) as [number, number, number];
  return {
    date: d.date,
    weekdayShort: WEEKDAY_SHORT[d.weekday]!,
    dayMonth: `${day}.${m}`,
    label: spokenDate(d.date),
    slots: d.slots,
    status,
  };
}

/**
 * כל ימי החלון, לפי הסדר (הקרוב ראשון). יום בלי שעה פנויה מוצג מושבת, עם "מלא", "אין תורים" או "סגור"
 * (החלטת הבעלים 2026-12-21: כך ברור שהיום תפוס). בלי input – כל יום בלי שעות נחשב "מלא".
 */
export function buildDayOptions(days: DaySlots[], input?: AvailabilityInput): DayOption[] {
  return days.map((d) =>
    toDayOption(d, d.slots.length > 0 ? "open" : input ? emptyDayStatus(input, d.date) : "full"),
  );
}

/* ---------------- הכתובת ---------------- */

export const BOOKING_ERRORS = ["not_available", "too_soon", "outside_window"] as const;
export type BookingError = (typeof BOOKING_ERRORS)[number];

export interface BookingQuery {
  /** מזהה תקין מבחינת צורה (מספר חיובי). עוד לא נבדק מול המסד. */
  serviceId: number | null;
  /** YYYY-MM-DD תקין, או null */
  day: string | null;
  /** "10:15" מנורמל, או null */
  time: string | null;
  /** step=1: חזרה לבחירת תספורת; step=2: חזרה לבחירת שעה (גם כשיש time) */
  step: 1 | 2 | null;
  error: BookingError | null;
}

const MAX_SERVICE_ID = 1_000_000_000;

export function parseBookingQuery(params: URLSearchParams): BookingQuery {
  const one = (k: string) => (params.get(k) ?? "").trim();

  const serviceRaw = one("service");
  let serviceId: number | null = null;
  if (/^\d{1,10}$/.test(serviceRaw)) {
    const n = Number(serviceRaw);
    if (n >= 1 && n <= MAX_SERVICE_ID) serviceId = n;
  }

  const dayRaw = one("day");
  const day = isLocalDate(dayRaw) ? dayRaw : null;

  const timeRaw = one("time");
  const mins = /^\d{2}:\d{2}$/.test(timeRaw) ? parseTime(timeRaw) : null;
  const time = mins === null ? null : formatMinutes(mins);

  const stepRaw = one("step");
  const step = stepRaw === "1" ? 1 : stepRaw === "2" ? 2 : null;

  const errRaw = one("err");
  const error = (BOOKING_ERRORS as readonly string[]).includes(errRaw) ? (errRaw as BookingError) : null;

  return { serviceId, day, time, step, error };
}

/** כתובת של שלב בהזמנה. רק פרמטרים שיש להם ערך. */
export function bookingUrl(p: { service?: number | null; day?: string | null; time?: string | null; step?: 1 | 2; err?: BookingError }): string {
  const q = new URLSearchParams();
  if (p.step) q.set("step", String(p.step));
  if (p.service) q.set("service", String(p.service));
  if (p.day) q.set("day", p.day);
  if (p.time) q.set("time", p.time);
  if (p.err) q.set("err", p.err);
  const s = q.toString();
  return s ? `/book?${s}` : "/book";
}

/* ---------------- מסד הנתונים ---------------- */

export interface BookingData {
  services: Service[];
  weekly: WeeklyRange[];
  blocks: Interval[];
  /** תורים פעילים (booked) שחופפים לחלון */
  appointments: Interval[];
}

/** הרגע שבו נגמר חלון ההזמנה: חצות שאחרי היום האחרון בחלון (שעון ישראל). */
export function windowEnd(now: Date, windowDays = DEFAULT_RULES.windowDays): Date {
  return zonedToUtc(addDays(localDateOf(now), windowDays + 1), 0);
}

/**
 * כל הנתונים לשלבי ההזמנה בסיבוב אחד למסד (batch).
 * withAvailability = false (שלב 1): רק סוגי התספורת.
 */
export async function loadBookingData(db: D1Database, now: Date, withAvailability = true): Promise<BookingData> {
  const servicesStmt = db.prepare(
    `SELECT id, name, description, duration_min, price_ils, sort_order, active
     FROM services WHERE active = 1 ORDER BY sort_order, id`,
  );
  if (!withAvailability) {
    const { results } = await servicesStmt.all<Parameters<typeof rowToService>[0]>();
    return { services: results.map(rowToService), weekly: [], blocks: [], appointments: [] };
  }
  const from = toIsoUtc(now);
  const to = toIsoUtc(windowEnd(now));
  const [svc, wk, bl, ap] = await db.batch([
    servicesStmt,
    db.prepare("SELECT weekday, start_min, end_min FROM weekly_hours ORDER BY weekday, start_min"),
    db.prepare("SELECT starts_at, ends_at FROM availability_blocks WHERE ends_at > ?1 AND starts_at < ?2").bind(from, to),
    db
      .prepare("SELECT starts_at, ends_at FROM appointments WHERE status = 'booked' AND ends_at > ?1 AND starts_at < ?2")
      .bind(from, to),
  ]);
  const rows = <T>(r: D1Result | undefined) => (r?.results ?? []) as T[];
  const toInterval = (r: { starts_at: string; ends_at: string }): Interval => ({ start: new Date(r.starts_at), end: new Date(r.ends_at) });
  return {
    services: rows<Parameters<typeof rowToService>[0]>(svc).map(rowToService),
    weekly: rows<{ weekday: number; start_min: number; end_min: number }>(wk).map((r) => ({
      weekday: r.weekday,
      startMin: r.start_min,
      endMin: r.end_min,
    })),
    blocks: rows<{ starts_at: string; ends_at: string }>(bl).map(toInterval),
    appointments: rows<{ starts_at: string; ends_at: string }>(ap).map(toInterval),
  };
}

/* ---------------- מה מציגים ---------------- */

export type ServiceNotice = "service_unavailable" | null;
export type DayNotice = { kind: "day_full"; requested: string; shown: string } | null;

export interface ServiceStep {
  step: 1;
  services: Service[];
  selectedId: number | null;
  notice: ServiceNotice;
  /** יום שנבחר קודם – נשמר כשמחליפים תספורת */
  day: string | null;
}

export interface TimeStep {
  step: 2;
  service: Service;
  /** כל ימי החלון; ימים בלי שעה פנויה (status full/closed) מוצגים מושבתים */
  days: DayOption[];
  selected: DayOption | null;
  /** השעה שנבחרה קודם (כשחוזרים משלב 3) */
  selectedTime: string | null;
  dayNotice: DayNotice;
  error: BookingError | null;
}

export interface SummaryStep {
  step: 3;
  service: Service;
  day: DayOption;
  slot: Slot;
}

export type BookingView = ServiceStep | TimeStep | SummaryStep | { step: "redirect"; location: string };

export function buildBookingView(data: BookingData, q: BookingQuery, now: Date): BookingView {
  const service = q.serviceId === null ? null : (data.services.find((s) => s.id === q.serviceId) ?? null);

  // שלב 1: אין תספורת, תספורת מוסתרת/לא קיימת, או שביקשו להחליף
  if (!service || q.step === 1) {
    return {
      step: 1,
      services: data.services,
      selectedId: service?.id ?? null,
      // מזהה בצורה תקינה שלא קיים / מוסתר (קישור ישן): הודעה עדינה. ערך זבל – מתעלמים בשקט.
      notice: q.serviceId !== null && !service ? "service_unavailable" : null,
      day: q.day,
    };
  }

  const input: AvailabilityInput = {
    weekly: data.weekly,
    blocks: data.blocks,
    appointments: data.appointments,
    durationMin: service.durationMin,
    now,
  };
  const all = availableDays(input);
  const days = buildDayOptions(all, input);
  // רק ימים שאפשר לבחור
  const open = days.filter((d) => d.status === "open");

  // שלב 3: נבחרה שעה – בודקים שוב בשרת (F3: "אותם כללים נבדקים גם בצד השרת")
  if (q.time && q.step !== 2) {
    const r = resolveSlot(input, all, q.day, q.time);
    if (!r.ok) {
      return {
        step: "redirect",
        // מחוץ לחלון: לא מחזירים את היום (הוא ממילא לא ברשימה)
        location: bookingUrl({ service: service.id, day: r.reason === "outside_window" ? null : q.day, err: r.reason }),
      };
    }
    return { step: 3, service, day: r.day, slot: r.slot };
  }

  // שלב 2
  let selected: DayOption | null = open[0] ?? null;
  let dayNotice: DayNotice = null;
  if (q.day && open.length > 0) {
    const exact = open.find((d) => d.date === q.day);
    if (exact) selected = exact;
    else {
      // F3: "אם אין שעה פנויה ביום שנבחר, מוצג היום הפנוי הקרוב"
      // מהיום שנבחר והלאה; אם אין – הקרוב לפניו. יום מחוץ לחלון – הקרוב מהיום.
      const inWindow = q.day >= all[0]!.date && q.day <= all[all.length - 1]!.date;
      const near = inWindow ? nearestAvailableDay(all, q.day) : null;
      selected = !inWindow
        ? open[0]!
        : (near && open.find((d) => d.date === near.date)) || [...open].reverse().find((d) => d.date < q.day!) || open[0]!;
      dayNotice = { kind: "day_full", requested: q.day, shown: selected.date };
    }
  }
  const selectedTime = q.time && selected?.slots.some((s) => s.label === q.time) ? q.time : null;

  return { step: 2, service, days, selected, selectedTime, dayNotice, error: q.error };
}

/**
 * יום + שעה (כמו בכתובת) → משבצת שאפשר לקבוע עכשיו, או הסיבה שלא. משמש גם את שלב 3 וגם את השמירה (F4).
 * all = availableDays(input) (מועבר כדי לא לחשב פעמיים).
 */
export function resolveSlot(
  input: AvailabilityInput,
  all: DaySlots[],
  day: string | null,
  time: string | null,
): { ok: true; day: DayOption; slot: Slot } | { ok: false; reason: BookingError } {
  if (!day || !time) return { ok: false, reason: "not_available" };
  // התווית ייחודית ביום (dedupeLabels), ולכן מזהה משבצת אחת – גם בליל מעבר השעון
  const daySlots = all.find((d) => d.date === day);
  const slot = daySlots?.slots.find((s) => s.label === time);
  const start = slot ? new Date(slot.start) : zonedToUtc(day, parseTime(time)!);
  const check = checkBookable(input, start);
  if (!check.ok) return { ok: false, reason: check.reason };
  if (!slot || !daySlots) return { ok: false, reason: "not_available" };
  return { ok: true, day: toDayOption(daySlots), slot: check.slot };
}

/* ---------------- טקסטים ---------------- */

export const ERROR_MESSAGES: Record<BookingError, string> = {
  not_available: "השעה שבחרת כבר לא פנויה. אפשר לבחור שעה אחרת.",
  too_soon: "אפשר לקבוע תור לפחות שעה מראש, והשעה שבחרת כבר קרובה מדי. אפשר לבחור שעה מאוחרת יותר.",
  outside_window: `אפשר לקבוע תור עד ${DEFAULT_RULES.windowDays} יום מראש. אפשר לבחור יום מהרשימה.`,
};

/** "אין שעות פנויות ביום שני 21 בדצמבר. היום הפנוי הקרוב: יום רביעי 23 בדצמבר." */
export function dayFullMessage(n: NonNullable<DayNotice>, now: Date): string {
  const first = localDateOf(now);
  const last = addDays(first, DEFAULT_RULES.windowDays);
  const reqText = n.requested < first || n.requested > last ? "אי אפשר לקבוע תור בתאריך שבחרת" : `אין שעות פנויות ב${spokenDate(n.requested)}`;
  return `${reqText}. היום הפנוי הקרוב: ${spokenDate(n.shown)}.`;
}

/** "10:15–11:00" (שעת הסיום לפי שעון ישראל, גם בימי מעבר שעון) */
export function slotRange(slot: Slot): string {
  return `${slot.label}–${formatLocalTime(new Date(slot.end))}`;
}
