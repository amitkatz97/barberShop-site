/**
 * F6: Web Push סטנדרטי, בלי ספק ובלי ספריות – רק Web Crypto (עובד ב-Workers וב-Node).
 *
 * - RFC 8291: הצפנת התוכן (aes128gcm, RFC 8188) עם מפתחות המנוי (p256dh, auth).
 * - RFC 8292: זיהוי השרת (VAPID) – JWT חתום ES256 בכותרת Authorization.
 *
 * למה בלי ספרייה: הספריות הנפוצות (web-push) תלויות ב-crypto של Node, ואין עותק תואם-Workers במטמון
 * המקומי. הקוד כאן קצר, בלי תלויות, ונבדק מול וקטור הבדיקה של RFC 8291 (נספח A) ובאימות חתימה.
 */

const enc = new TextEncoder();

export function b64urlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(s: string): Uint8Array {
  const norm = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(norm + "=".repeat((4 - (norm.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data as BufferSource));
}

/** HKDF (RFC 5869) עם SHA-256, לאורך של עד 32 בייט (בלוק אחד). */
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const prk = await hmac(salt, ikm);
  return (await hmac(prk, concat(info, new Uint8Array([1])))).slice(0, length);
}

/** מפתח P-256 פרטי (d, base64url של 32 בייט) + ציבורי (נקודה לא דחוסה, 65 בייט) → JWK. */
function privateJwk(d: string, publicKey: Uint8Array): JsonWebKey {
  if (publicKey.length !== 65 || publicKey[0] !== 4) throw new Error("invalid P-256 public key");
  return {
    kty: "EC",
    crv: "P-256",
    d,
    x: b64urlEncode(publicKey.slice(1, 33)),
    y: b64urlEncode(publicKey.slice(33, 65)),
    ext: true,
  };
}

/* ---------------- RFC 8291: הצפנה ---------------- */

export interface PushKeys {
  /** המפתח הציבורי של הדפדפן, base64url (65 בייט) */
  p256dh: string;
  /** סוד האימות, base64url (16 בייט) */
  auth: string;
}

export interface EncryptOptions {
  /** לבדיקות בלבד: מפתח שרת חד-פעמי קבוע ומלח קבוע (וקטור הבדיקה של RFC 8291). */
  asPrivate?: string;
  asPublic?: string;
  salt?: Uint8Array;
  /** גודל רשומה (rs). ברירת מחדל 4096. */
  recordSize?: number;
}

/** מצפין הודעה לרשומה אחת של aes128gcm. מחזיר את גוף הבקשה המלא (כותרת + טקסט מוצפן). */
export async function encryptPayload(keys: PushKeys, plaintext: Uint8Array, opts: EncryptOptions = {}): Promise<Uint8Array> {
  const uaPublic = b64urlDecode(keys.p256dh);
  const authSecret = b64urlDecode(keys.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error("invalid p256dh");
  if (authSecret.length !== 16) throw new Error("invalid auth secret");
  const rs = opts.recordSize ?? 4096;
  if (plaintext.length + 1 + 16 > rs) throw new Error("payload too large for one record");

  // מפתח שרת חד-פעמי (ECDH)
  let asPriv: CryptoKey;
  let asPublic: Uint8Array;
  if (opts.asPrivate && opts.asPublic) {
    asPublic = b64urlDecode(opts.asPublic);
    asPriv = await crypto.subtle.importKey("jwk", privateJwk(opts.asPrivate, asPublic), { name: "ECDH", namedCurve: "P-256" }, false, [
      "deriveBits",
    ]);
  } else {
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    asPriv = pair.privateKey;
    asPublic = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  }
  const uaKey = await crypto.subtle.importKey("raw", uaPublic as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey } as EcdhKeyDeriveParams, asPriv, 256));

  // RFC 8291 3.4
  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  // רשומה אחת ואחרונה: תוכן + מפריד 0x02, בלי ריפוד
  const key = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce as BufferSource, tagLength: 128 }, key, concat(plaintext, new Uint8Array([2])) as BufferSource),
  );

  // RFC 8188 2.1: salt(16) | rs(4) | idlen(1) | keyid(65)
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, rs);
  header[20] = asPublic.length;
  return concat(header, asPublic, ct);
}

/* ---------------- RFC 8292: VAPID ---------------- */

export interface VapidKeys {
  /** base64url, נקודה לא דחוסה (65 בייט) */
  publicKey: string;
  /** base64url, d (32 בייט) */
  privateKey: string;
  /** mailto:… או https://… – איך ספק ה-push יכול ליצור קשר עם מפעיל האתר */
  subject: string;
}

