/**
 * F5 – שמירה ביומן: קישור לאירוע מוכן ביומן גוגל, וקובץ יומן (.ics) לאייפון ולאאוטלוק.
 * בלי API, בלי התחברות ובלי קריאות חוצה. מודול טהור (בלי מסד ובלי שעון מערכת).
 *
 * הקישור האישי לניהול התור (/my/<קוד>) נכנס לתיאור האירוע (requirements F5), ולכן גם יוצא לגוגל
 * כשהלקוח לוחץ על "שמור ביומן גוגל" – זה מה שהדרישה מבקשת. שם וטלפון לא נכנסים לאירוע.
 */
import { business, fullAddress } from "../config/business";
import { sha256Hex } from "./manage-code";

export interface CalendarEvent {
  /** "רק שיער" */
  serviceName: string;
  start: Date;
  end: Date;
  /** הקישור האישי המלא, https://…/my/<קוד> */
  link: string;
}

/** "רק שיער – קובי טולדנו עיצוב שיער" */
export function eventTitle(serviceName: string): string {
  return `${serviceName} – ${business.name}`;
}

export function eventDescription(link: string): string {
  return `לשינוי או ביטול התור (עד שעתיים לפני): ${link}`;
}

/** 20261222T081500Z */
export function utcStamp(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/[-:]/g, "");
}

/* ---------------- יומן גוגל ---------------- */

/**
 * קישור "תבנית אירוע" של יומן גוגל (calendar.google.com/calendar/render?action=TEMPLATE).
 * זמנים ב-UTC (עם Z), כך שהאירוע מוצג נכון בכל אזור זמן ובמעבר שעון.
 */
export function googleCalendarUrl(e: CalendarEvent): string {
  const q = [
    ["action", "TEMPLATE"],
    ["text", eventTitle(e.serviceName)],
    ["dates", `${utcStamp(e.start)}/${utcStamp(e.end)}`],
    ["details", eventDescription(e.link)],
    ["location", fullAddress],
  ]
    .map(([k, v]) => `${k}=${encodeURIComponent(v!).replace(/%2F/g, k === "dates" ? "/" : "%2F")}`)
    .join("&");
  return `https://calendar.google.com/calendar/render?${q}`;
}

/* ---------------- קובץ יומן (RFC 5545) ---------------- */

/** TEXT לפי RFC 5545 3.3.11: \ ; , ושורה חדשה. */
export function escapeIcsText(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

const enc = new TextEncoder();

/**
 * קיפול שורה (RFC 5545 3.1): לכל היותר 75 אוקטטים בשורה, בלי CRLF. שורת המשך מתחילה ברווח
 * (שנספר ב-75). חיתוך רק בין תווים – אף פעם לא באמצע תו UTF-8 (עברית היא 2 בייט לאות, אמוג'י 4).
 */
export function foldIcsLine(line: string): string {
  const out: string[] = [];
  let cur = "";
  let curBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (curBytes + b > limit) {
      out.push(cur);
      cur = " ";
      curBytes = 1;
      limit = 75;
    }
    cur += ch;
    curBytes += b;
  }
  out.push(cur);
  return out.join("\r\n");
}

export interface IcsInput extends CalendarEvent {
  /** מזהה יציב לתור, בלי קוד ובלי פרטים אישיים */
  uid: string;
  /** מתי הקובץ נוצר */
  stamp: Date;
  /** appointments.ics_sequence */
  sequence: number;
  /** F10: התור בוטל – אותו UID, SEQUENCE גבוה יותר, STATUS:CANCELLED */
  cancelled?: boolean;
}

export function buildIcs(e: IcsInput): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Kobi Toledano Hair Design//Booking//HE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${e.uid}`,
    `DTSTAMP:${utcStamp(e.stamp)}`,
    `DTSTART:${utcStamp(e.start)}`,
    `DTEND:${utcStamp(e.end)}`,
    `SEQUENCE:${Math.max(0, Math.trunc(e.sequence))}`,
    `SUMMARY:${escapeIcsText((e.cancelled ? "בוטל: " : "") + eventTitle(e.serviceName))}`,
    `LOCATION:${escapeIcsText(fullAddress)}`,
    `GEO:${business.geo.lat.toFixed(6)};${business.geo.lng.toFixed(6)}`,
    `DESCRIPTION:${escapeIcsText(eventDescription(e.link))}`,
    `URL:${e.link}`,
    e.cancelled ? "STATUS:CANCELLED" : "STATUS:CONFIRMED",
    e.cancelled ? "TRANSP:TRANSPARENT" : "TRANSP:OPAQUE",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

/** שם קובץ ב-ASCII בלבד (תואם לכל דפדפן): kobi-toledano-2026-12-22.ics */
export function icsFilename(localDate: string): string {
  return `kobi-toledano-${localDate.replace(/[^0-9-]/g, "")}.ics`;
}

/**
 * UID יציב לתור – אותו UID לאורך כל חיי התור (גם אחרי שינוי וביטול ב-F10), בלי הקוד ובלי פרטים אישיים:
 * גיבוב של גיבוב הקוד (appointments.manage_code_hash) + שם המארח.
 */
export async function icsUid(manageCodeHash: string, host: string): Promise<string> {
  return `${(await sha256Hex(`ics-uid:${manageCodeHash}`)).slice(0, 32)}@${host}`;
}
