/**
 * F4 – שלב 3: פרטים (שם וטלפון), שמירת התור ומניעת תור כפול.
 *
 * הזרימה (POST /book, עובד בלי JavaScript):
 * 1. CSRF: Origin חייב להיות האתר עצמו (בדף). 2. הגבלת קצב לפי IP (BOOKING_RATE_LIMIT).
 * 3. בדיקה חוזרת בשרת של התספורת, היום והשעה (resolveSlot → checkBookable). 4. ולידציה של שם וטלפון.
 * 5. שמירה אטומית (insertAppointment): INSERT ... SELECT ... WHERE NOT EXISTS אחד, בתוך batch.
 *    שתי בקשות מקבילות לשעות חופפות – רק אחת נשמרת. ראו docs/decisions.md (2026-12-21, F4).
 * 6. הצלחה → 303 ל-/book/done?code=<קוד אישי> (PRG). שם וטלפון לא עוברים בכתובת אף פעם.
 *    כישלון → אותו טופס עם הערכים שהוזנו, הודעה ברורה ושעות חלופיות.
 */
import { availableDays, type AvailabilityInput, type DaySlots, type Slot } from "./availability";
import {
  bookingUrl,
  ERROR_MESSAGES,
  loadBookingData,
  resolveSlot,
  spokenDate,
  type BookingData,
  type BookingError,
  type DayOption,
} from "./booking";
import { formatLocalTime, formatMinutes, isLocalDate, localDateOf, parseTime, toIsoUtc, WEEKDAY_NAMES, weekdayOf, zonedToUtc } from "./time";
import { normalizeIsraeliMobile, PHONE_ERRORS } from "./phone";
import { normalizeName } from "./customer-name";
import {
  codeFromFormKey,
  generateFormKey,
  generateManageCode,
  hashDeviceToken,
  hashManageCode,
  isWellFormedManageCode,
} from "./manage-code";
import { hitRateLimit, type RateLimitRule } from "./rate-limit";
import { retryInText } from "./admin/auth";
import { business } from "../config/business";
import type { Service } from "./services";

/* ---------------- הגבלת קצב ---------------- */

/**
 * עד 10 שליחות של טופס ההזמנה מאותה כתובת IP ב-15 דקות; השליחה ה-11 נחסמת עד סוף החלון (429).
 * מספיק להורה שקובע לכמה ילדים ומתקן טעות או שתיים, ועוצר הצפה של תורים מזויפים.
 */
export const BOOKING_RATE_LIMIT: RateLimitRule = { windowSec: 15 * 60, limit: 10 };

/* ---------------- הטופס ---------------- */

export type DetailsField = "name" | "phone";

export interface DetailsForm {
  serviceId: number | null;
  day: string | null;
  time: string | null;
  /** כפי שהוזנו (להצגה חוזרת בטופס) */
  name: string;
  phone: string;
  /** מפתח הטופס (שדה נסתר fk), אם בצורה תקינה */
  formKey: string | null;
  /** נשלחה שעה, אבל לא תקינה (למשל 25:00) */
  timeInvalid: boolean;
}

function str(form: FormData, key: string, max: number): string {
  const v = form.get(key);
  return typeof v === "string" ? v.slice(0, max) : "";
}

/** קורא את הטופס. "slot" (בחירת שעה חלופית: "YYYY-MM-DD|HH:MM") גובר על day + time. */
export function parseDetailsForm(form: FormData): DetailsForm {
  const svc = str(form, "service", 12).trim();
  const serviceId = /^\d{1,10}$/.test(svc) && Number(svc) >= 1 ? Number(svc) : null;
  let day = str(form, "day", 12).trim();
  let time = str(form, "time", 8).trim();
  const slot = str(form, "slot", 20).trim();
  const m = /^(\d{4}-\d{2}-\d{2})\|(\d{2}:\d{2})$/.exec(slot);
  if (m) [day, time] = [m[1]!, m[2]!];
  // כמו ב-GET: רק HH:MM אמיתי (00:00–23:59), מנורמל
  const mins = /^\d{2}:\d{2}$/.test(time) ? parseTime(time) : null;
  const fk = str(form, "fk", 40).trim();
  return {
    serviceId,
    day: isLocalDate(day) ? day : null,
    time: mins === null ? null : formatMinutes(mins),
    name: str(form, "name", 200),
    phone: str(form, "phone", 60),
    formKey: isWellFormedManageCode(fk) ? fk : null,
    timeInvalid: time !== "" && mins === null,
  };
}

