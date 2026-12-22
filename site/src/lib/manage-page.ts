/**
 * F10a – הזרימה של עמוד ניהול התור, משותפת לשתי דרכי הגישה:
 *   /my/<קוד>   – הקישור האישי (הגבלה: 20 קודים שגויים בדקה ל-IP, כמו /book/done).
 *   /my/t/<id>  – מכשיר מזוהה (העוגייה מקושרת לתור).
 * GET  ?action=cancel           → שאלת אישור. ?action=change[&day=…] → בחירת יום ושעה.
 *      ?done=cancelled|changed  → מסך התוצאה (PRG).
 * POST intent=cancel | intent=change (day, time) → 303 ל-?done=…, או אותו מסך עם הודעה.
 * CSRF: Origin חייב להיות האתר עצמו. כל התשובות private, no-store, noindex, Referrer-Policy: same-origin
 * (הקוד בכתובת לא יוצא לאתרים אחרים; לאתר עצמו כן – אחרת הדפדפן שולח "Origin: null" בטפסים).
 */
import { business } from "../config/business";
import { bookingEnv, type BookingEnv } from "./booking-runtime";
import { clientIp, isSameOrigin } from "./admin/auth";
import { afterCustomerCancel, afterCustomerChange } from "./booking-notify";
import { BOOKING_RATE_LIMIT } from "./booking-submit";
import { dayFullMessage, ERROR_MESSAGES, type DayOption } from "./booking";
import { googleCalendarUrl } from "./calendar";
import {
  DEVICE_COOKIE,
  deviceCookie,
  findByManageCode,
  generateDeviceToken,
  ipBucket,
  isWellFormedDeviceToken,
  manageUrl,
  readCookie,
} from "./manage-code";
import {
  cancelByCustomer,
  changeOptions,
  changeTime,
  deviceOwns,
  getAppointment,
  linkDevice,
  manageState,
  type ManageAppt,
  type ManageState,
} from "./manage";
import { hitRateLimit } from "./rate-limit";
import { retryInText } from "./admin/auth";
import { formatMinutes, isLocalDate, parseTime } from "./time";

export type Access = { kind: "code"; code: string | undefined } | { kind: "device"; id: string | undefined };

export interface ManagePageCtx {
  db: D1Database;
  request: Request;
  url: URL;
  now: Date;
  access: Access;
  env?: BookingEnv;
  /** ctx.waitUntil (Workers); בלי – רץ ברקע בלי לחכות */
  waitUntil?: (p: Promise<unknown>) => void;
}

export interface ChangeView {
  days: DayOption[];
  selected: DayOption | null;
  error: string | null;
  /** F3: היום שביקשו סגור / מלא → "אין שעות פנויות ב… היום הפנוי הקרוב: …" */
  notice: string | null;
}

export interface ManageView {
  appt: ManageAppt;
  state: ManageState;
  basePath: string;
  action: "view" | "cancel" | "change";
  /** same: שליחה חוזרת של שינוי שכבר נשמר (בלי JS) – התור כבר בשעה הזו */
  done: "cancelled" | "changed" | "same" | null;
  /** הודעת שגיאה (למשל: חסום, השעה נתפסה) */
  error: string | null;
  change: ChangeView | null;
  googleUrl: string | null;
  icsUrl: string | null;
}

export type ManagePageResult =
  | { kind: "redirect"; location: string; headers: Headers }
  | { kind: "page"; status: number; headers: Headers; view: ManageView | null; problem: "not_found" | "rate_limited" | "failed" | null; retryAfterSec?: number };

export const LOCKED_TEXT = "אפשר לשנות או לבטל עד שעתיים לפני התור. לשינוי עכשיו, התקשר למספרה.";

/** "התקשר למספרה" – הטלפון אם הוגדר, אחרת הכתובת (עד שיגיע מספר). */
export const shopContact = business.phone
  ? { kind: "phone" as const, text: business.phone, href: `tel:${business.phone.replace(/[^\d+]/g, "")}` }
  : { kind: "address" as const, text: `${business.address.street}, ${business.address.city}`, href: null };

function baseHeaders(): Headers {
  return new Headers({
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex",
    "Referrer-Policy": "same-origin", // לא no-referrer: איתו הדפדפן שולח "Origin: null" בטופס, ובדיקת ה-CSRF חוסמת אותו
  });
}

const FAIL_TEXT: Record<string, string> = {
  conflict: "השעה כבר נתפסה, בחר שעה אחרת. התור הקודם שלך נשאר בתוקף.",
  unchanged: "זו השעה הנוכחית של התור. בחר שעה אחרת.",
  locked: LOCKED_TEXT,
  past: "התור כבר התחיל או עבר, ואי אפשר לשנות אותו.",
  not_active: "התור הזה כבר לא פעיל, ולא שונה.",
  rate_limited: "",
  ...ERROR_MESSAGES,
  // F10: "אם מישהו אחר תפס את השעה רגע לפני, מוצגת הודעה 'השעה כבר נתפסה, בחר שעה אחרת'" –
  // בין אם נתפס בבדיקה המוקדמת (not_available) ובין אם בתוך ה-UPDATE (conflict)
  not_available: "השעה כבר נתפסה, בחר שעה אחרת. התור הקודם שלך נשאר בתוקף.",
};
const PICK_TIME_TEXT = "בחר שעה חדשה מהרשימה.";

