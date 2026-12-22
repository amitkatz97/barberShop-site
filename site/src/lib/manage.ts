/**
 * F10a – הלקוח מנהל את התור שלו: צפייה, ביטול ושינוי (בלי קוד אימות ב-SMS, שהוא F10b).
 *
 * שתי דרכי גישה לאותו תור, עם אותם כללים בדיוק:
 * - הקישור האישי /my/<קוד> (128 ביט; במסד רק גיבוב) – manage-code.ts.
 * - מכשיר מזוהה (עוגייה; במסד רק גיבוב) – /my/t/<id>, רק אם המכשיר מקושר לתור הזה.
 *
 * כללים (requirements F10):
 * - שינוי וביטול רק כשנשארו יותר משעתיים עד התור ("בדיוק שעתיים לפני כבר חסום"). נבדק גם בשרת,
 *   באותה פקודת SQL שמשנה את התור – כך שאין חלון בין הבדיקה לכתיבה.
 * - שינוי: רק יום ושעה (אותו סוג, אותו משך). פקודת UPDATE אחת: התור עובר לשעה החדשה רק אם היא פנויה
 *   (בלי לספור את התור עצמו – הזזה ברבע שעה חופפת לשעה הישנה), ורק אם התור עוד פעיל ובשעה המקורית.
 *   אין רגע שבו התור תופס שתי שעות או אף שעה. אותו קישור אישי. ics_sequence עולה.
 * - ביטול: status = cancelled_by_customer, ics_sequence עולה. השעה מתפנה מיד (רק booked נספר).
 */
import { availableDays, type AvailabilityInput, type DaySlots, type Slot } from "./availability";
import { buildDayOptions, loadBookingData, resolveSlot, type BookingError, type DayOption } from "./booking";
import { formatLocalTime, localDateOf, toIsoUtc } from "./time";
import { hashDeviceToken } from "./manage-code";

/** "אפשר לשנות או לבטל עד שעתיים לפני התור" */
export const LOCK_MS = 2 * 60 * 60 * 1000;

export type AppointmentStatus = "booked" | "cancelled_by_customer" | "cancelled_by_shop";

export interface ManageAppt {
  id: number;
  customerName: string;
  /** E.164 */
  phone: string;
  serviceName: string;
  durationMin: number;
  start: Date;
  end: Date;
  status: AppointmentStatus;
  icsSequence: number;
  manageCodeHash: string;
}

type Row = {
  id: number;
  customer_name: string;
  customer_phone: string;
  service_name: string;
  duration_min: number;
  starts_at: string;
  ends_at: string;
  status: AppointmentStatus;
  ics_sequence: number;
  manage_code_hash: string;
};

const COLUMNS = "id, customer_name, customer_phone, service_name, duration_min, starts_at, ends_at, status, ics_sequence, manage_code_hash";

function fromRow(r: Row): ManageAppt {
  return {
    id: r.id,
    customerName: r.customer_name,
    phone: r.customer_phone,
    serviceName: r.service_name,
    durationMin: r.duration_min,
    start: new Date(r.starts_at),
    end: new Date(r.ends_at),
    status: r.status,
    icsSequence: r.ics_sequence,
    manageCodeHash: r.manage_code_hash,
  };
}

export async function getAppointment(db: D1Database, id: number): Promise<ManageAppt | null> {
  const r = await db.prepare(`SELECT ${COLUMNS} FROM appointments WHERE id = ?1`).bind(id).first<Row>();
  return r ? fromRow(r) : null;
}

/* ---------------- מצב התור ---------------- */

/**
 * open = אפשר לשנות ולבטל. locked = נשארו שעתיים או פחות (הכפתורים מושבתים).
 * past = התור כבר התחיל/עבר (בלי כפתורים). cancelled / cancelled_by_shop – בוטל.
 */
export type ManageState = "open" | "locked" | "past" | "cancelled" | "cancelled_by_shop";

