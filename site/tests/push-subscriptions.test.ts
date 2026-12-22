/**
 * F6 – רישום מכשירים להתראות: ולידציה, upsert, מגבלה, API, עמוד /admin/notifications,
 * והגנת ה-middleware (סשן + Origin) על נתיבי ה-API החדשים.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { createTestD1 } from "./helpers/d1";
import {
  deleteDevice,
  deviceDateText,
  deviceLabel,
  handleSubscriptionApi,
  listDevices,
  MAX_SUBSCRIPTIONS,
  parseSubscriptionInput,
  saveSubscription,
} from "../src/lib/push/subscriptions";
import { b64urlEncode } from "../src/lib/push/webpush";
import { hashPassword } from "../src/lib/admin/crypto";
import { getAuthConfig, login, SESSION_COOKIE } from "../src/lib/admin/auth";

const SECRET = "test-only-session-secret-not-real-0123456789";
const holder = vi.hoisted(() => ({ db: null as unknown, env: {} as Record<string, string> }));
vi.mock("cloudflare:workers", () => ({
  env: new Proxy(
    {},
    {
      get(_t, k: string) {
        if (k === "DB") return holder.db;
        return holder.env[k];
      },
    },
  ),
}));

const ORIGIN = "http://localhost";
let raw: ReturnType<typeof createTestD1>["raw"];
let d1: D1Database;

beforeEach(() => {
  const t = createTestD1();
  holder.db = t.d1;
  d1 = t.d1;
  raw = t.raw;
  holder.env = { NOTIFY_MODE: "mock" };
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

// מפתחות בצורה תקינה (נקודה P-256 אמיתית + auth של 16 בתים)
async function realKeys() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const p256dh = b64urlEncode(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const auth = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
  return { p256dh, auth };
}
async function subJson(endpoint = "https://fcm.googleapis.com/fcm/send/abc123") {
  return { endpoint, expirationTime: null, keys: await realKeys() };
}
const count = () => (raw.prepare("SELECT COUNT(*) AS n FROM push_subscriptions").get() as { n: number }).n;
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

function apiRequest(method: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}/api/admin/push-subscriptions`, {
    method,
    headers: { "Content-Type": "application/json", Origin: ORIGIN, "User-Agent": IPHONE_UA, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("ולידציה של מנוי", () => {
  it("מנוי תקין מתקבל; endpoint מחוץ לרשימה / מפתחות פגומים – נדחים", async () => {
    const ok = await subJson();
    expect(parseSubscriptionInput(ok)).toEqual({ endpoint: ok.endpoint, ...ok.keys });
    expect(parseSubscriptionInput({ ...ok, endpoint: "https://evil.example.com/push" })).toBeNull();
    expect(parseSubscriptionInput({ ...ok, endpoint: "http://fcm.googleapis.com/x" })).toBeNull();
    expect(parseSubscriptionInput({ ...ok, keys: { p256dh: "abc", auth: ok.keys.auth } })).toBeNull();
    expect(parseSubscriptionInput({ ...ok, keys: undefined })).toBeNull();
    expect(parseSubscriptionInput(null)).toBeNull();
    expect(parseSubscriptionInput("x")).toBeNull();
  });

  it("שם מכשיר מה-User-Agent", () => {
    expect(deviceLabel(IPHONE_UA)).toBe("אייפון · Safari");
    expect(deviceLabel(ANDROID_UA)).toBe("אנדרואיד · Chrome");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0")).toBe(
      "מחשב Windows · Edge",
    );
    expect(deviceLabel(null)).toBe("מכשיר");
  });

  it("תאריך בשעון ישראל", () => {
    expect(deviceDateText("2026-12-21T08:15:00Z")).toBe("ב׳ 21.12 10:15");
    expect(deviceDateText(null)).toBeNull();
    expect(deviceDateText("garbage")).toBeNull();
  });
});

describe("שמירה במסד", () => {
  it("אותו endpoint פעמיים → שורה אחת עם המפתחות החדשים", async () => {
    const a = parseSubscriptionInput(await subJson())!;
    const r1 = await saveSubscription(d1, a, "אייפון · Safari");
    const b = { ...a, ...(await realKeys()) };
    const r2 = await saveSubscription(d1, b, "אייפון · Safari");
    expect(r1).toMatchObject({ ok: true, created: true });
    expect(r2).toEqual({ ok: true, id: (r1 as { id: number }).id, created: false });
    expect(count()).toBe(1);
    expect(raw.prepare("SELECT p256dh FROM push_subscriptions").get()).toEqual({ p256dh: b.p256dh });
  });

  it(`מעבר ל-${MAX_SUBSCRIPTIONS} מכשירים – נדחה; עדכון של קיים עדיין עובד`, async () => {
    const first = parseSubscriptionInput(await subJson("https://fcm.googleapis.com/fcm/send/0"))!;
    await saveSubscription(d1, first, "x");
    for (let i = 1; i < MAX_SUBSCRIPTIONS; i++)
      await saveSubscription(d1, parseSubscriptionInput(await subJson(`https://fcm.googleapis.com/fcm/send/${i}`))!, "x");
    expect(count()).toBe(MAX_SUBSCRIPTIONS);
    const extra = parseSubscriptionInput(await subJson("https://fcm.googleapis.com/fcm/send/extra"))!;
    expect(await saveSubscription(d1, extra, "x")).toEqual({ ok: false, reason: "limit" });
    expect(count()).toBe(MAX_SUBSCRIPTIONS);
    expect(await saveSubscription(d1, first, "y")).toMatchObject({ ok: true, created: false });
  });

  it("רשימה ומחיקה", async () => {
    const r = (await saveSubscription(d1, parseSubscriptionInput(await subJson())!, "אנדרואיד · Chrome")) as { id: number };
    const list = await listDevices(d1);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: r.id, label: "אנדרואיד · Chrome", lastSuccessAt: null });
    expect(await deleteDevice(d1, r.id)).toBe(true);
    expect(await deleteDevice(d1, r.id)).toBe(false);
    expect(count()).toBe(0);
  });
});

describe("API /api/admin/push-subscriptions (הלוגיקה)", () => {
  it("POST תקין → 201, שוב → 200; שם המכשיר נשמר, ה-UA עצמו לא", async () => {
    const body = await subJson();
    const r1 = await handleSubscriptionApi(d1, apiRequest("POST", body));
    expect(r1.status).toBe(201);
    expect(r1.body).toMatchObject({ ok: true, id: expect.any(Number) });
    const r2 = await handleSubscriptionApi(d1, apiRequest("POST", body));
    expect(r2.status).toBe(200);
    const row = raw.prepare("SELECT * FROM push_subscriptions").get() as Record<string, unknown>;
    expect(row.label).toBe("אייפון · Safari");
    expect(JSON.stringify(row)).not.toContain("Mozilla");
  });

  it("לא JSON → 415; JSON שבור → 400; מנוי לא תקין → 400; גדול מדי → 413; GET → 405", async () => {
    const form = new Request(`${ORIGIN}/api/admin/push-subscriptions`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "endpoint=x",
    });
    expect((await handleSubscriptionApi(d1, form)).status).toBe(415);
    expect((await handleSubscriptionApi(d1, apiRequest("POST", "{nope"))).status).toBe(400);
    expect((await handleSubscriptionApi(d1, apiRequest("POST", { endpoint: "https://evil.example/x" }))).status).toBe(400);
    expect((await handleSubscriptionApi(d1, apiRequest("POST", "x".repeat(5000)))).status).toBe(413);
    expect((await handleSubscriptionApi(d1, new Request(`${ORIGIN}/api/admin/push-subscriptions`))).status).toBe(405);
    expect(count()).toBe(0);
  });

  it("מגבלה → 409 עם המקסימום", async () => {
    for (let i = 0; i < MAX_SUBSCRIPTIONS; i++)
      await handleSubscriptionApi(d1, apiRequest("POST", await subJson(`https://fcm.googleapis.com/fcm/send/${i}`)));
    const r = await handleSubscriptionApi(d1, apiRequest("POST", await subJson("https://fcm.googleapis.com/fcm/send/new")));
    expect(r).toEqual({ status: 409, body: { error: "limit", max: MAX_SUBSCRIPTIONS } });
  });

  it("DELETE לפי endpoint (כיבוי במכשיר עצמו)", async () => {
    const body = await subJson("https://web.push.apple.com/QAbc");
    await handleSubscriptionApi(d1, apiRequest("POST", body));
    const r = await handleSubscriptionApi(d1, apiRequest("DELETE", { endpoint: body.endpoint }));
    expect(r).toEqual({ status: 200, body: { ok: true, removed: true } });
    expect(count()).toBe(0);
    expect((await handleSubscriptionApi(d1, apiRequest("DELETE", { endpoint: 5 }))).status).toBe(400);
  });
});

describe("הגנת ה-middleware על נתיבי F6", () => {
  async function run(path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
    const { onRequest } = await import("../src/middleware");
    const url = new URL(`${ORIGIN}${path}`);
    const request = new Request(url, init);
    const next = vi.fn(async () => new Response("handler", { status: 200 }));
    const ctx = { url, request, isPrerendered: false, locals: {} as Record<string, unknown> };
    const res = (await (onRequest as unknown as (c: unknown, n: unknown) => Promise<Response>)(ctx, next)) as Response;
    return { res, next };
  }
  async function sessionCookie() {
    holder.env = { NOTIFY_MODE: "mock", ADMIN_PASSWORD_HASH: await hashPassword("pw-for-tests-123"), ADMIN_SESSION_SECRET: SECRET };
    const cfg = getAuthConfig(holder.env)!;
    const r = await login(d1, cfg, "pw-for-tests-123", "203.0.113.5");
    if (!r.ok) throw new Error("login failed");
    return `${SESSION_COOKIE}=${r.token}`;
  }

  it("API בלי סשן → 401, בלי להגיע לקוד", async () => {
    const { res, next } = await run("/api/admin/push-subscriptions", {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(401);
    expect(next).not.toHaveBeenCalled();
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });

  it("POST ממקור אחר / בלי Origin → 403 גם עם סשן", async () => {
    const cookie = await sessionCookie();
    for (const headers of [{ Origin: "https://evil.example" }, {}] as Record<string, string>[]) {
      const { res, next } = await run("/api/admin/push-subscriptions", {
        method: "POST",
        headers: { ...headers, Cookie: cookie, "Content-Type": "application/json" },
        body: "{}",
      });
      expect(res.status).toBe(403);
      expect(next).not.toHaveBeenCalled();
    }
    const del = await run("/admin/notifications", { method: "POST", headers: { Cookie: cookie, Origin: "https://evil.example" } });
    expect(del.res.status).toBe(403);
  });

  it("הפניה לכניסה שומרת את ה-query string ב-next", async () => {
    const anon = await run("/admin/appointments?week=2027-01-04&day=2027-01-06");
    const loc = new URL(anon.res.headers.get("Location")!, ORIGIN);
    expect(loc.pathname).toBe("/admin/login");
    expect(loc.searchParams.get("next")).toBe("/admin/appointments?week=2027-01-04&day=2027-01-06");
  });

  it("כותרות אבטחה על כל תשובה מה-Worker; כותרת שהעמוד הגדיר נשארת", async () => {
    const pub = await run("/book");
    expect(pub.next).toHaveBeenCalled();
    expect(Object.fromEntries(pub.res.headers)).toMatchObject({
      "x-content-type-options": "nosniff",
      "content-security-policy": "frame-ancestors 'none'",
      "x-frame-options": "DENY",
      "referrer-policy": "strict-origin-when-cross-origin",
      "permissions-policy": "camera=(), microphone=(), geolocation=(), browsing-topics=()",
    });
    // בלי PUBLIC_SITE_URL (workers.dev) – בלי HSTS
    expect(pub.res.headers.has("strict-transport-security")).toBe(false);
    const admin = await run("/admin/notifications");
    expect(admin.res.headers.get("referrer-policy")).toBe("same-origin");
    expect(admin.res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("עמוד ההתראות בלי סשן → הפניה לכניסה; עם סשן ו-Origin נכון → עובר", async () => {
    const anon = await run("/admin/notifications");
    expect(anon.res.status).toBe(303);
    expect(anon.res.headers.get("Location")).toBe("/admin/login?next=%2Fadmin%2Fnotifications");
    const cookie = await sessionCookie();
    const ok = await run("/api/admin/push-subscriptions", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: cookie, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(ok.next).toHaveBeenCalled();
    expect(ok.res.status).toBe(200);
  });
});

describe("עמוד /admin/notifications", () => {
  async function render(path = "/admin/notifications", init: RequestInit = {}) {
    const { default: Page } = await import("../src/pages/admin/notifications.astro");
    const c = await AstroContainer.create();
    const res = await c.renderToResponse(Page, { request: new Request(`${ORIGIN}${path}`, init) });
    return { res, html: await res.text() };
  }
  const form = (fields: Record<string, string>): RequestInit => ({
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: ORIGIN },
    body: new URLSearchParams(fields).toString(),
  });

  it("בלי VAPID: הסבר שההתראות עוד לא הוגדרו, בלי כפתור הפעלה ובלי המפתח", async () => {
    const { html } = await render();
    expect(html).toContain("ההתראות עוד לא הוגדרו בשרת");
    expect(html).not.toContain('id="push-enable"');
    expect(html).toContain("שלח התראת בדיקה");
    expect(html).toContain("עוד אין מכשירים");
  });

  it("עם VAPID: כפתור הפעלה, הסבר לאייפון, והמפתח הציבורי בלבד", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
    const pub = b64urlEncode(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
    const priv = (await crypto.subtle.exportKey("jwk", pair.privateKey)).d!;
    holder.env = { NOTIFY_MODE: "mock", VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: "mailto:ops@example.com" };
    const { html } = await render();
    expect(html).toContain(`data-key="${pub}"`);
    expect(html).not.toContain(priv);
    expect(html).toContain("הפעל התראות במכשיר הזה");
    expect(html).toContain("iOS 16.4");
    expect(html).toContain('rel="manifest" href="/admin.webmanifest"');
  });

  it("רשימת מכשירים: שם, תאריך בשעון ישראל, כפתור הסרה עם שם נגיש; ה-endpoint לא מוצג", async () => {
    const body = await subJson("https://fcm.googleapis.com/fcm/send/SECRET-ENDPOINT-TOKEN");
    await saveSubscription(d1, parseSubscriptionInput(body)!, "אנדרואיד · Chrome");
    raw.prepare("UPDATE push_subscriptions SET created_at = '2026-12-20T18:00:00Z', last_success_at = '2026-12-21T08:15:00Z'").run();
    const html = (await render()).html.replace(/ data-astro-cid-\w+/g, "");
    expect(html).toContain("<bdi>אנדרואיד · Chrome</bdi>");
    expect(html).toContain("נוסף <bdi>א׳ 20.12 20:00</bdi>");
    expect(html).toContain("התראה אחרונה נשלחה <bdi>ב׳ 21.12 10:15</bdi>");
    expect(html).toMatch(/הסר<span class="visually-hidden">: אנדרואיד · Chrome<\/span>/);
    expect(html).not.toContain("SECRET-ENDPOINT-TOKEN");
    expect(html).not.toContain(body.keys.p256dh);
  });

  it("הסרת מכשיר → 303 ?removed=1 ומחיקה מהמסד", async () => {
    const r = (await saveSubscription(d1, parseSubscriptionInput(await subJson())!, "x")) as { id: number };
    const { res } = await render("/admin/notifications", form({ intent: "delete", id: String(r.id) }));
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/admin/notifications?removed=1");
    expect(count()).toBe(0);
    const after = await render("/admin/notifications?removed=1");
    expect(after.html).toContain("המכשיר הוסר");
  });

  it("התראת בדיקה בלי מכשירים ובלי מייל → 303 עם התוצאה, והודעה ברורה", async () => {
    const { res } = await render("/admin/notifications", form({ intent: "test" }));
    expect(res.status).toBe(303);
    const loc = res.headers.get("Location")!;
    expect(loc).toBe("/admin/notifications?test=none&n=0&email=not_configured");
    const { html } = await render(loc);
    expect(html).toContain("אין מכשירים רשומים");
    expect(html).toContain("גם מייל הגיבוי עוד לא הוגדר");
  });

  it("התראת בדיקה שנשלחה → הודעת הצלחה עם מספר המכשירים", async () => {
    const { html } = await render("/admin/notifications?test=sent&n=2&email=not_needed");
    expect(html).toContain("התראת הבדיקה נשלחה ל-2 מכשירים.");
  });

  it("intent לא מוכר → 400", async () => {
    const { res, html } = await render("/admin/notifications", form({ intent: "nope" }));
    expect(res.status).toBe(400);
    expect(html).toContain("הבקשה לא תקינה");
  });
});
