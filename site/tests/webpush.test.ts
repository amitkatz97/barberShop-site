/**
 * F6: Web Push – הצפנה (RFC 8291) מול וקטור הבדיקה בנספח A, וחתימת VAPID (RFC 8292) שנבדקת עם Web Crypto.
 */
import { describe, expect, it, vi } from "vitest";
import { PUSH_TIMEOUT_MS,
  b64urlDecode,
  b64urlEncode,
  encryptPayload,
  isAllowedEndpoint,
  isValidKeys,
  sendWebPush,
  vapidFromEnv,
  vapidJwt,
} from "../src/lib/push/webpush";

const enc = new TextEncoder();
const dec = new TextDecoder();

// RFC 8291, נספח A
const V = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  body:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

describe("RFC 8291 – הצפנת תוכן", () => {
  it("וקטור הבדיקה של נספח A – בדיוק אותו גוף", async () => {
    const body = await encryptPayload({ p256dh: V.uaPublic, auth: V.auth }, enc.encode(V.plaintext), {
      asPrivate: V.asPrivate,
      asPublic: V.asPublic,
      salt: b64urlDecode(V.salt),
    });
    expect(b64urlEncode(body)).toBe(V.body);
  });
});

/** צד הדפדפן (לבדיקה בלבד): פענוח aes128gcm לפי RFC 8291 עם המפתח הפרטי של המנוי. */
async function decrypt(body: Uint8Array, uaPair: CryptoKeyPair, auth: Uint8Array): Promise<string> {
  const salt = body.slice(0, 16);
  const idlen = body[20]!;
  const asPublic = body.slice(21, 21 + idlen);
  const ct = body.slice(21 + idlen);
  const uaPublic = new Uint8Array((await crypto.subtle.exportKey("raw", uaPair.publicKey)) as ArrayBuffer);
  const asKey = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey } as EcdhKeyDeriveParams, uaPair.privateKey, 256));
  const hmac = async (k: Uint8Array, d: Uint8Array) =>
    new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", k as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), d as BufferSource));
  const cat = (...p: Uint8Array[]) => {
    const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
    let i = 0;
    for (const x of p) (o.set(x, i), (i += x.length));
    return o;
  };
  const hk = async (s: Uint8Array, ikm: Uint8Array, info: Uint8Array, l: number) => (await hmac(await hmac(s, ikm), cat(info, new Uint8Array([1])))).slice(0, l);
  const ikm = await hk(auth, secret, cat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const cek = await hk(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hk(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const pt = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]), ct),
  );
  expect(pt.at(-1)).toBe(2); // מפריד רשומה אחרונה
  return dec.decode(pt.slice(0, -1));
}

async function newSubscriber() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const p256dh = b64urlEncode(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
  return { pair, auth, keys: { p256dh, auth: b64urlEncode(auth) } };
}

async function newVapid() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const publicKey = b64urlEncode(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
  return { publicKey, privateKey: jwk.d!, subject: "mailto:ops@example.com", verifyKey: pair.publicKey };
}

describe("הצפנה – הלוך וחזור עם מפתחות אקראיים (עברית)", () => {
  it("הדפדפן מפענח את אותו טקסט; מפתח שרת ומלח חדשים בכל הודעה", async () => {
    const s = await newSubscriber();
    const msg = JSON.stringify({ title: "תור חדש", body: "דנה כהן · 052-7654321" });
    const a = await encryptPayload(s.keys, enc.encode(msg));
    const b = await encryptPayload(s.keys, enc.encode(msg));
    expect(await decrypt(a, s.pair, s.auth)).toBe(msg);
    expect(b64urlEncode(a.slice(0, 16))).not.toBe(b64urlEncode(b.slice(0, 16)));
    expect(new DataView(a.buffer).getUint32(16)).toBe(4096);
    expect(a[20]).toBe(65);
  });

  it("מפתחות לא תקינים / הודעה גדולה מדי – נזרק", async () => {
    const s = await newSubscriber();
    await expect(encryptPayload({ p256dh: "AAAA", auth: s.keys.auth }, enc.encode("x"))).rejects.toThrow();
    await expect(encryptPayload({ p256dh: s.keys.p256dh, auth: "AAAA" }, enc.encode("x"))).rejects.toThrow();
    await expect(encryptPayload(s.keys, new Uint8Array(5000))).rejects.toThrow(/too large/);
  });
});