export function manageState(a: Pick<ManageAppt, "status" | "start" | "end">, now: Date): ManageState {
  if (a.status === "cancelled_by_customer") return "cancelled";
  if (a.status === "cancelled_by_shop") return "cancelled_by_shop";
  if (a.start.getTime() <= now.getTime()) return "past";
  return a.start.getTime() - now.getTime() > LOCK_MS ? "open" : "locked";
}

/** הגבול כמחרוזת ISO להשוואה במסד: תור "פתוח" אם starts_at > now + 2h. */
function lockIso(now: Date): string {
  return toIsoUtc(new Date(now.getTime() + LOCK_MS));
}

/* ---------------- ביטול ---------------- */

export type CancelResult =
  | { ok: true; appointment: ManageAppt; already: boolean }
  | { ok: false; reason: "locked" | "past" | "not_found" | "cancelled_by_shop" };

/** ביטול על ידי הלקוח. פקודה אחת: רק אם עדיין booked ונשארו יותר משעתיים. פעם שנייה – already. */
export async function cancelByCustomer(db: D1Database, id: number, now: Date): Promise<CancelResult> {
  const nowIso = toIsoUtc(now);
  const row = await db
    .prepare(
      `UPDATE appointments
       SET status = 'cancelled_by_customer', cancelled_at = ?2, updated_at = ?2, ics_sequence = ics_sequence + 1
       WHERE id = ?1 AND status = 'booked' AND starts_at > ?3
       RETURNING ${COLUMNS}`,
    )
    .bind(id, nowIso, lockIso(now))
    .first<Row>();
  if (row) return { ok: true, appointment: fromRow(row), already: false };
  const a = await getAppointment(db, id);
  if (!a) return { ok: false, reason: "not_found" };
  const s = manageState(a, now);
  if (s === "cancelled") return { ok: true, appointment: a, already: true };
  if (s === "cancelled_by_shop") return { ok: false, reason: "cancelled_by_shop" };
  return { ok: false, reason: s === "past" ? "past" : "locked" };
}

/* ---------------- שינוי ---------------- */

export interface ChangeOptions {
  input: AvailabilityInput;
  all: DaySlots[];
  days: DayOption[];
}

/**
 * השעות שאפשר לעבור אליהן: כללי F3 (זמינות, 14 יום, שעה מראש, מקום רצוף למשך של התור),
 * כשהתור עצמו לא נחשב תפוס – אבל השעה הנוכחית שלו לא מוצגת כאפשרות.
 */
export async function changeOptions(db: D1Database, a: ManageAppt, now: Date): Promise<ChangeOptions> {
  const data = await loadBookingData(db, now, true);
  const own = (i: { start: Date; end: Date }) => i.start.getTime() === a.start.getTime() && i.end.getTime() === a.end.getTime();
  const input: AvailabilityInput = {
    weekly: data.weekly,
    blocks: data.blocks,
    appointments: data.appointments.filter((i) => !own(i)),
    durationMin: a.durationMin,
    now,
  };
  const current = toIsoUtc(a.start);
  const all = availableDays(input).map((d) => ({ ...d, slots: d.slots.filter((s) => s.start !== current) }));
  return { input, all, days: buildDayOptions(all, input) };
}

export type ChangeResult =
  | { ok: true; appointment: ManageAppt; previousStart: Date }
  | { ok: false; reason: BookingError | "conflict" | "unchanged" | "locked" | "past" | "not_active" };

/**
 * מעביר את התור ליום ולשעה שנבחרו. קודם בדיקה לפי כללי F3 (להודעה ברורה), ואז פקודת UPDATE אחת
 * שבודקת שוב בתוך המסד: התור עדיין booked, עדיין בשעה המקורית, נשארו יותר משעתיים,
 * ואין תור פעיל אחר (לא הוא עצמו) או חסימה שחופפים לשעה החדשה.
 */
