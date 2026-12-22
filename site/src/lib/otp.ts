/**
 * F10b – "התור שלי" ממכשיר אחר: מספר טלפון → קוד אימות ב-SMS → התורים העתידיים של המספר.
 *
 * עקרונות (requirements F10 + טבלת הדרישות הלא-פונקציונליות):
 * - לא לחשוף אם למספר יש תור: אותו מסך, אותן הודעות ואותן הגבלות. גם למספר בלי תור נוצר קוד (שלא נשלח),
 *   כך שהמונים לפי מספר זהים, ובשני המקרים רצות אותן שאילתות. ה-SMS עצמו נשלח ברקע (waitUntil),
 *   ולכן זמן התגובה לא תלוי בקיום התור.
 * - הקוד: 6 ספרות ממחולל קריפטוגרפי, 10 דקות, שימוש אחד, 5 ניסיונות. נשמר רק HMAC שלו (עם הסוד ועם המספר),
 *   וגם המספר נשמר בטבלת הקודים רק כ-HMAC. השוואה בזמן קבוע.
 * - הניסיון "נשמר" לפני ההשוואה (UPDATE אטומי של attempts), כך שגם בקשות מקבילות לא עוברות 5 ניסיונות.
 * - קודים ורישומי הגבלה נמחקים אחרי 24 שעות (בכל כתיבה).
 */
import { constantTimeEqual, hmacSha256Hex } from "./admin/crypto";
import { ipBucket } from "./manage-code";
import { hitRateLimit, purgeOldRateLimits, windowStart, type RateLimitRule } from "./rate-limit";
import { normalizeIsraeliMobile, PHONE_ERRORS } from "./phone";
import { business } from "../config/business";
import { toIsoUtc } from "./time";
import type { EmailProvider, SmsProvider } from "./notify";

export const OTP_LENGTH = 6;
export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
/** לאותו מספר: 60 שניות בין שליחות, 3 בשעה, 5 ביממה */
export const PHONE_COOLDOWN_SEC = 60;
export const PHONE_PER_HOUR = 3;
export const PHONE_PER_DAY = 5;
/** מאותה כתובת IP: 10 בקשות בשעה, 30 ביממה */
export const OTP_IP_HOUR: RateLimitRule = { windowSec: 3600, limit: 10 };
export const OTP_IP_DAY: RateLimitRule = { windowSec: 86400, limit: 30 };
/** 20 קודים שגויים מאותה כתובת בשעה → חסימה מהזנת קודים עד סוף השעה */
export const OTP_VERIFY_IP: RateLimitRule = { windowSec: 3600, limit: 20 };
/** תקרת SMS יומית לכל האתר (עד שתיקבע לפי העלות) */
export const SMS_DAILY_CAP: RateLimitRule = { windowSec: 86400, limit: 200 };
/** 3 כישלונות שליחה בתוך 15 דקות → מייל לתפעול */
export const SMS_FAIL_ALERT: RateLimitRule = { windowSec: 900, limit: 3 };

export const SMS_CAP_BUCKET = "sms:global";

/* ---------------- טקסטים (requirements F10) ---------------- */

export const OTP_TEXT = {
  sent: "אם יש תור עתידי למספר הזה, שלחנו אליו SMS עם קוד",
  notArrived: "לא הגיע SMS תוך דקה? בדוק את המספר ולחץ 'שלח שוב', או השתמש בקישור האישי מהיומן.",
  expired: "הקוד לא בתוקף. בקש קוד חדש",
  cap: "אי אפשר לשלוח קוד כרגע. השתמש בקישור האישי מהיומן, או התקשר למספרה",
  badFormat: "הקוד הוא 6 ספרות. בדוק את ה-SMS ונסה שוב.",
  noAppointments: "אין לך תורים עתידיים",
} as const;

export function wrongCodeText(remaining: number): string {
  return remaining === 1 ? "הקוד שגוי. נשאר ניסיון אחד" : `הקוד שגוי. נשארו ${remaining} ניסיונות`;
}

/** "ביקשת יותר מדי קודים. נסה שוב בעוד <X> דקות, או השתמש בקישור האישי מהיומן" */
export function tooManyText(retryAfterSec: number): string {
  const m = Math.max(1, Math.ceil(retryAfterSec / 60));
  const when = m === 1 ? "בעוד דקה" : m === 2 ? "בעוד שתי דקות" : `בעוד ${m} דקות`;
  return `ביקשת יותר מדי קודים. נסה שוב ${when}, או השתמש בקישור האישי מהיומן`;
}

