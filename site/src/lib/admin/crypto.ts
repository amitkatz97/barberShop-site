/**
 * עזרי קריפטוגרפיה להתחברות האדמין. רק Web Crypto (זמין גם ב-Workers וגם ב-Node), בלי ספריות.
 */

const enc = new TextEncoder();

export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64ToBytes(b64: string): Uint8Array {
  const norm = b64.replace(/-/g, "+").replace(/_/g, "/");
  const padded = norm + "=".repeat((4 - (norm.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** השוואה בזמן קבוע (לא יוצאת מוקדם בבייט הראשון ששונה). */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/** טוקן אקראי ממחולל קריפטוגרפי, base64url. ברירת מחדל 32 בייט = 256 ביט. */
export function randomToken(bytes = 32): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return toHex(new Uint8Array(sig));
}

/* ---------------- גיבוב סיסמה: PBKDF2-SHA256 ----------------
 * פורמט: pbkdf2-sha256$<iterations>$<salt base64url>$<hash base64url>
 * Cloudflare Workers מגביל PBKDF2 ל-100,000 איטרציות. ברירת המחדל נמוכה מזה כדי להישאר
 * בתוך זמן ה-CPU של המסלול החינמי. הגיבוב נשמר כסוד בפלטפורמה (לא במסד), וההתחברות מוגבלת בקצב.
 */
export const PBKDF2_DEFAULT_ITERATIONS = 30_000;
export const PBKDF2_MAX_ITERATIONS = 100_000;
const HASH_BITS = 256;

export interface ParsedPasswordHash {
  iterations: number;
  salt: Uint8Array;
  hash: Uint8Array;
}

export function parsePasswordHash(stored: string): ParsedPasswordHash | null {
  const parts = stored.trim().split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") return null;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1_000 || iterations > PBKDF2_MAX_ITERATIONS) return null;
  try {
    const salt = base64ToBytes(parts[2]!);
    const hash = base64ToBytes(parts[3]!);
    if (salt.length < 16 || hash.length !== HASH_BITS / 8) return null;
    return { iterations, salt, hash };
  } catch {
    return null;
  }
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    key,
    HASH_BITS,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, iterations = PBKDF2_DEFAULT_ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, iterations);
  return `pbkdf2-sha256$${iterations}$${bytesToBase64Url(salt)}$${bytesToBase64Url(hash)}`;
}

/** בודק סיסמה מול גיבוב שמור. השוואה בזמן קבוע. גיבוב לא תקין = false. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parsePasswordHash(stored);
  if (!parsed) return false;
  const actual = await pbkdf2(password, parsed.salt, parsed.iterations);
  return constantTimeEqual(actual, parsed.hash);
}
