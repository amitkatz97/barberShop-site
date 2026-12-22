/**
 * התחברות הספר לאזור הניהול (F8, F9: "ניהול רק אחרי התחברות").
 *
 * - סיסמה אחת (ספר אחד). בשרת נשמר רק גיבוב PBKDF2, כסוד בפלטפורמה: ADMIN_PASSWORD_HASH.
 * - סשן בצד השרת: טוקן אקראי בעוגייה, ובמסד רק HMAC שלו (ADMIN_SESSION_SECRET). יציאה מוחקת את הסשן.
 * - הגבלת קצב לפי IP על טבלת rate_limits. ה-IP נשמר רק כ-HMAC.
 * בלי אחד הסודות ההתחברות סגורה (fail closed).
 */
import { constantTimeEqual, hmacSha256Hex, randomToken, verifyPassword } from "./crypto";
import { hitRateLimit, purgeOldRateLimits, type RateLimitRule } from "../rate-limit";

export interface AdminAuthEnv {
  ADMIN_PASSWORD_HASH?: string;
  ADMIN_SESSION_SECRET?: string;
}

export interface AdminAuthConfig {
  passwordHash: string;
  sessionSecret: string;
}

/** שם העוגייה. הקידומת __Host- מחייבת Secure, Path=/ ובלי Domain (הדפדפן אוכף). */
export const SESSION_COOKIE = "__Host-kt_admin";
/** תוקף סשן: 30 יום מההתחברות (הספר עובד מהטלפון; התחברות מחדש פעם בחודש). */
export const SESSION_TTL_SEC = 30 * 24 * 60 * 60;
/** עד 10 ניסיונות התחברות מאותה כתובת IP ב-15 דקות. הניסיון ה-11 נחסם עד סוף החלון. */
export const LOGIN_RATE_LIMIT: RateLimitRule = { windowSec: 15 * 60, limit: 10 };
/** אורך מקסימלי לסיסמה (מונע עבודה מיותרת על קלט ענק). */
export const MAX_PASSWORD_LENGTH = 200;

const MIN_SECRET_LENGTH = 32;

export function getAuthConfig(env: AdminAuthEnv): AdminAuthConfig | null {
  const passwordHash = env.ADMIN_PASSWORD_HASH?.trim();
  const sessionSecret = env.ADMIN_SESSION_SECRET?.trim();
  if (!passwordHash || !sessionSecret || sessionSecret.length < MIN_SECRET_LENGTH) return null;
  return { passwordHash, sessionSecret };
}

function iso(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export async function hashSessionToken(config: AdminAuthConfig, token: string): Promise<string> {
  return hmacSha256Hex(config.sessionSecret, `session:${token}`);
}

async function ipBucket(config: AdminAuthConfig, ip: string): Promise<string> {
  const h = await hmacSha256Hex(config.sessionSecret, `ip:${ip}`);
  return `admin-login:ip:${h.slice(0, 32)}`;
}

export type LoginResult =
  | { ok: true; token: string; expiresAt: Date }
  | { ok: false; reason: "not_configured" }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "rate_limited"; retryAfterSec: number };

export async function login(
  db: D1Database,
  config: AdminAuthConfig | null,
  password: string,
  ip: string,
  now: Date = new Date(),
): Promise<LoginResult> {
  if (!config) return { ok: false, reason: "not_configured" };

  // ניקוי רישומי הגבלה בני יותר מ-24 שעות – בכל ניסיון, גם כושל (פרטיות, requirements).
  await purgeOldRateLimits(db, now);
  // קודם סופרים את הניסיון, ורק אז בודקים סיסמה. מעבר להגבלה – לא בודקים בכלל.
  const rl = await hitRateLimit(db, await ipBucket(config, ip), LOGIN_RATE_LIMIT, now);
  if (!rl.allowed) return { ok: false, reason: "rate_limited", retryAfterSec: rl.retryAfterSec };

  const candidate = password.length > MAX_PASSWORD_LENGTH ? "" : password;
  const valid = candidate.length > 0 && (await verifyPassword(candidate, config.passwordHash));
  if (!valid) return { ok: false, reason: "invalid" };

  const token = randomToken(32);
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SEC * 1000);
  await db.batch([
    db.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?1").bind(iso(now)),
    db
      .prepare("INSERT INTO admin_sessions (token_hash, created_at, expires_at) VALUES (?1, ?2, ?3)")
      .bind(await hashSessionToken(config, token), iso(now), iso(expiresAt)),
  ]);
  return { ok: true, token, expiresAt };
}