export function verifyBlockedText(retryAfterSec: number): string {
  const m = Math.max(1, Math.ceil(retryAfterSec / 60));
  const when = m === 1 ? "בעוד דקה" : m === 2 ? "בעוד שתי דקות" : `בעוד ${m} דקות`;
  return `יותר מדי קודים שגויים מהחיבור הזה. אפשר לנסות שוב ${when}, או להשתמש בקישור האישי מהיומן.`;
}

/**
 * תוכן ה-SMS. בלי פרטי התור, בלי קישור ובלי שיווק.
 * השורה האחרונה היא הפורמט של WebOTP (‏"@<host> #<code>"), שמאפשר לדפדפן להציע את הקוד אוטומטית.
 */
export function otpSmsText(code: string, host: string): string {
  return `קוד האימות שלך ל${business.name}: ${code}. תקף ל-10 דקות. אם לא ביקשת, התעלם.\n\n@${host} #${code}`;
}

/* ---------------- קריפטו ---------------- */

/** 6 ספרות אחידות (דחייה של הטווח העודף, בלי הטיה של מודולו). */
export function generateOtp(): string {
  const max = 1_000_000;
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0]! < limit) return String(buf[0]! % max).padStart(OTP_LENGTH, "0");
  }
}

/** המספר בטבלת הקודים ובשמות הדליים – רק HMAC שלו (קידומת נפרדת משימושים אחרים של הסוד). */
export async function phoneKey(secret: string, e164: string): Promise<string> {
  return (await hmacSha256Hex(secret, `otp-phone:${e164}`)).slice(0, 40);
}

export async function otpHash(secret: string, pKey: string, code: string): Promise<string> {
  return hmacSha256Hex(secret, `otp-code:${pKey}:${code}`);
}

const te = new TextEncoder();
function sameHex(a: string, b: string): boolean {
  return constantTimeEqual(te.encode(a), te.encode(b));
}

/** "123 456", "123-456", ספרות ערביות-הודיות → "123456"; אחרת null */
export function normalizeOtpInput(raw: string | null | undefined): string | null {
  const s = String(raw ?? "")
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/[\s-]/g, "");
  return /^\d{6}$/.test(s) ? s : null;
}

/* ---------------- בקשת קוד ---------------- */

export interface OtpDeps {
  db: D1Database;
  /** HMAC של קודים ומספרים: HASH_SECRET, ובהיעדרו ADMIN_SESSION_SECRET */
  secret: string;
  /** גיבוב IP בהגבלות – אותו סוד כמו בשאר האתר (ADMIN_SESSION_SECRET). ברירת מחדל: secret */
  ipSecret?: string;
  now: Date;
  ip: string;
}

export type RequestCodeResult =
  | { kind: "invalid_phone"; error: string }
  | { kind: "sent"; phone: string; waitSec: number; job: SendJob | null }
  | { kind: "limited"; phone: string; retryAfterSec: number }
  | { kind: "cap"; phone: string };

/** מה לשלוח ברקע. null כשאין למספר תור עתידי (אין SMS – אבל התשובה זהה). */
export interface SendJob {
  to: string;
  code: string;
}

/**
 * בקשת קוד. אותו מסלול בדיוק למספר עם תור ובלי תור: הגבלות IP, קריאת התקרה היומית, הכנסה מותנית של קוד
 * (שבודקת את ההגבלות לפי מספר בתוך אותה פקודה – אטומית), ביטול הקוד הקודם, ובדיקת קיום תור.
 * ההבדל היחיד: job (מה לשלוח ברקע).
 */
