/**
 * F4 + F10: הקישור האישי (/my/<קוד>) ועוגיית זיהוי המכשיר.
 *
 * - הקוד האישי: 128 ביט אקראיים ממחולל קריפטוגרפי, base64url (22 תווים). במסד נשמר רק SHA-256 שלו
 *   (appointments.manage_code_hash). גיבוב בלי סוד מספיק כאן: הקוד עצמו אקראי לגמרי (128 ביט), כך שאין מה
 *   "לנחש" מתוך הגיבוב, ואין סוד שהחלפה שלו תשבור את כל הקישורים שכבר נשלחו ב-SMS.
 * - עוגיית המכשיר: מזהה אקראי של 256 ביט, בלי שום פרט אישי. במסד רק SHA-256 שלו (devices.token_hash).
 * - ניסיונות עם קוד שגוי מוגבלים: 20 בדקה מאותה כתובת IP (requirements, דרישות לא פונקציונליות).
 */
import { bytesToBase64Url, hmacSha256Hex } from "./admin/crypto";
import { hitRateLimit, type RateLimitRule } from "./rate-limit";

const enc = new TextEncoder();

/** 16 בייט = 128 ביט (המינימום בדרישות). */
export const MANAGE_CODE_BYTES = 16;
/** 16 בייט ב-base64url בלי ריפוד = 22 תווים. */
export const MANAGE_CODE_LENGTH = 22;
export const DEVICE_TOKEN_BYTES = 32;
export const DEVICE_TOKEN_LENGTH = 43;

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function generateManageCode(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(MANAGE_CODE_BYTES)));
}

/* ---------------- מפתח טופס (שליחה כפולה) ---------------- */

/**
 * מפתח חד-פעמי לטופס שלב 3 (שדה נסתר "fk"): 128 ביט אקראיים, נוצר בשרת בכל הצגה של הטופס.
 * הקוד האישי של התור נגזר ממנו (codeFromFormKey), כך ששליחה חוזרת של אותו טופס מגיעה לאותו תור
 * בלי לשמור שום דבר נוסף במסד. מי שמחזיק את המפתח יכול לחשב את הקוד – ולכן הוא סודי באותה מידה:
 * הוא מופיע רק ב-HTML של הטופס בדפדפן שקיבל אותו (no-store), ונשלח רק בגוף ה-POST.
 */
export function generateFormKey(): string {
  return generateManageCode();
}

/** הקוד האישי שנגזר ממפתח הטופס: 16 הבייטים הראשונים של SHA-256, base64url (22 תווים). */
export async function codeFromFormKey(formKey: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(`manage-code:v1:${formKey}`));
  return bytesToBase64Url(new Uint8Array(d).slice(0, MANAGE_CODE_BYTES));
}

/** צורה תקינה של קוד (לפני כל גישה למסד). */
export function isWellFormedManageCode(code: string | null | undefined): code is string {
  return typeof code === "string" && code.length === MANAGE_CODE_LENGTH && /^[A-Za-z0-9_-]+$/.test(code);
}

export function hashManageCode(code: string): Promise<string> {
  return sha256Hex(`manage:${code}`);
}

/** הקישור המלא, למשל https://example.com/my/AbC... */
export function manageUrl(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}/my/${code}`;
}

/* ---------------- עוגיית המכשיר (F10: "זיהוי המכשיר") ---------------- */

/** הקידומת __Host- מחייבת Secure, Path=/ ובלי Domain (הדפדפן אוכף). */
export const DEVICE_COOKIE = "__Host-kt_device";
/** 30 יום מהשימוש האחרון; מתחדשת בכל שימוש (requirements F10). */
export const DEVICE_TTL_SEC = 30 * 24 * 60 * 60;

export function generateDeviceToken(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(DEVICE_TOKEN_BYTES)));
}

export function isWellFormedDeviceToken(t: string | null | undefined): t is string {
  return typeof t === "string" && t.length === DEVICE_TOKEN_LENGTH && /^[A-Za-z0-9_-]+$/.test(t);
}

export function hashDeviceToken(token: string): Promise<string> {
  return sha256Hex(`device:${token}`);
}

export function deviceCookie(token: string, maxAgeSec = DEVICE_TTL_SEC): string {
  return `${DEVICE_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

export function readCookie(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim() || undefined;
  }
  return undefined;
}

/* ---------------- כתובת IP כמפתח להגבלת קצב ---------------- */

/**
 * מפתח הגבלה לפי IP. ה-IP לא נשמר כמו שהוא: HMAC עם סוד מהסביבה (ADMIN_SESSION_SECRET, שכבר מוגדר
 * בכל סביבה; קידומת שונה לכל שימוש). בלי סוד – SHA-256 (פיתוח מקומי). הרישומים נמחקים אחרי 24 שעות.
 */
export async function ipBucket(prefix: string, ip: string, secret: string | undefined): Promise<string> {
  const h = secret ? await hmacSha256Hex(secret, `${prefix}:ip:${ip}`) : await sha256Hex(`${prefix}:ip:${ip}`);
  return `${prefix}:ip:${h.slice(0, 32)}`;
}

/* ---------------- חיפוש תור לפי קוד, עם הגבלה על ניסיונות כושלים ---------------- */

/** אחרי 20 ניסיונות כושלים מאותה כתובת IP בדקה, הבקשות הבאות נחסמות עד סוף הדקה. */
export const MANAGE_CODE_RATE_LIMIT: RateLimitRule = { windowSec: 60, limit: 20 };

function iso(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export interface ManagedAppointment {
  id: number;
  service_name: string;
  duration_min: number;
  starts_at: string;
  ends_at: string;
  status: string;
  /** עולה בכל שינוי של התור (F10); SEQUENCE בקובץ היומן (F5) */
  ics_sequence: number;
}

export type CodeLookup =
  | { kind: "found"; appointment: ManagedAppointment }
  | { kind: "not_found" }
  | { kind: "rate_limited"; retryAfterSec: number };

/**
 * מחפש תור לפי קוד אישי. קוד שגוי (או בצורה לא תקינה) נספר כניסיון כושל.
 * כשה-IP כבר עבר את המגבלה – לא בודקים בכלל (גם קוד נכון נחסם עד סוף החלון).
 */
export async function findByManageCode(
  db: D1Database,
  code: string | null | undefined,
  bucket: string,
  now: Date = new Date(),
): Promise<CodeLookup> {
  const rule = MANAGE_CODE_RATE_LIMIT;
  const windowStart = new Date(Math.floor(now.getTime() / (rule.windowSec * 1000)) * rule.windowSec * 1000);
  const retryAfterSec = Math.max(1, Math.ceil((windowStart.getTime() + rule.windowSec * 1000 - now.getTime()) / 1000));
  const current = await db
    .prepare("SELECT count FROM rate_limits WHERE bucket = ?1 AND window_start = ?2")
    .bind(bucket, iso(windowStart))
    .first<{ count: number }>();
  if ((current?.count ?? 0) >= rule.limit) return { kind: "rate_limited", retryAfterSec };

  const row = isWellFormedManageCode(code)
    ? await db
        .prepare(
          "SELECT id, service_name, duration_min, starts_at, ends_at, status, ics_sequence FROM appointments WHERE manage_code_hash = ?1",
        )
        .bind(await hashManageCode(code))
        .first<ManagedAppointment>()
    : null;
  if (row) return { kind: "found", appointment: row };

  await hitRateLimit(db, bucket, rule, now);
  return { kind: "not_found" };
}
