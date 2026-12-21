/**
 * F6 – ניהול המכשירים שרשומים להתראות (טבלת push_subscriptions).
 * ה-endpoint של מנוי הוא מידע רגיש (מי שמחזיק אותו יחד עם המפתחות יכול לשלוח התראות למכשיר),
 * לכן: נגיש רק מאזור הניהול, לא מוצג במלואו בממשק ולא נכתב ללוג.
 */
import { formatLocalTime, formatShortDate, localDateOf } from "../time";
import { isAllowedEndpoint, isValidKeys } from "./webpush";

/** כמה מכשירים מותר לרשום. מספר קטן: ספר אחד, טלפון + אולי מחשב/טאבלט. */
export const MAX_SUBSCRIPTIONS = 10;

export interface SubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface DeviceRow {
  id: number;
  label: string | null;
  createdAt: string;
  lastSuccessAt: string | null;
}

/** מפרק את PushSubscription.toJSON() שהדפדפן שולח. null = לא תקין. */
export function parseSubscriptionInput(body: unknown): SubscriptionInput | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof b.endpoint !== "string" || !isAllowedEndpoint(b.endpoint)) return null;
  const keys = b.keys && typeof b.keys === "object" ? b.keys : null;
  const p256dh = typeof keys?.p256dh === "string" ? keys.p256dh : "";
  const auth = typeof keys?.auth === "string" ? keys.auth : "";
  if (!isValidKeys({ p256dh, auth })) return null;
  return { endpoint: b.endpoint, p256dh, auth };
}

/** שם קריא למכשיר, מתוך ה-User-Agent. בלי לשמור את ה-UA עצמו. */
export function deviceLabel(ua: string | null | undefined): string {
  const s = ua ?? "";
  const device = /iPhone/.test(s)
    ? "אייפון"
    : /iPad/.test(s) || (/Macintosh/.test(s) && /Mobile\//.test(s))
      ? "אייפד"
      : /Android/.test(s)
        ? "אנדרואיד"
        : /Windows/.test(s)
          ? "מחשב Windows"
          : /Macintosh|Mac OS X/.test(s)
            ? "מק"
            : /Linux/.test(s)
              ? "מחשב Linux"
              : "מכשיר";
  const browser = /Edg\//.test(s)
    ? "Edge"
    : /SamsungBrowser\//.test(s)
      ? "Samsung Internet"
      : /Firefox\/|FxiOS\//.test(s)
        ? "Firefox"
        : /Chrome\/|CriOS\//.test(s)
          ? "Chrome"
          : /Safari\//.test(s)
            ? "Safari"
            : "";
  return browser ? `${device} · ${browser}` : device;
}

/** "ב׳ 21.12 10:15" בשעון ישראל, מתאריך ISO ב-UTC מהמסד. */
export function deviceDateText(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${formatShortDate(localDateOf(d))} ${formatLocalTime(d)}`;
}

export type SaveResult = { ok: true; id: number; created: boolean } | { ok: false; reason: "limit" };

/**
 * שומר מנוי. אותו endpoint שוב (רישום חוזר מאותו מכשיר) → מעדכן את המפתחות, לא כפילות
 * (endpoint הוא UNIQUE במסד). מנוי חדש מעבר ל-MAX_SUBSCRIPTIONS נדחה.
 */
export async function saveSubscription(db: D1Database, input: SubscriptionInput, label: string): Promise<SaveResult> {
  const existing = await db
    .prepare("SELECT id FROM push_subscriptions WHERE endpoint = ?")
    .bind(input.endpoint)
    .first<{ id: number }>();
  if (existing) {
    await db
      .prepare("UPDATE push_subscriptions SET p256dh = ?, auth = ?, label = ? WHERE id = ?")
      .bind(input.p256dh, input.auth, label, existing.id)
      .run();
    return { ok: true, id: existing.id, created: false };
  }
  // הוספה אטומית: רק אם עוד לא הגענו למגבלה. ON CONFLICT – אם בקשה מקבילה הכניסה את אותו endpoint.
  const row = await db
    .prepare(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, label)
       SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM push_subscriptions) < ?
       ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label
       RETURNING id`,
    )
    .bind(input.endpoint, input.p256dh, input.auth, label, MAX_SUBSCRIPTIONS)
    .first<{ id: number }>();
  if (!row) return { ok: false, reason: "limit" };
  return { ok: true, id: row.id, created: true };
}

export async function listDevices(db: D1Database): Promise<DeviceRow[]> {
  const { results } = await db
    .prepare("SELECT id, label, created_at, last_success_at FROM push_subscriptions ORDER BY id")
    .all<{ id: number; label: string | null; created_at: string; last_success_at: string | null }>();
  return results.map((r) => ({ id: r.id, label: r.label, createdAt: r.created_at, lastSuccessAt: r.last_success_at }));
}

export async function deleteDevice(db: D1Database, id: number): Promise<boolean> {
  const r = await db.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(id).run();
  return (r.meta?.changes ?? 0) > 0;
}

/** מחיקה לפי endpoint – כשהמכשיר עצמו מבטל את ההרשמה (כפתור "כבה במכשיר הזה"). */
export async function deleteByEndpoint(db: D1Database, endpoint: string): Promise<boolean> {
  const r = await db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
  return (r.meta?.changes ?? 0) > 0;
}

/** ה-id של המנוי של המכשיר הנוכחי (כדי לסמן "המכשיר הזה" ברשימה). */
export async function idForEndpoint(db: D1Database, endpoint: string): Promise<number | null> {
  const r = await db.prepare("SELECT id FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).first<{ id: number }>();
  return r?.id ?? null;
}

export type ApiResult = { status: number; body: Record<string, unknown> };

/**
 * הלוגיקה של POST/DELETE /api/admin/push-subscriptions (בנפרד מהנתיב, כדי לבדוק אותה).
 * האימות וה-CSRF (Origin) נבדקים ב-middleware לפני שמגיעים לכאן.
 */
export async function handleSubscriptionApi(db: D1Database, request: Request): Promise<ApiResult> {
  const method = request.method.toUpperCase();
  if (method !== "POST" && method !== "DELETE") return { status: 405, body: { error: "method_not_allowed" } };
  // רק JSON: טופס HTML ממקור אחר לא יכול לשלוח Content-Type כזה בלי preflight (שכבת הגנה נוספת)
  if (!(request.headers.get("Content-Type") ?? "").toLowerCase().startsWith("application/json"))
    return { status: 415, body: { error: "unsupported_media_type" } };
  const text = await request.text().catch(() => "");
  if (text.length > 4096) return { status: 413, body: { error: "too_large" } };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { status: 400, body: { error: "invalid_json" } };
  }

  if (method === "DELETE") {
    const endpoint = (json as { endpoint?: unknown })?.endpoint;
    if (typeof endpoint !== "string" || !isAllowedEndpoint(endpoint)) return { status: 400, body: { error: "invalid_subscription" } };
    const removed = await deleteByEndpoint(db, endpoint);
    return { status: 200, body: { ok: true, removed } };
  }

  const input = parseSubscriptionInput(json);
  if (!input) return { status: 400, body: { error: "invalid_subscription" } };
  const saved = await saveSubscription(db, input, deviceLabel(request.headers.get("User-Agent")));
  if (!saved.ok) return { status: 409, body: { error: "limit", max: MAX_SUBSCRIPTIONS } };
  return { status: saved.created ? 201 : 200, body: { ok: true, id: saved.id } };
}