export async function requestCode(deps: OtpDeps, phoneRaw: string): Promise<RequestCodeResult> {
  const { db, secret, now, ip } = deps;
  const p = normalizeIsraeliMobile(phoneRaw);
  // מספר שאינו נייד ישראלי נדחה בלי לבדוק אם יש לו תור
  if (!p.ok) return { kind: "invalid_phone", error: PHONE_ERRORS[p.error] };
  const phone = p.e164;

  const [ipHour, ipDay] = await Promise.all([
    hitRateLimit(db, await ipBucket("otp-send-h", ip, deps.ipSecret ?? secret), OTP_IP_HOUR, now),
    hitRateLimit(db, await ipBucket("otp-send-d", ip, deps.ipSecret ?? secret), OTP_IP_DAY, now),
  ]);
  const capRow = await db
    .prepare("SELECT count FROM rate_limits WHERE bucket = ?1 AND window_start = ?2")
    .bind(SMS_CAP_BUCKET, toIsoUtc(windowStart(now, SMS_DAILY_CAP.windowSec)))
    .first<{ count: number }>();
  const capReached = (capRow?.count ?? 0) >= SMS_DAILY_CAP.limit;
  const ipOk = ipHour.allowed && ipDay.allowed;

  const pKey = await phoneKey(secret, phone);
  const code = generateOtp();
  const hash = await otpHash(secret, pKey, code);
  const nowIso = toIsoUtc(now);
  const ago = (sec: number) => toIsoUtc(new Date(now.getTime() - sec * 1000));

  const [inserted, appt] = await Promise.all([
    db
      .prepare(
        `INSERT INTO verification_codes (phone, code_hash, attempts, expires_at, created_at)
         SELECT ?1, ?2, 0, ?3, ?4
         WHERE ?5 = 1
           AND NOT EXISTS (SELECT 1 FROM verification_codes WHERE phone = ?1 AND created_at > ?6)
           AND (SELECT COUNT(*) FROM verification_codes WHERE phone = ?1 AND created_at > ?7) < ?9
           AND (SELECT COUNT(*) FROM verification_codes WHERE phone = ?1 AND created_at > ?8) < ?10
         RETURNING id`,
      )
      .bind(
        pKey,
        hash,
        toIsoUtc(new Date(now.getTime() + OTP_TTL_MS)),
        nowIso,
        ipOk && !capReached ? 1 : 0,
        ago(PHONE_COOLDOWN_SEC),
        ago(3600),
        ago(86400),
        PHONE_PER_HOUR,
        PHONE_PER_DAY,
      )
      .first<{ id: number }>(),
    // רץ תמיד, גם כשהבקשה נחסמה – אותה עבודה בשני המקרים
    db
      .prepare("SELECT 1 AS ok FROM appointments WHERE customer_phone = ?1 AND status = 'booked' AND starts_at > ?2 LIMIT 1")
      .bind(phone, nowIso)
      .first<{ ok: number }>(),
  ]);
  // בקשת קוד חדש מבטלת את הקודם לאותו מספר (רץ גם כשלא נוצר קוד: id = -1 → אין שינוי)
  await db
    .prepare(
      "UPDATE verification_codes SET revoked_at = ?3 WHERE phone = ?1 AND id < ?2 AND used_at IS NULL AND revoked_at IS NULL AND ?2 > 0",
    )
    .bind(pKey, inserted?.id ?? -1, nowIso)
    .run();

  if (!ipOk) return { kind: "limited", phone, retryAfterSec: Math.max(ipHour.allowed ? 0 : ipHour.retryAfterSec, ipDay.allowed ? 0 : ipDay.retryAfterSec) };
  if (capReached) return { kind: "cap", phone };
  if (!inserted) return { kind: "limited", phone, retryAfterSec: await phoneRetryAfter(db, pKey, now) };
  return { kind: "sent", phone, waitSec: PHONE_COOLDOWN_SEC, job: appt ? { to: phone, code } : null };
}

/** מתי אפשר לבקש שוב לאותו מספר: המגבלה הרחוקה מבין ה-60 שניות, 3 בשעה ו-5 ביממה. */
async function phoneRetryAfter(db: D1Database, pKey: string, now: Date): Promise<number> {
  const rows = await db
    .prepare("SELECT created_at FROM verification_codes WHERE phone = ?1 AND created_at > ?2 ORDER BY created_at DESC")
    .bind(pKey, toIsoUtc(new Date(now.getTime() - 86400_000)))
    .all<{ created_at: string }>();
  const t = (rows.results ?? []).map((r) => Date.parse(r.created_at));
  const n = now.getTime();
  const waits = [0];
  if (t[0] !== undefined) waits.push(t[0] + PHONE_COOLDOWN_SEC * 1000 - n);
  const inHour = t.filter((x) => x > n - 3600_000);
  if (inHour.length >= PHONE_PER_HOUR) waits.push(inHour[PHONE_PER_HOUR - 1]! + 3600_000 - n);
  if (t.length >= PHONE_PER_DAY) waits.push(t[PHONE_PER_DAY - 1]! + 86400_000 - n);
  return Math.max(1, Math.ceil(Math.max(...waits) / 1000));
}