function parseDayTime(get: (k: string) => string | null): { day: string | null; time: string | null } {
  const d = (get("day") ?? "").trim();
  const t = (get("time") ?? "").trim();
  const mins = /^\d{2}:\d{2}$/.test(t) ? parseTime(t) : null;
  return { day: isLocalDate(d) ? d : null, time: mins === null ? null : formatMinutes(mins) };
}

/** מוצא את התור לפי דרך הגישה. null = לא נמצא (בלי לפרט למה). */
async function resolveAccess(
  ctx: ManagePageCtx,
): Promise<{ appt: ManageAppt; basePath: string; code: string | null } | { problem: "not_found" } | { problem: "rate_limited"; retryAfterSec: number }> {
  const { db, now, access } = ctx;
  if (access.kind === "code") {
    const env = ctx.env ?? bookingEnv();
    const lookup = await findByManageCode(db, access.code, await ipBucket("manage-code", clientIp(ctx.request), env.ipSecret), now);
    if (lookup.kind === "rate_limited") return { problem: "rate_limited", retryAfterSec: lookup.retryAfterSec };
    if (lookup.kind === "not_found") return { problem: "not_found" };
    const appt = await getAppointment(db, lookup.appointment.id);
    return appt ? { appt, basePath: `/my/${access.code}`, code: access.code! } : { problem: "not_found" };
  }
  const id = /^\d{1,9}$/.test(access.id ?? "") ? Number(access.id) : 0;
  const token = readCookie(ctx.request.headers.get("Cookie"), DEVICE_COOKIE);
  if (!id || !isWellFormedDeviceToken(token) || !(await deviceOwns(db, token, id, now))) return { problem: "not_found" };
  const appt = await getAppointment(db, id);
  return appt ? { appt, basePath: `/my/t/${id}`, code: null } : { problem: "not_found" };
}

function background(ctx: ManagePageCtx, p: Promise<unknown>): void {
  const safe = p.catch(() => {});
  if (ctx.waitUntil) ctx.waitUntil(safe);
  else void safe;
}