export async function changeTime(
  db: D1Database,
  a: ManageAppt,
  opts: ChangeOptions,
  day: string | null,
  time: string | null,
  now: Date,
): Promise<ChangeResult> {
  const state = manageState(a, now);
  if (state !== "open") return { ok: false, reason: state === "past" ? "past" : state === "locked" ? "locked" : "not_active" };
  if (day && time && localDateOf(a.start) === day && formatLocalTime(a.start) === time) return { ok: false, reason: "unchanged" };
  const r = resolveSlot(opts.input, opts.all, day, time);
  if (!r.ok) return { ok: false, reason: r.reason };
  return moveAppointment(db, a, r.slot, now);
}

/** החלק האטומי של השינוי (נפרד, כדי לבדוק מרוצים). */
export async function moveAppointment(db: D1Database, a: ManageAppt, slot: Pick<Slot, "start" | "end">, now: Date): Promise<ChangeResult> {
  const nowIso = toIsoUtc(now);
  let row: Row | null;
  try {
    row = await db
      .prepare(
        `UPDATE appointments
         SET starts_at = ?2, ends_at = ?3, updated_at = ?4, ics_sequence = ics_sequence + 1
         WHERE id = ?1 AND status = 'booked' AND starts_at = ?5 AND starts_at > ?6
           AND NOT EXISTS (
                 SELECT 1 FROM appointments o
                 WHERE o.id != ?1 AND o.status = 'booked' AND o.starts_at < ?3 AND o.ends_at > ?2)
           AND NOT EXISTS (
                 SELECT 1 FROM availability_blocks b
                 WHERE b.starts_at < ?3 AND b.ends_at > ?2)
         RETURNING ${COLUMNS}`,
      )
      .bind(a.id, slot.start, slot.end, nowIso, toIsoUtc(a.start), lockIso(now))
      .first<Row>();
  } catch (err) {
    // גיבוי (0004): תור פעיל אחר באותה שעת התחלה
    if (/UNIQUE constraint failed: appointments\.starts_at/.test(String((err as Error)?.message ?? err))) return { ok: false, reason: "conflict" };
    throw err;
  }
  if (row) return { ok: true, appointment: fromRow(row), previousStart: a.start };
  const fresh = await getAppointment(db, a.id);
  if (!fresh || fresh.status !== "booked" || fresh.start.getTime() !== a.start.getTime()) return { ok: false, reason: "not_active" };
  const s = manageState(fresh, now);
  if (s !== "open") return { ok: false, reason: s === "past" ? "past" : "locked" };
  return { ok: false, reason: "conflict" };
}

/* ---------------- זיהוי מכשיר ---------------- */

/** 30 יום בלי שימוש → המכשיר והקשר שלו לתורים נמחקים (requirements F10). */
export const DEVICE_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
/** לא כותבים last_seen_at בכל צפייה – רק אם עברו 12 שעות מהעדכון הקודם */
const TOUCH_AFTER_MS = 12 * 60 * 60 * 1000;