/* ---------------- שליחה (ברקע) ---------------- */

export interface SendDeps {
  db: D1Database;
  sms: SmsProvider;
  email: EmailProvider;
  /** כתובת התפעול של הסוכנות (OPS_EMAIL). בלעדיה – רק שורה בלוג. */
  opsEmail: string | null;
  host: string;
  now: Date;
}

/**
 * שולח את הקוד: סופר בתקרה היומית (מעבר לה – לא שולח, ומייל לתפעול פעם ביום), ניסיון חוזר אחד בשגיאת ספק,
 * ו-3 כישלונות בתוך 15 דקות → מייל לתפעול. הלקוח לא רואה הבדל בשום מקרה.
 */
export async function sendOtp(deps: SendDeps, job: SendJob): Promise<"sent" | "failed" | "cap"> {
  const { db, now } = deps;
  const cap = await hitRateLimit(db, SMS_CAP_BUCKET, SMS_DAILY_CAP, now);
  // ה-200 נשלח, ומכאן הבקשות הבאות רואות "אי אפשר לשלוח קוד כרגע" – מייל לתפעול פעם אחת ביממה
  if (cap.count >= SMS_DAILY_CAP.limit) {
    await opsAlertOnce(deps, "sms-cap", `הגעה לתקרת ה-SMS היומית (${SMS_DAILY_CAP.limit}). קודי אימות לא נשלחים עד סוף היממה (UTC).`);
  }
  if (!cap.allowed) return "cap";
  const message = { to: job.to, body: otpSmsText(job.code, deps.host) };
  const attempt = async () => {
    try {
      return (await deps.sms.send(message)).ok;
    } catch {
      return false;
    }
  };
  if ((await attempt()) || (await attempt())) return "sent";
  console.warn("otp: SMS send failed twice");
  const f = await hitRateLimit(db, "sms:otp-fail", SMS_FAIL_ALERT, now);
  if (f.count === SMS_FAIL_ALERT.limit) {
    await opsAlert(deps, `${SMS_FAIL_ALERT.limit} כישלונות בשליחת קוד אימות ב-SMS בתוך 15 דקות. כדאי לבדוק את ספק ה-SMS.`);
  }
  return "failed";
}

/** מייל לתפעול שנשלח לכל היותר פעם ביממה לכל סוג */
async function opsAlertOnce(deps: SendDeps, kind: string, text: string): Promise<void> {
  const r = await hitRateLimit(deps.db, `ops-alert:${kind}`, { windowSec: 86400, limit: 1 }, deps.now);
  if (r.count === 1) await opsAlert(deps, text);
}

async function opsAlert(deps: SendDeps, text: string): Promise<void> {
  // בלי פרטים אישיים: לא מספר, לא קוד
  if (!deps.opsEmail) {
    console.warn(`otp: ops alert without OPS_EMAIL: ${text}`);
    return;
  }
  try {
    await deps.email.send({ to: deps.opsEmail, subject: `התראת תפעול – ${business.shortName}`, text });
  } catch {
    console.warn("otp: ops alert email failed");
  }
}

/** ניקוי: קודים ורישומי הגבלה בני יותר מ-24 שעות (פרטיות) */
export async function purgeOtp(db: D1Database, now: Date): Promise<void> {
  await Promise.all([
    db.prepare("DELETE FROM verification_codes WHERE created_at < ?1").bind(toIsoUtc(new Date(now.getTime() - 86400_000))).run(),
    purgeOldRateLimits(db, now),
  ]);
}

/* ---------------- אימות ---------------- */

export type VerifyResult =
  | { kind: "ok"; phone: string; appointmentIds: number[] }
  | { kind: "invalid_phone" }
  | { kind: "bad_format" }
  | { kind: "wrong"; remaining: number }
  | { kind: "expired" }
  | { kind: "blocked"; retryAfterSec: number };