describe("RFC 8292 – VAPID", () => {
  it("JWT: ES256, aud = מקור ה-endpoint, exp עד 24 שעות, sub; החתימה מאומתת", async () => {
    const v = await newVapid();
    const now = new Date("2026-12-21T10:00:00Z");
    const jwt = await vapidJwt("https://fcm.googleapis.com/fcm/send/abc:def", v, now);
    const [h, c, sig] = jwt.split(".") as [string, string, string];
    expect(JSON.parse(dec.decode(b64urlDecode(h)))).toEqual({ typ: "JWT", alg: "ES256" });
    const claims = JSON.parse(dec.decode(b64urlDecode(c)));
    expect(claims.aud).toBe("https://fcm.googleapis.com");
    expect(claims.sub).toBe("mailto:ops@example.com");
    expect(claims.exp - now.getTime() / 1000).toBeGreaterThan(0);
    expect(claims.exp - now.getTime() / 1000).toBeLessThanOrEqual(24 * 3600);
    const sigBytes = b64urlDecode(sig);
    expect(sigBytes.length).toBe(64);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, v.verifyKey, sigBytes as BufferSource, enc.encode(`${h}.${c}`));
    expect(ok).toBe(true);
    // חתימה על טקסט אחר לא מאומתת
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, v.verifyKey, sigBytes as BufferSource, enc.encode(`${h}.x`))).toBe(false);
  });

  it("vapidFromEnv: רק כשכל השלושה קיימים ותקינים", async () => {
    const v = await newVapid();
    expect(vapidFromEnv({ VAPID_PUBLIC_KEY: v.publicKey, VAPID_PRIVATE_KEY: v.privateKey, VAPID_SUBJECT: "mailto:a@b.c" })).toMatchObject({ subject: "mailto:a@b.c" });
    expect(vapidFromEnv({ VAPID_PUBLIC_KEY: v.publicKey, VAPID_PRIVATE_KEY: v.privateKey })).toBeNull();
    expect(vapidFromEnv({ VAPID_PUBLIC_KEY: v.publicKey, VAPID_PRIVATE_KEY: v.privateKey, VAPID_SUBJECT: "a@b.c" })).toBeNull();
    expect(vapidFromEnv({ VAPID_PUBLIC_KEY: "abc", VAPID_PRIVATE_KEY: v.privateKey, VAPID_SUBJECT: "mailto:a@b.c" })).toBeNull();
    expect(vapidFromEnv({})).toBeNull();
  });
});