/** JWT חתום ES256 לשרת ה-push של המנוי. תוקף: 12 שעות (המקסימום המותר הוא 24). */
export async function vapidJwt(endpoint: string, vapid: VapidKeys, now: Date = new Date()): Promise<string> {
  const aud = new URL(endpoint).origin;
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64urlEncode(
    enc.encode(JSON.stringify({ aud, exp: Math.floor(now.getTime() / 1000) + 12 * 3600, sub: vapid.subject })),
  );
  const key = await crypto.subtle.importKey(
    "jwk",
    privateJwk(vapid.privateKey, b64urlDecode(vapid.publicKey)),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  // Web Crypto מחזיר חתימה בפורמט r||s (64 בייט) – בדיוק מה ש-JWS ES256 דורש
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${claims}`)));
  return `${header}.${claims}.${b64urlEncode(sig)}`;
}

export function vapidAuthorization(jwt: string, publicKey: string): string {
  return `vapid t=${jwt}, k=${publicKey}`;
}

/* ---------------- שליחה ---------------- */

export interface PushSubscriptionTarget extends PushKeys {
  endpoint: string;
}

/** זמן מקסימלי לבקשה אחת לשרת push. */
export const PUSH_TIMEOUT_MS = 8000;

export type PushOutcome = "sent" | "gone" | "failed";

export interface PushSendResult {
  outcome: PushOutcome;
  status: number | null;
}

/**
 * שולח הודעה אחת למנוי. 201/200/202 = נשלח. 404/410 = המנוי כבר לא קיים (למחוק).
 * כל השאר (429, 5xx, שגיאת רשת, timeout, הפניה) = נכשל, ואפשר לנסות שוב.
 * הפניה (3xx) לא נעקבת: כך שרת push לא יכול לשלוח אותנו לכתובת מחוץ לרשימת השרתים המותרים.
 */
export async function sendWebPush(
  sub: PushSubscriptionTarget,
  payload: string,
  vapid: VapidKeys,
  opts: {
    ttlSec?: number;
    urgency?: "very-low" | "low" | "normal" | "high";
    topic?: string;
    fetchImpl?: typeof fetch;
    now?: Date;
    /** ברירת מחדל PUSH_TIMEOUT_MS. שרת שלא עונה בזמן = נכשל. */
    timeoutMs?: number;
  } = {},
): Promise<PushSendResult> {
  // גם בזמן השליחה (לא רק ברישום): endpoint מחוץ לרשימה – למשל שורה ישנה או שהוכנסה ישירות למסד –
  // לא נשלח לעולם, ומטופל כמו 410 (המנוי נמחק). כך אין בקשה מהשרת לכתובת שרירותית (SSRF).
  if (!isAllowedEndpoint(sub.endpoint)) return { outcome: "gone", status: null };
  const body = await encryptPayload(sub, enc.encode(payload));
  const jwt = await vapidJwt(sub.endpoint, vapid, opts.now);
  const headers: Record<string, string> = {
    "Content-Type": "application/octet-stream",
    "Content-Encoding": "aes128gcm",
    TTL: String(opts.ttlSec ?? 24 * 3600),
    Urgency: opts.urgency ?? "high",
    Authorization: vapidAuthorization(jwt, vapid.publicKey),
  };
  if (opts.topic) headers.Topic = opts.topic;
  try {
    const res = await (opts.fetchImpl ?? fetch)(sub.endpoint, {
      method: "POST",
      headers,
      body: body as BodyInit,
      redirect: "manual",
      signal: AbortSignal.timeout(opts.timeoutMs ?? PUSH_TIMEOUT_MS),
    });
    // redirect: "manual" – ב-Workers מחזיר את ה-3xx עצמו; בדפדפן/Node: opaqueredirect עם status 0
    if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) return { outcome: "failed", status: res.status || null };
    if (res.status === 404 || res.status === 410) return { outcome: "gone", status: res.status };
    return { outcome: res.ok ? "sent" : "failed", status: res.status };
  } catch {
    return { outcome: "failed", status: null };
  }
}

/* ---------------- בדיקת מנוי ---------------- */

/**
 * שרתי push מוכרים בלבד (מונע שליחת בקשות מהשרת לכתובת שרירותית – SSRF – גם מתוך אזור הניהול).
 * כרום/אנדרואיד/אדג' (FCM), פיירפוקס (Mozilla), ספארי/iOS (Apple), Windows (WNS).
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/];

export function isAllowedEndpoint(endpoint: string): boolean {
  if (typeof endpoint !== "string" || endpoint.length > 1000) return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && PUSH_HOSTS.some((r) => r.test(u.hostname));
  } catch {
    return false;
  }
}

export function isValidKeys(k: Partial<PushKeys> | null | undefined): k is PushKeys {
  try {
    if (!k || typeof k.p256dh !== "string" || typeof k.auth !== "string") return false;
    if (k.p256dh.length > 100 || k.auth.length > 40) return false;
    const p = b64urlDecode(k.p256dh);
    return p.length === 65 && p[0] === 4 && b64urlDecode(k.auth).length === 16;
  } catch {
    return false;
  }
}

/** בדיקה שזוג מפתחות VAPID תקין (צורה בלבד). */
export function vapidFromEnv(env: { VAPID_PUBLIC_KEY?: string; VAPID_PRIVATE_KEY?: string; VAPID_SUBJECT?: string }): VapidKeys | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject || !/^(mailto:|https:\/\/)/.test(subject)) return null;
  try {
    if (b64urlDecode(privateKey).length !== 32) return null;
    const p = b64urlDecode(publicKey);
    if (p.length !== 65 || p[0] !== 4) return null;
  } catch {
    return null;
  }
  return { publicKey, privateKey, subject };
}