export async function runManagePage(ctx: ManagePageCtx): Promise<ManagePageResult> {
  const headers = baseHeaders();
  const { request, url, now, db } = ctx;
  const isPost = request.method === "POST";
  if (isPost && !isSameOrigin(request, url)) {
    return { kind: "page", status: 403, headers, view: null, problem: "not_found" };
  }

  const found = await resolveAccess(ctx);
  if ("problem" in found) {
    if (found.problem === "rate_limited") {
      headers.set("Retry-After", String(found.retryAfterSec));
      return { kind: "page", status: 429, headers, view: null, problem: "rate_limited", retryAfterSec: found.retryAfterSec };
    }
    return { kind: "page", status: 404, headers, view: null, problem: "not_found" };
  }
  let { appt } = found;
  const { basePath, code } = found;
  const env = ctx.env ?? bookingEnv();

  // F10: "פתיחת קישור אישי מקשרת את המכשיר לתור" (רק לתור שעוד לא עבר). העוגייה מתחדשת בכל שימוש.
  if (code && appt.start.getTime() > now.getTime()) {
    const existing = readCookie(request.headers.get("Cookie"), DEVICE_COOKIE);
    const token = isWellFormedDeviceToken(existing) ? existing : generateDeviceToken();
    try {
      await linkDevice(db, token, appt.id, now);
      headers.append("Set-Cookie", deviceCookie(token));
    } catch (err) {
      console.warn("my: device link failed", (err as Error)?.name ?? "");
    }
  } else if (!code) {
    const token = readCookie(request.headers.get("Cookie"), DEVICE_COOKIE);
    if (isWellFormedDeviceToken(token)) headers.append("Set-Cookie", deviceCookie(token));
  }

  const link = code ? manageUrl(url.origin, code) : `${url.origin}/my`;
  let error: string | null = null;
  let status = 200;
  let action: ManageView["action"] = "view";
  let change: ChangeView | null = null;
  const q = url.searchParams;

  if (isPost) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      form = new FormData();
    }
    const intent = form.get("intent");
    const get = (k: string) => {
      const v = form.get(k);
      return typeof v === "string" ? v.slice(0, 20) : null;
    };

    if (intent === "cancel") {
      const r = await cancelByCustomer(db, appt.id, now);
      if (r.ok) {
        if (!r.already) background(ctx, afterCustomerCancel(env, r.appointment));
        return { kind: "redirect", location: `${basePath}?done=cancelled`, headers };
      }
      appt = (await getAppointment(db, appt.id)) ?? appt;
      status = 409;
      error = r.reason === "cancelled_by_shop" ? null : FAIL_TEXT[r.reason === "not_found" ? "not_active" : r.reason]!;
    } else if (intent === "change") {
      // שינוי שולח SMS – אותה הגבלה כמו לקביעת תור (10 ב-15 דקות ל-IP)
      const rl = await hitRateLimit(db, await ipBucket("booking", clientIp(request), env.ipSecret), BOOKING_RATE_LIMIT, now);
      const { day, time } = parseDayTime(get);
      action = "change";
      if (!rl.allowed) {
        status = 429;
        headers.set("Retry-After", String(rl.retryAfterSec));
        error = `יותר מדי ניסיונות מהחיבור הזה. התור לא שונה. אפשר לנסות שוב ${retryInText(rl.retryAfterSec)}.`;
      } else if (!day || !time) {
        status = 422;
        error = PICK_TIME_TEXT;
      } else {
        const opts = await changeOptions(db, appt, now);
        const r = await changeTime(db, appt, opts, day, time, now);
        if (r.ok) {
          background(ctx, afterCustomerChange(env, r.appointment, r.previousStart, link));
          return { kind: "redirect", location: `${basePath}?done=changed`, headers };
        }
        // שליחה כפולה (בלי JS) אחרי שינוי שהצליח, או בחירה של השעה הנוכחית: אין מה לשנות – לא שגיאה
        if (r.reason === "unchanged") return { kind: "redirect", location: `${basePath}?done=same`, headers };
        status = r.reason === "locked" || r.reason === "past" || r.reason === "not_active" || r.reason === "conflict" ? 409 : 422;
        error = FAIL_TEXT[r.reason] ?? FAIL_TEXT.not_active!;
        appt = (await getAppointment(db, appt.id)) ?? appt;
      }
      if (manageState(appt, now) === "open") change = await buildChange(db, appt, now, day);
      else action = "view";
    } else {
      status = 400;
      error = "הבקשה לא תקינה. רענן את הדף ונסה שוב.";
    }
  } else {
    const a = q.get("action");
    if (a === "cancel" || a === "change") action = a;
  }

  const state = manageState(appt, now);
  // פעולה שכבר לא אפשרית (חסום / עבר / בוטל) → התצוגה הרגילה, עם ההודעה המתאימה
  if (action !== "view" && state !== "open") {
    action = "view";
    if (state === "locked" && !error) error = LOCKED_TEXT;
  }
  if (action === "change" && !change) change = await buildChange(db, appt, now, (q.get("day") ?? "").trim().slice(0, 20) || null);

  const doneParam = q.get("done");
  const done = !isPost && (doneParam === "cancelled" || doneParam === "changed" || doneParam === "same") ? doneParam : null;
  const icsBase = code ? `/book/calendar.ics?code=${encodeURIComponent(code)}` : `/book/calendar.ics?id=${appt.id}`;
  const showCalendar = appt.status === "booked" ? appt.end.getTime() > now.getTime() : appt.start.getTime() > now.getTime();
  return {
    kind: "page",
    status,
    headers,
    problem: null,
    view: {
      appt,
      state,
      basePath,
      action,
      done,
      error,
      change,
      googleUrl:
        appt.status === "booked" && showCalendar
          ? googleCalendarUrl({ serviceName: appt.serviceName, start: appt.start, end: appt.end, link })
          : null,
      icsUrl: showCalendar ? icsBase : null,
    },
  };
}

/**
 * מסך בחירת היום והשעה. יום שביקשו (?day=) ואין בו שעות – כמו ב-F3 (שלב 2 של ההזמנה):
 * היום הפנוי הקרוב ממנו והלאה (אם אין – הקרוב לפניו), עם הודעה. יום לא תקין / מחוץ לחלון – הקרוב מהיום.
 */
async function buildChange(db: D1Database, appt: ManageAppt, now: Date, day: string | null): Promise<ChangeView> {
  const opts = await changeOptions(db, appt, now);
  const open = opts.days.filter((d) => d.status === "open");
  let selected: DayOption | null = open[0] ?? null;
  let notice: string | null = null;
  if (day && open.length > 0) {
    const exact = open.find((d) => d.date === day);
    if (exact) selected = exact;
    else {
      const all = opts.days;
      const valid = isLocalDate(day);
      const inWindow = valid && all.length > 0 && day >= all[0]!.date && day <= all[all.length - 1]!.date;
      selected = !inWindow
        ? open[0]!
        : open.find((d) => d.date >= day) || [...open].reverse().find((d) => d.date < day) || open[0]!;
      notice = valid ? dayFullMessage({ kind: "day_full", requested: day, shown: selected.date }, now) : null;
    }
  }
  return { days: opts.days, selected, error: null, notice };
}
