/**
 * F5 + F10: קובץ יומן (.ics) לתור – לאייפון ולאאוטלוק.
 * GET /book/calendar.ics?code=<קוד אישי>  – גישה עם הקישור האישי (20 ניסיונות כושלים בדקה ל-IP).
 * GET /book/calendar.ics?id=<מזהה>        – ממכשיר מזוהה (עוגייה), רק לתור שמקושר אליו.
 * תור פעיל שעוד לא נגמר → אירוע רגיל. תור שבוטל ושעתו עוד לא הגיעה → אותו UID, SEQUENCE גבוה יותר,
 * STATUS:CANCELLED ("הורד קובץ ביטול ליומן", F10). אחרת → 404.
 * הכתובת הבסיסית של הקישור האישי נלקחת מהבקשה (staging ואחר כך הדומיין האמיתי), לא קבועה בקוד.
 */
import type { APIRoute } from "astro";
import { getDb } from "../../lib/db";
import { bookingEnv } from "../../lib/booking-runtime";
import { clientIp } from "../../lib/admin/auth";
import { buildIcs, icsFilename, icsUid } from "../../lib/calendar";
import { DEVICE_COOKIE, findByManageCode, ipBucket, isWellFormedDeviceToken, manageUrl, readCookie } from "../../lib/manage-code";
import { deviceOwns, getAppointment, type ManageAppt } from "../../lib/manage";
import { localDateOf } from "../../lib/time";

export const prerender = false;

const BASE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function text(status: number, body: string, extra: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { ...BASE_HEADERS, "Content-Type": "text/plain; charset=utf-8", ...extra } });
}

export const GET: APIRoute = async ({ request, url }) => {
  const now = new Date();
  const code = url.searchParams.get("code");
  const idRaw = url.searchParams.get("id") ?? "";
  let appt: ManageAppt | null = null;
  try {
    const db = getDb();
    if (code !== null) {
      const lookup = await findByManageCode(db, code, await ipBucket("manage-code", clientIp(request), bookingEnv().ipSecret), now);
      if (lookup.kind === "rate_limited") {
        return text(429, "יותר מדי ניסיונות. אפשר לנסות שוב בעוד דקה.", { "Retry-After": String(lookup.retryAfterSec) });
      }
      if (lookup.kind === "found") appt = await getAppointment(db, lookup.appointment.id);
    } else if (/^\d{1,9}$/.test(idRaw)) {
      const token = readCookie(request.headers.get("Cookie"), DEVICE_COOKIE);
      if (isWellFormedDeviceToken(token) && (await deviceOwns(db, token, Number(idRaw), now))) appt = await getAppointment(db, Number(idRaw));
    }
  } catch (err) {
    console.error("book/calendar.ics: lookup failed", (err as Error)?.message ?? "unknown error");
    return text(503, "שגיאה זמנית. אפשר לנסות שוב בעוד רגע.");
  }

  const active = appt?.status === "booked" && appt.end.getTime() > now.getTime();
  const cancelled = appt !== null && appt.status !== "booked" && appt.start.getTime() > now.getTime();
  if (!appt || (!active && !cancelled)) return text(404, "התור לא נמצא.");

  const body = buildIcs({
    uid: await icsUid(appt.manageCodeHash, url.hostname),
    stamp: now,
    sequence: appt.icsSequence,
    serviceName: appt.serviceName,
    start: appt.start,
    end: appt.end,
    // ממכשיר מזוהה אין לנו את הקוד (במסד רק גיבוב) – הקישור הוא "התורים שלי"
    link: code !== null ? manageUrl(url.origin, code) : `${url.origin}/my`,
    cancelled,
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "text/calendar; charset=utf-8",
      // inline: ספארי באייפון מציג "הוסף ליומן" במקום לשמור קובץ ב-Files (QA, F5)
      "Content-Disposition": `inline; filename="${icsFilename(localDateOf(appt.start))}"`,
    },
  });
};