describe("שליחה", () => {
  it("POST עם הכותרות הנכונות; 201 = נשלח", async () => {
    const v = await newVapid();
    const s = await newSubscriber();
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));
    const r = await sendWebPush({ endpoint: "https://fcm.googleapis.com/fcm/send/x", ...s.keys }, '{"title":"t"}', v, { fetchImpl: fetchImpl as never });
    expect(r).toEqual({ outcome: "sent", status: 201 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://fcm.googleapis.com/fcm/send/x");
    const h = init.headers as Record<string, string>;
    expect(h["Content-Encoding"]).toBe("aes128gcm");
    expect(h.TTL).toBe("86400");
    expect(h.Urgency).toBe("high");
    expect(h.Authorization).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${v.publicKey}$`));
    expect(await decrypt(init.body as Uint8Array, s.pair, s.auth)).toBe('{"title":"t"}');
  });

  it("404/410 = gone; 429/500/שגיאת רשת = failed", async () => {
    const v = await newVapid();
    const s = await newSubscriber();
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/x", ...s.keys };
    const with_ = (f: () => Promise<Response>) => sendWebPush(sub, "x", v, { fetchImpl: f as never });
    expect((await with_(async () => new Response(null, { status: 410 }))).outcome).toBe("gone");
    expect((await with_(async () => new Response(null, { status: 404 }))).outcome).toBe("gone");
    expect((await with_(async () => new Response(null, { status: 429 }))).outcome).toBe("failed");
    expect((await with_(async () => new Response(null, { status: 500 }))).outcome).toBe("failed");
    expect(await with_(async () => Promise.reject(new Error("net")))).toEqual({ outcome: "failed", status: null });
  });

  it("endpoint מחוץ לרשימה בזמן השליחה → gone, בלי שום בקשה", async () => {
    const v = await newVapid();
    const s = await newSubscriber();
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));
    for (const endpoint of ["https://evil.example/push", "https://api.push.apple.com/x", "http://fcm.googleapis.com/x", "https://169.254.169.254/latest"]) {
      expect(await sendWebPush({ endpoint, ...s.keys }, "x", v, { fetchImpl: fetchImpl as never })).toEqual({ outcome: "gone", status: null });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("שרת שנתקע → נכשל אחרי ה-timeout (abort), לא מחכים לנצח", async () => {
    const v = await newVapid();
    const s = await newSubscriber();
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/x", ...s.keys };
    let seen: RequestInit | undefined;
    // fetch שלא עונה לעולם, רק מכבד את ה-signal (כמו fetch אמיתי)
    const hang = (_u: string, init: RequestInit) => {
      seen = init;
      return new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)));
    };
    const t0 = Date.now();
    const r = await sendWebPush(sub, "x", v, { fetchImpl: hang as never, timeoutMs: 50 });
    expect(r).toEqual({ outcome: "failed", status: null });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(seen!.signal).toBeInstanceOf(AbortSignal);
    expect(seen!.redirect).toBe("manual");
  });

  it("ברירת המחדל: timeout של 8 שניות על כל בקשה", async () => {
    expect(PUSH_TIMEOUT_MS).toBe(8000);
    const spy = vi.spyOn(AbortSignal, "timeout");
    const v = await newVapid();
    const s = await newSubscriber();
    await sendWebPush({ endpoint: "https://fcm.googleapis.com/fcm/send/x", ...s.keys }, "x", v, {
      fetchImpl: (async () => new Response(null, { status: 201 })) as never,
    });
    expect(spy).toHaveBeenCalledWith(8000);
    spy.mockRestore();
  });

  it("הפניה (3xx / opaqueredirect) = נכשל, לא נעקבת", async () => {
    const v = await newVapid();
    const s = await newSubscriber();
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/x", ...s.keys };
    const calls: string[] = [];
    const redirecting = async (u: string) => {
      calls.push(u);
      return new Response(null, { status: 307, headers: { Location: "https://169.254.169.254/latest" } });
    };
    expect(await sendWebPush(sub, "x", v, { fetchImpl: redirecting as never })).toEqual({ outcome: "failed", status: 307 });
    expect(calls).toEqual(["https://fcm.googleapis.com/fcm/send/x"]);
    const opaque = async () => Object.assign(new Response(null, { status: 200 }), {}) as Response;
    const fake = async () => {
      const r = await opaque();
      Object.defineProperty(r, "type", { value: "opaqueredirect" });
      Object.defineProperty(r, "status", { value: 0 });
      return r;
    };
    expect(await sendWebPush(sub, "x", v, { fetchImpl: fake as never })).toEqual({ outcome: "failed", status: null });
  });
});

describe("בדיקת מנוי (SSRF ומפתחות)", () => {
  it("רק שרתי push מוכרים ב-https", () => {
    for (const ok of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/QGk",
      "https://wns2-par02p.notify.windows.com/w/?token=x",
    ]) expect(isAllowedEndpoint(ok), ok).toBe(true);
    for (const bad of [
      "http://fcm.googleapis.com/x",
      "https://evil.example/fcm.googleapis.com",
      "https://fcm.googleapis.com.evil.example/x",
      "https://localhost/x",
      "https://169.254.169.254/latest",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "javascript:alert(1)",
      "https://api.push.apple.com/x",
      "https://evil.push.apple.com/x",
      `https://fcm.googleapis.com/${"a".repeat(1000)}`,
    ]) expect(isAllowedEndpoint(bad), bad).toBe(false);
  });

  it("מפתחות: p256dh של 65 בייט שמתחיל ב-0x04, auth של 16", async () => {
    const s = await newSubscriber();
    expect(isValidKeys(s.keys)).toBe(true);
    expect(isValidKeys({ p256dh: s.keys.p256dh })).toBe(false);
    expect(isValidKeys({ p256dh: "AAAA", auth: s.keys.auth })).toBe(false);
    expect(isValidKeys({ p256dh: s.keys.p256dh, auth: "AAAA" })).toBe(false);
    expect(isValidKeys(null)).toBe(false);
  });
});