/* ---------------- שעות חלופיות ---------------- */

export interface AltSlot {
  /** "YYYY-MM-DD|HH:MM" – הערך שנשלח בטופס */
  value: string;
  date: string;
  label: string;
  /** "יום שלישי 22 בדצמבר" */
  dayLabel: string;
}

/**
 * השעות הפנויות הקרובות לשעה שביקשו: קודם באותו יום (הכי קרובות לשעה המבוקשת, לפני או אחרי),
 * ואז הימים הבאים לפי הסדר. מוחזרות לפי סדר הזמן. requestedStart = null → הראשונות בחלון.
 */
export function alternativeSlots(days: DaySlots[], requestedStart: Date | null, max = 6): AltSlot[] {
  const pick: Slot[] = [];
  const reqDate = requestedStart ? localDateOf(requestedStart) : null;
  const reqMs = requestedStart?.getTime() ?? 0;
  const sameDay = reqDate ? (days.find((d) => d.date === reqDate)?.slots ?? []) : [];
  pick.push(
    ...[...sameDay]
      .sort((a, b) => Math.abs(Date.parse(a.start) - reqMs) - Math.abs(Date.parse(b.start) - reqMs))
      .slice(0, max),
  );
  for (const d of days) {
    if (pick.length >= max) break;
    if (reqDate && d.date <= reqDate) continue;
    pick.push(...d.slots.slice(0, max - pick.length));
  }
  // אין כלום אחרי היום המבוקש (סוף החלון) – הקרובות לפניו
  if (pick.length < max && reqDate) {
    const before = days.filter((d) => d.date < reqDate).flatMap((d) => d.slots);
    pick.push(...before.slice(-(max - pick.length)));
  }
  return pick
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .map((s) => {
      const date = localDateOf(new Date(s.start));
      return { value: `${date}|${s.label}`, date, label: s.label, dayLabel: spokenDate(date) };
    });
}

/* ---------------- שמירה אטומית ---------------- */

export interface NewAppointment {
  service: Pick<Service, "id" | "name" | "durationMin">;
  name: string;
  /** E.164 */
  phone: string;
  start: Date;
  end: Date;
  manageCodeHash: string;
  /** גיבוב עוגיית המכשיר; null = בלי קישור מכשיר */
  deviceHash: string | null;
  now: Date;
}

/** conflict = השעה תפוסה; code_taken = כבר יש תור עם אותו קוד אישי (אותו מפתח טופס, ראו submitBooking) */
export type InsertResult = { ok: true; id: number } | { ok: false; reason: "conflict" | "code_taken" };

/**
 * שומר תור רק אם אין תור פעיל (booked) או חסימה שחופפים לו – בפקודת SQL אחת.
 *
 * למה זה אטומי: ב-D1 כל הפקודות של מסד אחד רצות בסדרה על עותק ראשי יחיד (SQLite), ופקודה אחת היא
 * טרנזקציה בפני עצמה. הבדיקה (NOT EXISTS) והכתיבה (INSERT) הן אותה פקודה, ולכן שום בקשה אחרת לא יכולה
 * להיכנס ביניהן. מבין שתי בקשות חופפות, השנייה כבר רואה את התור של הראשונה ולא מוסיפה כלום (0 שורות).
 * batch ב-D1 הוא טרנזקציה אחת: קישור המכשיר נשמר יחד עם התור או בכלל לא.
 * גיבוי נוסף: אינדקס ייחודי על starts_at של תורים פעילים (migrations/0004).
 *
 * חפיפה: [start, end) מול [starts_at, ends_at). תור שמתחיל בדיוק כשקודם נגמר מותר (F3: בלי הפסקה).
 * ההשוואה היא של מחרוזות ISO באותו פורמט בדיוק (toIsoUtc, "2026-12-20T07:30:00Z"), כמו בכל המסד.
 */
