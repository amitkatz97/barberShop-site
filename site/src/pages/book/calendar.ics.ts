/**
 * F5: קובץ יומן (.ics) לתור – לאייפון ולאאוטלוק. GET /book/calendar.ics?code=<קוד אישי>.
 * אותה גישה כמו מסך האישור: רק עם הקוד, 20 ניסיונות כושלים בדקה ל-IP, תור מבוטל/שעבר → 404.
 * הכתובת הבסיסית של הקישור האישי נלקחת מהבקשה (staging ואחר כך הדומיין האמיתי), לא קבועה בקוד.
 */
import type { APIRoute } from "astro";
import { lookupActiveAppointment } from "../../lib/confirmation";
import { buildIcs, icsFilename } from "../../lib/calendar";
import { hashManageCode, manageUrl, sha256Hex } from "../../lib/manage-code";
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
  let lookup;
  try {
    lookup = await lookupActiveAppointment(request, code, now);
  } catch (err) {
    console.error("book/calendar.ics: lookup failed", (err as Error)?.message ?? "unknown error");
    return text(503, "שגיאה זמנית. אפשר לנסות שוב בעוד רגע.");
  }
  if (lookup.kind === "rate_limited") {
    return text(429, "יותר מדי ניסיונות. אפשר לנסות שוב בעוד דקה.", { "Retry-After": String(lookup.retryAfterSec) });
  }
  if (lookup.kind === "not_found" || !code) return text(404, "התור לא נמצא.");

  const a = lookup.appointment;
  const start = new Date(a.starts_at);
  // UID יציב לתור (גם אחרי שינוי ב-F10), בלי הקוד ובלי פרטים אישיים: גיבוב של גיבוב הקוד
  const uid = `${(await sha256Hex(`ics-uid:${await hashManageCode(code)}`)).slice(0, 32)}@${url.hostname}`;
  const body = buildIcs({
    uid,
    stamp: now,
    sequence: a.ics_sequence ?? 0,
    serviceName: a.service_name,
    start,
    end: new Date(a.ends_at),
    link: manageUrl(url.origin, code),
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "text/calendar; charset=utf-8",
      // inline: ספארי באייפון מציג "הוסף ליומן" במקום לשמור קובץ ב-Files (QA, F5)
      "Content-Disposition": `inline; filename="${icsFilename(localDateOf(start))}"`,
    },
  });
};