export async function verifyCode(deps: OtpDeps, phoneRaw: string, codeRaw: string): Promise<VerifyResult> {
  const { db, secret, now, ip } = deps;
  const bucket = await ipBucket("otp-verify", ip, deps.ipSecret ?? secret);
  const start = toIsoUtc(windowStart(now, OTP_VERIFY_IP.windowSec));
  const p = normalizeIsraeliMobile(phoneRaw);
  if (!p.ok) return { kind: "invalid_phone" };
  const code = normalizeOtpInput(codeRaw);
  if (!code) return { kind: "bad_format" };

  // חסימת 20 שגויים ל-IP בשעה – אטומית: "שומרים" מקום במונה לפני הבדיקה (רק אם עוד לא הגיע ל-20),
  // ומשחררים אותו אם הקוד לא היה ניחוש שגוי. כך גם פרץ מקבילי לא עובר את ה-20.
  const slot = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, window_start, count) VALUES (?1, ?2, 1)
       ON CONFLICT (bucket, window_start) DO UPDATE SET count = count + 1 WHERE count < ?3
       RETURNING count`,
    )
    .bind(bucket, start, OTP_VERIFY_IP.limit)
    .first<{ count: number }>();
  if (!slot) {
    const retry = Math.max(1, Math.ceil((Date.parse(start) + OTP_VERIFY_IP.windowSec * 1000 - now.getTime()) / 1000));
    return { kind: "blocked", retryAfterSec: retry };
  }
  const release = () =>
    db.prepare("UPDATE rate_limits SET count = count - 1 WHERE bucket = ?1 AND window_start = ?2 AND count > 0").bind(bucket, start).run();

  const pKey = await phoneKey(secret, p.e164);
  const nowIso = toIsoUtc(now);
  const expected = await otpHash(secret, pKey, code);

  // כל הקודים של המספר מ-24 השעות האחרונות (לכל היותר 5). משווים מול כולם, בזמן קבוע ובלי לצאת מוקדם.
  const rows = ((
    await db
      .prepare(
        "SELECT id, code_hash, attempts, expires_at, used_at, revoked_at FROM verification_codes WHERE phone = ?1 AND created_at > ?2 ORDER BY id DESC",
      )
      .bind(pKey, toIsoUtc(new Date(now.getTime() - 86400_000)))
      .all<{ id: number; code_hash: string; attempts: number; expires_at: string; used_at: string | null; revoked_at: string | null }>()
  ).results ?? []);
  const current = rows[0];
  const active =
    current && !current.used_at && !current.revoked_at && Date.parse(current.expires_at) > now.getTime() && current.attempts < OTP_MAX_ATTEMPTS;
  let matchCurrent = false;
  let matchOld = false;
  for (const r of rows) {
    const eq = sameHex(r.code_hash, expected);
    if (r === current && active) matchCurrent = matchCurrent || eq;
    else matchOld = matchOld || eq;
  }

  // קוד ישן (לפני "שלח שוב"), משומש או שפג תוקפו: "הקוד לא בתוקף" – בלי לשרוף ניסיון של הקוד החדש
  if (matchOld && !matchCurrent) {
    await release();
    return { kind: "expired" };
  }
  if (!current || !active) return { kind: "expired" };

  // "שומרים" ניסיון אטומית לפני ההכרעה: רק 5 ניסיונות לקוד, גם בבקשות מקבילות. הניסיון ה-6 נדחה גם עם קוד נכון.
  const row = await db
    .prepare(
      `UPDATE verification_codes SET attempts = attempts + 1
       WHERE id = ?1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?2 AND attempts < ?3
       RETURNING attempts`,
    )
    .bind(current.id, nowIso, OTP_MAX_ATTEMPTS)
    .first<{ attempts: number }>();
  if (!row) {
    if (matchCurrent) await release();
    return { kind: "expired" };
  }
  if (!matchCurrent) {
    const remaining = OTP_MAX_ATTEMPTS - row.attempts;
    return remaining > 0 ? { kind: "wrong", remaining } : { kind: "expired" };
  }
  await release();
  const used = await db
    .prepare("UPDATE verification_codes SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL AND revoked_at IS NULL RETURNING id")
    .bind(current.id, nowIso)
    .first<{ id: number }>();
  if (!used) return { kind: "expired" };

  // כל התורים העתידיים של המספר (גם מה שהמספרה ביטלה – מוצג עד שהשעה עוברת, כמו בפס)
  const appts = await db
    .prepare(
      "SELECT id FROM appointments WHERE customer_phone = ?1 AND starts_at > ?2 AND status IN ('booked', 'cancelled_by_shop') ORDER BY starts_at",
    )
    .bind(p.e164, nowIso)
    .all<{ id: number }>();
  return { kind: "ok", phone: p.e164, appointmentIds: (appts.results ?? []).map((r) => r.id) };
}