export async function insertAppointment(db: D1Database, a: NewAppointment): Promise<InsertResult> {
  const startIso = toIsoUtc(a.start);
  const endIso = toIsoUtc(a.end);
  const nowIso = toIsoUtc(a.now);
  const insert = db
    .prepare(
      `INSERT INTO appointments
         (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, status,
          manage_code_hash, created_at, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, 'booked', ?8, ?9, ?9
       WHERE NOT EXISTS (
               SELECT 1 FROM appointments
               WHERE status = 'booked' AND starts_at < ?7 AND ends_at > ?6)
         AND NOT EXISTS (
               SELECT 1 FROM availability_blocks
               WHERE starts_at < ?7 AND ends_at > ?6)
       RETURNING id`,
    )
    .bind(a.service.id, a.service.name, a.service.durationMin, a.name, a.phone, startIso, endIso, a.manageCodeHash, nowIso);

  const stmts = [insert];
  if (a.deviceHash) {
    stmts.push(
      // המכשיר נוצר (או מתחדש) רק אם התור באמת נשמר
      db
        .prepare(
          `INSERT INTO devices (token_hash, created_at, last_seen_at)
           SELECT ?1, ?2, ?2 WHERE EXISTS (SELECT 1 FROM appointments WHERE manage_code_hash = ?3)
           ON CONFLICT (token_hash) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
        )
        .bind(a.deviceHash, nowIso, a.manageCodeHash),
      db
        .prepare(
          `INSERT OR IGNORE INTO device_appointments (device_id, appointment_id, created_at)
           SELECT d.id, a.id, ?3 FROM devices d JOIN appointments a ON a.manage_code_hash = ?2
           WHERE d.token_hash = ?1`,
        )
        .bind(a.deviceHash, a.manageCodeHash, nowIso),
    );
  }

  try {
    const [res] = await db.batch(stmts);
    const id = (res?.results as { id: number }[] | undefined)?.[0]?.id;
    return id ? { ok: true, id } : { ok: false, reason: "conflict" };
  } catch (err) {
    // האינדקס הייחודי מ-0004 (גיבוי): תור פעיל אחר באותה שעת התחלה
    const msg = String((err as Error)?.message ?? err);
    if (/UNIQUE constraint failed: appointments\.starts_at/.test(msg)) return { ok: false, reason: "conflict" };
    // manage_code_hash UNIQUE (0001): שתי שליחות כמעט במקביל עם אותו מפתח טופס ושעות שונות
    if (/UNIQUE constraint failed: appointments\.manage_code_hash/.test(msg)) return { ok: false, reason: "code_taken" };
    throw err;
  }
}

/* ---------------- SMS (F4) ---------------- */

/** "יום שלישי 22.12" */
export function smsDate(start: Date): string {
  const date = localDateOf(start);
  const [, m, d] = date.split("-").map(Number) as [number, number, number];
  return `יום ${WEEKDAY_NAMES[weekdayOf(date)]} ${d}.${m}`;
}

/**
 * הטקסט המדויק מהדרישות (F4):
 * "התור שלך אצל קובי טולדנו עיצוב שיער: <יום> <תאריך> ב-<שעה>. לשינוי או ביטול: <קישור אישי>"
 */
export function confirmationSmsText(start: Date, link: string): string {
  return `התור שלך אצל ${business.name}: ${smsDate(start)} ב-${formatLocalTime(start)}. לשינוי או ביטול: ${link}`;
}

/* ---------------- כל הזרימה ---------------- */

export type DetailsAlert =
  | { kind: "slot"; reason: BookingError | "conflict"; text: string }
  | { kind: "rate_limited"; text: string; retryAfterSec: number };

/** מה שצריך כדי להציג את שלב 3 (גם ב-GET וגם אחרי POST שנכשל). */
export interface DetailsState {
  service: Service;
  /** null כשהשעה כבר לא אפשרית (ואז מוצגות שעות חלופיות) */
  day: DayOption | null;
  slot: Slot | null;
  values: { name: string; phone: string };
  errors: Partial<Record<DetailsField, string>>;
  alert: DetailsAlert | null;
  alternatives: AltSlot[];
  /** היום שביקשו (לקישור "לכל השעות") */
  requestedDay: string | null;
  /** מפתח הטופס (שדה נסתר fk) – אותו מפתח נשמר כשהטופס חוזר עם שגיאה */
  formKey: string;
}

export type SubmitOutcome =
  | { kind: "redirect"; location: string }
  | { kind: "form"; status: 409 | 422 | 429; state: DetailsState; retryAfterSec?: number }
  | {
      kind: "booked";
      appointmentId: number;
      code: string;
      start: Date;
      phone: string;
      /** לשליחת ההתראה לספר (F6) */
      name: string;
      serviceName: string;
      /** שליחה חוזרת של טופס שכבר קבע את התור: אין תור חדש ואין SMS נוסף */
      duplicate?: boolean;
    };

export interface SubmitContext {
  db: D1Database;
  now: Date;
  /** מפתח הגבלת הקצב (ipBucket) */
  rateBucket: string;
  /** טוקן המכשיר מהעוגייה (או חדש); null = בלי קישור מכשיר */
  deviceToken: string | null;
}

function slotAlertText(
  reason: BookingError | "conflict",
  requested: { day: string | null; time: string | null; timeInvalid?: boolean },
): string {
  if (requested.timeInvalid) return "השעה שבחרת לא תקינה, והתור לא נקבע.";
  if (!requested.time) return "לא נבחרה שעה, והתור לא נקבע.";
  if (reason === "conflict" || reason === "not_available") {
    const when = requested.day && requested.time ? `השעה ${requested.time} ב${spokenDate(requested.day)}` : "השעה שבחרת";
    return reason === "conflict"
      ? `${when} נתפסה ממש עכשיו על ידי לקוח אחר, והתור לא נקבע.`
      : `${when} כבר לא פנויה, והתור לא נקבע.`;
  }
  return ERROR_MESSAGES[reason];
}

/**
 * שליחה חוזרת של אותו טופס (לחיצה כפולה בלי JS, "אחורה" ושליחה שוב, רענון של ה-POST):
 * הקוד שנגזר ממפתח הטופס כבר שייך לתור – ואותו תור (אותה תספורת, אותו יום ושעה, אותו טלפון).
 * מחזיר את הקוד, כדי להפנות לאותו מסך אישור. לא חושף כלום למי שאין לו את המפתח:
 * הקוד מחושב מהמפתח שהשולח עצמו שלח, והמסד רק מאשר שהתור שלו קיים.
 */
async function findDuplicate(
  db: D1Database,
  formKey: string,
  serviceId: number,
  phone: string,
  day: string,
  time: string,
): Promise<{ match: true; code: string; id: number; start: Date } | { match: false; taken: boolean }> {
  const code = await codeFromFormKey(formKey);
  const row = await db
    .prepare("SELECT id, service_id, customer_phone, starts_at, status FROM appointments WHERE manage_code_hash = ?1")
    .bind(await hashManageCode(code))
    .first<{ id: number; service_id: number | null; customer_phone: string; starts_at: string; status: string }>();
  if (!row) return { match: false, taken: false };
  const start = new Date(row.starts_at);
  const same =
    row.status === "booked" &&
    row.service_id === serviceId &&
    row.customer_phone === phone &&
    localDateOf(start) === day &&
    formatLocalTime(start) === time;
  return same ? { match: true, code, id: row.id, start } : { match: false, taken: true };
}

function inputFor(data: BookingData, service: Service, now: Date): AvailabilityInput {
  return { weekly: data.weekly, blocks: data.blocks, appointments: data.appointments, durationMin: service.durationMin, now };
}

export async function submitBooking(ctx: SubmitContext, form: DetailsForm): Promise<SubmitOutcome> {
  const { db, now } = ctx;

  // 1. הגבלת קצב – לפני כל עבודה אחרת. כל שליחה נספרת.
  const rl = await hitRateLimit(db, ctx.rateBucket, BOOKING_RATE_LIMIT, now);

  // 2. התספורת, היום והשעה – מחדש מהמסד
  const data = await loadBookingData(db, now, true);
  const service = form.serviceId === null ? null : (data.services.find((s) => s.id === form.serviceId) ?? null);
  if (!service) return { kind: "redirect", location: bookingUrl({ service: form.serviceId, day: form.day }) };

  const values = { name: form.name, phone: form.phone };
  let input = inputFor(data, service, now);
  let all = availableDays(input);
  const resolved = resolveSlot(input, all, form.day, form.time);

  const base = (patch: Partial<DetailsState>): DetailsState => ({
    service,
    day: resolved.ok ? resolved.day : null,
    slot: resolved.ok ? resolved.slot : null,
    values,
    errors: {},
    alert: null,
    alternatives: [],
    requestedDay: form.day,
    formKey: form.formKey ?? generateFormKey(),
    ...patch,
  });

  if (!rl.allowed) {
    return {
      kind: "form",
      status: 429,
      retryAfterSec: rl.retryAfterSec,
      state: base({
        alert: {
          kind: "rate_limited",
          retryAfterSec: rl.retryAfterSec,
          text: `יותר מדי ניסיונות לקבוע תור מהחיבור הזה. התור לא נקבע. אפשר לנסות שוב ${retryInText(rl.retryAfterSec)}.`,
        },
      }),
    };
  }

  // 3. שם וטלפון
  const errors: DetailsState["errors"] = {};
  const nameR = normalizeName(form.name);
  if (!nameR.ok) errors.name = nameR.error;
  const phoneR = normalizeIsraeliMobile(form.phone);
  if (!phoneR.ok) errors.phone = PHONE_ERRORS[phoneR.error];

  // 4. אותו טופס כבר קבע את התור הזה → אותו מסך אישור (לפני בדיקת השעה, שכבר תפוסה – על ידי התור שלו)
  const canDedupe = form.formKey && phoneR.ok && form.day && form.time;
  let keyTaken = false;
  if (canDedupe) {
    const dup = await findDuplicate(db, form.formKey!, service.id, phoneR.e164, form.day!, form.time!);
    if (dup.match) return { kind: "booked", appointmentId: dup.id, code: dup.code, start: dup.start, phone: phoneR.e164, name: nameR.ok ? nameR.name : form.name, serviceName: service.name, duplicate: true };
    keyTaken = dup.taken;
  }

  const reqMin = form.time ? parseTime(form.time) : null;
  const requestedStart = form.day && reqMin !== null ? zonedToUtc(form.day, reqMin) : null;

  if (!resolved.ok) {
    return {
      kind: "form",
      status: 409,
      state: base({
        errors,
        alert: { kind: "slot", reason: resolved.reason, text: slotAlertText(resolved.reason, form) },
        alternatives: alternativeSlots(all, resolved.reason === "outside_window" ? null : requestedStart),
      }),
    };
  }
  if (!nameR.ok || !phoneR.ok) return { kind: "form", status: 422, state: base({ errors }) };

  // 5. שמירה אטומית. הקוד נגזר ממפתח הטופס; בלי מפתח (או מפתח שכבר שימש לתור אחר) – קוד אקראי.
  let code = form.formKey && !keyTaken ? await codeFromFormKey(form.formKey) : generateManageCode();
  const start = new Date(resolved.slot.start);
  const deviceHash = ctx.deviceToken ? await hashDeviceToken(ctx.deviceToken) : null;
  const insert = async (c: string) =>
    insertAppointment(db, {
      service,
      name: nameR.name,
      phone: phoneR.e164,
      start,
      end: new Date(resolved.slot.end),
      manageCodeHash: await hashManageCode(c),
      deviceHash,
      now,
    });
  let result = await insert(code);
  if (!result.ok && result.reason === "code_taken") {
    // מרוץ: שליחה אחרת עם אותו מפתח טופס נשמרה בין findDuplicate לשמירה שלנו.
    // אם היא בדיוק אותו תור – אותו אישור; אחרת – קוד אקראי חדש, ניסיון אחד נוסף.
    if (canDedupe) {
      const dup = await findDuplicate(db, form.formKey!, service.id, phoneR.e164, form.day!, form.time!);
      if (dup.match) return { kind: "booked", appointmentId: dup.id, code: dup.code, start: dup.start, phone: phoneR.e164, name: nameR.ok ? nameR.name : form.name, serviceName: service.name, duplicate: true };
    }
    code = generateManageCode();
    result = await insert(code);
    if (!result.ok && result.reason === "code_taken") throw new Error("manage code collision after retry");
  }
  if (result.ok) {
    return { kind: "booked", appointmentId: result.id, code, start, phone: phoneR.e164, name: nameR.name, serviceName: service.name };
  }

  // שתי שליחות מקבילות של אותו טופס: השנייה "הפסידה" לראשונה – שהיא אותו תור
  if (canDedupe && !keyTaken) {
    const dup = await findDuplicate(db, form.formKey!, service.id, phoneR.e164, form.day!, form.time!);
    if (dup.match) return { kind: "booked", appointmentId: dup.id, code: dup.code, start: dup.start, phone: phoneR.e164, name: nameR.ok ? nameR.name : form.name, serviceName: service.name, duplicate: true };
  }

  // 6. הפסדנו במרוץ: שעות חלופיות לפי המצב העדכני
  const fresh = await loadBookingData(db, now, true);
  input = inputFor(fresh, service, now);
  all = availableDays(input);
  return {
    kind: "form",
    status: 409,
    state: base({
      day: null,
      slot: null,
      alert: { kind: "slot", reason: "conflict", text: slotAlertText("conflict", form) },
      alternatives: alternativeSlots(all, start),
    }),
  };
}