export interface AdminSession {
  expiresAt: string;
}

/** מחזיר את הסשן אם הטוקן קיים במסד ועוד בתוקף. אחרת null. */
export async function getSession(
  db: D1Database,
  config: AdminAuthConfig | null,
  token: string | undefined,
  now: Date = new Date(),
): Promise<AdminSession | null> {
  if (!config || !token || token.length < 20 || token.length > 100) return null;
  const tokenHash = await hashSessionToken(config, token);
  const row = await db
    .prepare("SELECT token_hash, expires_at FROM admin_sessions WHERE token_hash = ?1 AND expires_at > ?2")
    .bind(tokenHash, iso(now))
    .first<{ token_hash: string; expires_at: string }>();
  if (!row) return null;
  // ההתאמה כבר נעשתה במסד לפי HMAC; השוואה נוספת בזמן קבוע לא חושפת דבר ומגינה מפני collation מפתיע.
  if (!constantTimeEqual(new TextEncoder().encode(row.token_hash), new TextEncoder().encode(tokenHash))) return null;
  return { expiresAt: row.expires_at };
}

export async function logout(db: D1Database, config: AdminAuthConfig | null, token: string | undefined): Promise<void> {
  if (!config || !token) return;
  await db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?1").bind(await hashSessionToken(config, token)).run();
}

/* ---------------- עוגייה ---------------- */

export function sessionCookie(token: string, maxAgeSec = SESSION_TTL_SEC): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function readSessionToken(cookieHeader: string | null): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === SESSION_COOKIE) return part.slice(i + 1).trim() || undefined;
  }
  return undefined;
}

/* ---------------- עזרים לבקשה ---------------- */

/** כתובת ה-IP של הלקוח לפי Cloudflare. בפיתוח מקומי אין כותרת – כל הבקשות נספרות יחד. */
export function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "local";
}

/**
 * הגנת CSRF לבקשות שמשנות מצב: Origin חייב להיות האתר עצמו.
 * (בנוסף ל-SameSite=Lax ול-checkOrigin של Astro.) בקשה בלי Origin נדחית.
 */
export function isSameOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get("Origin");
  return origin !== null && origin === url.origin;
}

/**
 * לאן לחזור אחרי התחברות: רק נתיב פנימי תחת /admin (מונע open redirect), כולל ה-query string.
 * הנתיב נבדק מול רשימת תווים סגורה (בלי "//", "..", "\\" או קידוד), וה-query מנותח ונכתב מחדש (בלי # ובלי תווים חריגים).
 */
export function safeNext(next: string | null | undefined): string {
  if (!next) return "/admin";
  const q = next.indexOf("?");
  const path = q === -1 ? next : next.slice(0, q);
  if (!/^\/admin(\/[A-Za-z0-9\-/]*)?$/.test(path) || path.includes("//") || path.startsWith("/admin/login") || path.startsWith("/admin/logout"))
    return "/admin";
  const query = q === -1 ? "" : new URLSearchParams(next.slice(q + 1).split("#")[0]).toString();
  return query ? `${path}?${query}` : path;
}

export function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/") || pathname === "/api/admin" || pathname.startsWith("/api/admin/");
}

/** נתיבים באזור הניהול שנגישים בלי סשן (רק טופס ההתחברות). */
export function isPublicAdminPath(pathname: string): boolean {
  return pathname === "/admin/login" || pathname === "/admin/login/";
}

export function retryMinutes(retryAfterSec: number): number {
  return Math.max(1, Math.ceil(retryAfterSec / 60));
}

/** "בעוד דקה" / "בעוד שתי דקות" / "בעוד N דקות". */
export function retryInText(retryAfterSec: number): string {
  const m = retryMinutes(retryAfterSec);
  if (m === 1) return "בעוד דקה";
  if (m === 2) return "בעוד שתי דקות";
  return `בעוד ${m} דקות`;
}