/** מקשר את המכשיר לתור (פתיחת קישור אישי). יוצר את המכשיר אם צריך. */
export async function linkDevice(db: D1Database, token: string, appointmentId: number, now: Date): Promise<void> {
  const hash = await hashDeviceToken(token);
  const nowIso = toIsoUtc(now);
  await db.batch([
    db
      .prepare(
        `INSERT INTO devices (token_hash, created_at, last_seen_at) VALUES (?1, ?2, ?2)
         ON CONFLICT (token_hash) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
      )
      .bind(hash, nowIso),
    db
      .prepare(
        `INSERT OR IGNORE INTO device_appointments (device_id, appointment_id, created_at)
         SELECT id, ?2, ?3 FROM devices WHERE token_hash = ?1`,
      )
      .bind(hash, appointmentId, nowIso),
  ]);
}

export interface DeviceView {
  /** המכשיר קיים במסד (העוגייה עוד בתוקף מבחינתנו) */
  known: boolean;
  /** תורים פעילים שעוד לא התחילו, לפי הסדר */
  upcoming: ManageAppt[];
  /** תורים שהמספרה ביטלה ושהשעה המקורית שלהם עוד לא עברה */
  cancelledByShop: ManageAppt[];
}

/**
 * מה המכשיר רואה (פס / "התורים שלי"). תורים שעברו ותורים שהלקוח ביטל לא מוצגים.
 * מעדכן last_seen_at (לכל היותר פעם ב-12 שעות).
 */
export async function deviceView(db: D1Database, token: string, now: Date): Promise<DeviceView> {
  const hash = await hashDeviceToken(token);
  const nowIso = toIsoUtc(now);
  const [dev, rows] = await db.batch([
    db.prepare("SELECT id, last_seen_at FROM devices WHERE token_hash = ?1 AND last_seen_at > ?2").bind(hash, toIsoUtc(new Date(now.getTime() - DEVICE_IDLE_MS))),
    db
      .prepare(
        `SELECT ${COLUMNS.split(", ").map((c) => `a.${c}`).join(", ")} FROM appointments a
         JOIN device_appointments da ON da.appointment_id = a.id
         JOIN devices d ON d.id = da.device_id
         WHERE d.token_hash = ?1 AND d.last_seen_at > ?3 AND a.starts_at > ?2 AND a.status IN ('booked', 'cancelled_by_shop')
         ORDER BY a.starts_at, a.id`,
      )
      .bind(hash, nowIso, toIsoUtc(new Date(now.getTime() - DEVICE_IDLE_MS))),
  ]);
  const d = (dev?.results?.[0] ?? null) as { id: number; last_seen_at: string } | null;
  if (!d) return { known: false, upcoming: [], cancelledByShop: [] };
  if (now.getTime() - Date.parse(d.last_seen_at) > TOUCH_AFTER_MS) {
    await db.prepare("UPDATE devices SET last_seen_at = ?2 WHERE id = ?1").bind(d.id, nowIso).run();
  }
  const list = ((rows?.results ?? []) as Row[]).map(fromRow);
  return {
    known: true,
    upcoming: list.filter((a) => a.status === "booked"),
    cancelledByShop: list.filter((a) => a.status === "cancelled_by_shop"),
  };
}

/** האם המכשיר מקושר לתור (גישה ל-/my/t/<id>). */
export async function deviceOwns(db: D1Database, token: string, appointmentId: number, now: Date): Promise<boolean> {
  const r = await db
    .prepare(
      `SELECT d.id, d.last_seen_at FROM device_appointments da JOIN devices d ON d.id = da.device_id
       WHERE d.token_hash = ?1 AND da.appointment_id = ?2 AND d.last_seen_at > ?3`,
    )
    .bind(await hashDeviceToken(token), appointmentId, toIsoUtc(new Date(now.getTime() - DEVICE_IDLE_MS)))
    .first<{ id: number; last_seen_at: string }>();
  if (!r) return false;
  // העוגייה מתחדשת ל-30 יום בכל שימוש – גם השרת (כמו ב-deviceView, לכל היותר פעם ב-12 שעות)
  if (now.getTime() - Date.parse(r.last_seen_at) > TOUCH_AFTER_MS) {
    await db.prepare("UPDATE devices SET last_seen_at = ?2 WHERE id = ?1").bind(r.id, toIsoUtc(now)).run();
  }
  return true;
}

/** "הסתר מהמכשיר הזה": מוחק את המכשיר ואת הקשר שלו לתורים (CASCADE). התורים עצמם לא משתנים. */
export async function forgetDevice(db: D1Database, token: string): Promise<void> {
  await db.prepare("DELETE FROM devices WHERE token_hash = ?1").bind(await hashDeviceToken(token)).run();
}

/** מוחק מכשירים שלא היו בשימוש 30 יום (והקשר שלהם לתורים). רץ ברקע אחרי כתיבות. */
export async function purgeStaleDevices(db: D1Database, now: Date): Promise<void> {
  await db.prepare("DELETE FROM devices WHERE last_seen_at < ?1").bind(toIsoUtc(new Date(now.getTime() - DEVICE_IDLE_MS))).run();
}
