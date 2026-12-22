import { beforeAll, describe, expect, it } from "vitest";
import { createTestD1 } from "./helpers/d1";
import {
  constantTimeEqual,
  hashPassword,
  parsePasswordHash,
  PBKDF2_MAX_ITERATIONS,
  verifyPassword,
} from "../src/lib/admin/crypto";
import {
  clearSessionCookie,
  getAuthConfig,
  getSession,
  isAdminPath,
  isPublicAdminPath,
  isSameOrigin,
  LOGIN_RATE_LIMIT,
  login,
  logout,
  readSessionToken,
  retryInText,
  safeNext,
  SESSION_COOKIE,
  SESSION_TTL_SEC,
  sessionCookie,
  type AdminAuthConfig,
} from "../src/lib/admin/auth";

// ערכים מזויפים לבדיקות בלבד
const PASSWORD = "test-only-password-1234";
const SECRET = "test-only-session-secret-not-real-0123456789";
let config: AdminAuthConfig;

beforeAll(async () => {
  config = getAuthConfig({ ADMIN_PASSWORD_HASH: await hashPassword(PASSWORD), ADMIN_SESSION_SECRET: SECRET })!;
});

describe("גיבוב סיסמה", () => {
  it("סיסמה נכונה עוברת, שגויה נכשלת", async () => {
    const h = await hashPassword("abc-123-xyz");
    expect(await verifyPassword("abc-123-xyz", h)).toBe(true);
    expect(await verifyPassword("abc-123-xyZ", h)).toBe(false);
    expect(await verifyPassword("", h)).toBe(false);
  });

  it("כל גיבוב עם salt אחר; הסיסמה לא מופיעה בגיבוב", async () => {
    const [a, b] = [await hashPassword("same"), await hashPassword("same")];
    expect(a).not.toBe(b);
    expect(a).not.toContain("same");
    expect(a).toMatch(/^pbkdf2-sha256\$\d+\$[\w-]+\$[\w-]+$/);
  });

  it("גיבוב פגום או עם יותר מדי איטרציות (מגבלת Workers) נדחה", async () => {
    expect(parsePasswordHash("plain-text-password")).toBeNull();
    expect(parsePasswordHash("pbkdf2-sha256$abc$x$y")).toBeNull();
    const h = await hashPassword("x");
    const tooMany = h.replace(/\$\d+\$/, `$${PBKDF2_MAX_ITERATIONS + 1}$`);
    expect(parsePasswordHash(tooMany)).toBeNull();
    expect(await verifyPassword("x", tooMany)).toBe(false);
  });

  it("השוואה בזמן קבוע: תוצאה נכונה גם באורכים שונים", () => {
    const a = new Uint8Array([1, 2, 3]);
    expect(constantTimeEqual(a, new Uint8Array([1, 2, 3]))).toBe(true);
    expect(constantTimeEqual(a, new Uint8Array([1, 2, 4]))).toBe(false);
    expect(constantTimeEqual(a, new Uint8Array([1, 2]))).toBe(false);
    expect(constantTimeEqual(a, new Uint8Array([1, 2, 3, 0]))).toBe(false);
  });
});

describe("הגדרות מהסביבה", () => {
  it("בלי אחד הסודות, או עם מפתח קצר מדי – ההתחברות סגורה", async () => {
    expect(getAuthConfig({})).toBeNull();
    expect(getAuthConfig({ ADMIN_PASSWORD_HASH: "x" })).toBeNull();
    expect(getAuthConfig({ ADMIN_SESSION_SECRET: SECRET })).toBeNull();
    expect(getAuthConfig({ ADMIN_PASSWORD_HASH: "x", ADMIN_SESSION_SECRET: "short" })).toBeNull();
    const { d1 } = createTestD1();
    expect(await login(d1, null, PASSWORD, "1.1.1.1")).toEqual({ ok: false, reason: "not_configured" });
    expect(await getSession(d1, null, "a".repeat(43))).toBeNull();
  });
});

describe("התחברות, סשן ויציאה", () => {
  it("סיסמה נכונה יוצרת סשן; במסד נשמר רק HMAC של הטוקן", async () => {
    const { d1, raw } = createTestD1();
    const r = await login(d1, config, PASSWORD, "1.1.1.1");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.token.length).toBeGreaterThanOrEqual(43); // 256 ביט ב-base64url
    const rows = raw.prepare("SELECT token_hash FROM admin_sessions").all() as { token_hash: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).not.toContain(r.token);
    expect(await getSession(d1, config, r.token)).not.toBeNull();
  });

  it("סיסמה שגויה – בלי סשן", async () => {
    const { d1, raw } = createTestD1();
    expect(await login(d1, config, "wrong", "1.1.1.1")).toEqual({ ok: false, reason: "invalid" });
    expect(await login(d1, config, "", "1.1.1.1")).toEqual({ ok: false, reason: "invalid" });
    expect(await login(d1, config, PASSWORD + "x".repeat(500), "1.1.1.1")).toEqual({ ok: false, reason: "invalid" });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM admin_sessions").get()).toEqual({ n: 0 });
  });

  it("טוקן מזויף, טוקן אחר או סוד אחר – אין סשן", async () => {
    const { d1 } = createTestD1();
    const r = await login(d1, config, PASSWORD, "1.1.1.1");
    if (!r.ok) throw new Error("login failed");
    expect(await getSession(d1, config, r.token.slice(0, -1) + (r.token.endsWith("A") ? "B" : "A"))).toBeNull();
    expect(await getSession(d1, config, undefined)).toBeNull();
    const rotated = getAuthConfig({ ADMIN_PASSWORD_HASH: config.passwordHash, ADMIN_SESSION_SECRET: SECRET + "-rotated" });
    expect(await getSession(d1, rotated, r.token)).toBeNull(); // החלפת הסוד מנתקת את כולם
  });

  it("סשן פג אחרי 30 יום", async () => {
    const { d1 } = createTestD1();
    const t0 = new Date("2026-12-21T10:00:00Z");
    const r = await login(d1, config, PASSWORD, "1.1.1.1", t0);
    if (!r.ok) throw new Error("login failed");
    const almost = new Date(t0.getTime() + SESSION_TTL_SEC * 1000 - 1000);
    const after = new Date(t0.getTime() + SESSION_TTL_SEC * 1000);
    expect(await getSession(d1, config, r.token, almost)).not.toBeNull();
    expect(await getSession(d1, config, r.token, after)).toBeNull();
  });

  it("יציאה מוחקת את הסשן במסד (גם אם מישהו העתיק את העוגייה)", async () => {
    const { d1 } = createTestD1();
    const a = await login(d1, config, PASSWORD, "1.1.1.1");
    const b = await login(d1, config, PASSWORD, "1.1.1.1");
    if (!a.ok || !b.ok) throw new Error("login failed");
    expect(a.token).not.toBe(b.token);
    await logout(d1, config, a.token);
    expect(await getSession(d1, config, a.token)).toBeNull();
    expect(await getSession(d1, config, b.token)).not.toBeNull(); // מכשיר אחר נשאר מחובר
  });
});

describe("הגבלת קצב על ההתחברות", () => {
  it(`${LOGIN_RATE_LIMIT.limit} ניסיונות ב-15 דקות; הבא נחסם גם עם סיסמה נכונה`, async () => {
    const { d1 } = createTestD1();
    const now = new Date("2026-12-21T10:01:00Z");
    for (let i = 0; i < LOGIN_RATE_LIMIT.limit; i++) {
      expect((await login(d1, config, "wrong", "9.9.9.9", now)).ok).toBe(false);
    }
    const blocked = await login(d1, config, PASSWORD, "9.9.9.9", now);
    expect(blocked).toEqual({ ok: false, reason: "rate_limited", retryAfterSec: 14 * 60 });
    // כתובת אחרת לא מושפעת
    expect((await login(d1, config, PASSWORD, "8.8.8.8", now)).ok).toBe(true);
    // אחרי שהחלון נגמר – שוב אפשר
    expect((await login(d1, config, PASSWORD, "9.9.9.9", new Date("2026-12-21T10:15:00Z"))).ok).toBe(true);
  });

  it("ה-IP לא נשמר כמו שהוא; רישומים בני יותר מ-24 שעות נמחקים", async () => {
    const { d1, raw } = createTestD1();
    await login(d1, config, "wrong", "203.0.113.7", new Date("2026-12-20T08:00:00Z"));
    const buckets = (raw.prepare("SELECT bucket FROM rate_limits").all() as { bucket: string }[]).map((r) => r.bucket);
    expect(buckets.join()).not.toContain("203.0.113.7");
    await login(d1, config, PASSWORD, "203.0.113.7", new Date("2026-12-21T09:00:00Z"));
    const windows = raw.prepare("SELECT window_start FROM rate_limits ORDER BY window_start").all();
    expect(windows).toEqual([{ window_start: "2026-12-21T09:00:00Z" }]);
  });
});

describe("ניקוי רישומי הגבלה (פרטיות: 24 שעות)", () => {
  it("רץ גם בניסיון עם סיסמה שגויה, ולא רק אחרי התחברות מוצלחת", async () => {
    const { d1, raw } = createTestD1();
    await login(d1, config, "wrong", "203.0.113.9", new Date("2026-12-01T08:00:00Z"));
    expect(raw.prepare("SELECT COUNT(*) AS n FROM rate_limits").get()).toEqual({ n: 1 });
    const r = await login(d1, config, "still-wrong", "198.51.100.1", new Date("2026-12-02T08:00:01Z"));
    expect(r).toEqual({ ok: false, reason: "invalid" });
    expect(raw.prepare("SELECT window_start FROM rate_limits").all()).toEqual([{ window_start: "2026-12-02T08:00:00Z" }]);
  });

  it("רץ גם כשהניסיון נחסם בהגבלה", async () => {
    const { d1, raw } = createTestD1();
    raw.prepare("INSERT INTO rate_limits (bucket, window_start, count) VALUES ('old', '2026-11-01T00:00:00Z', 3)").run();
    const now = new Date("2026-12-21T10:01:00Z");
    for (let i = 0; i <= LOGIN_RATE_LIMIT.limit; i++) await login(d1, config, "wrong", "9.9.9.9", now);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM rate_limits WHERE bucket = 'old'").get()).toEqual({ n: 0 });
  });
});

describe("הודעת ההמתנה בעברית", () => {
  it("דקה / שתי דקות / N דקות", () => {
    expect(retryInText(30)).toBe("בעוד דקה");
    expect(retryInText(60)).toBe("בעוד דקה");
    expect(retryInText(61)).toBe("בעוד שתי דקות");
    expect(retryInText(534)).toBe("בעוד 9 דקות");
  });
});

describe("עוגיית הסשן", () => {
  it("HttpOnly, Secure, SameSite=Lax, __Host-, Path=/", () => {
    const c = sessionCookie("tok");
    expect(c.startsWith(`${SESSION_COOKIE}=tok;`)).toBe(true);
    expect(SESSION_COOKIE.startsWith("__Host-")).toBe(true);
    for (const attr of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", `Max-Age=${SESSION_TTL_SEC}`]) expect(c).toContain(attr);
    expect(c).not.toMatch(/Domain=/i);
    expect(clearSessionCookie()).toContain("Max-Age=0");
  });

  it("קריאת הטוקן מכותרת Cookie", () => {
    expect(readSessionToken(`a=1; ${SESSION_COOKIE}=abc-def_1; b=2`)).toBe("abc-def_1");
    expect(readSessionToken("a=1")).toBeUndefined();
    expect(readSessionToken(null)).toBeUndefined();
  });
});

describe("נתיבים והפניות", () => {
  it("אילו נתיבים מוגנים", () => {
    for (const p of ["/admin", "/admin/", "/admin/services", "/admin/logout", "/api/admin/x"]) expect(isAdminPath(p), p).toBe(true);
    for (const p of ["/", "/administrator", "/book", "/api/health", "/my/admin"]) expect(isAdminPath(p), p).toBe(false);
    expect(isPublicAdminPath("/admin/login")).toBe(true);
    expect(isPublicAdminPath("/admin/services")).toBe(false);
  });

  it("next רק לנתיב פנימי תחת /admin (בלי open redirect)", () => {
    expect(safeNext("/admin/services")).toBe("/admin/services");
    expect(safeNext(null)).toBe("/admin");
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "/admin/../x",
      "/\\evil",
      "/book",
      "/admin/login",
      "/admin/login?next=/admin/x",
      "/admin//evil.example",
      "/admin/%2e%2e/x",
      "https://evil.example/admin?x=1",
      "/book?next=/admin",
    ])
      expect(safeNext(bad), bad).toBe("/admin");
  });

  it("next שומר את ה-query string (רק תחת /admin), בלי # ועם קידוד תקין", () => {
    expect(safeNext("/admin?x=1")).toBe("/admin?x=1");
    expect(safeNext("/admin/appointments?week=2027-01-04&view=day")).toBe("/admin/appointments?week=2027-01-04&view=day");
    expect(safeNext("/admin/appointments?q=a b#frag")).toBe("/admin/appointments?q=a+b");
    expect(safeNext("/admin/appointments?")).toBe("/admin/appointments");
    // ה-query לא יכול להפוך את היעד לכתובת חיצונית
    expect(safeNext("/admin/x?//evil.example")).toBe("/admin/x?%2F%2Fevil.example=");
  });

  it("CSRF: POST רק מאותו מקור", () => {
    const url = new URL("https://site.example/admin/services");
    const req = (origin?: string) => new Request(url, { method: "POST", headers: origin ? { Origin: origin } : {} });
    expect(isSameOrigin(req("https://site.example"), url)).toBe(true);
    expect(isSameOrigin(req("https://evil.example"), url)).toBe(false);
    expect(isSameOrigin(req(), url)).toBe(false);
  });
});

describe("כלי הגיבוב והערכים לפיתוח מקומי", () => {
  it("הגיבוב ב-.dev.vars.example (מזויף, לפיתוח בלבד) תואם לסיסמת הפיתוח ולפורמט של הקוד", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const text = readFileSync(join(import.meta.dirname, "..", ".dev.vars.example"), "utf-8");
    const hash = text.match(/^ADMIN_PASSWORD_HASH='([^']+)'/m)?.[1];
    const secret = text.match(/^ADMIN_SESSION_SECRET='([^']+)'/m)?.[1];
    expect(hash).toBeTruthy();
    expect(secret).toMatch(/^dev-only-fake/);
    expect(await verifyPassword("dev-admin-password", hash!)).toBe(true);
  });

  it("הסקריפט scripts/admin-password-hash.mjs מייצר גיבוב שהקוד מאמת", async () => {
    const { execFileSync } = await import("node:child_process");
    const { join } = await import("node:path");
    const script = join(import.meta.dirname, "..", "scripts", "admin-password-hash.mjs");
    const out = execFileSync(process.execPath, [script, "--generate"], { encoding: "utf-8" });
    const password = out.match(/^password: (.+)$/m)?.[1];
    const hash = out.match(/^ADMIN_PASSWORD_HASH: (.+)$/m)?.[1];
    expect(password).toMatch(/^[\w]{5}(-[\w]{5}){3}$/);
    expect(await verifyPassword(password!, hash!)).toBe(true);
    expect(await verifyPassword(password! + "x", hash!)).toBe(false);
  });
});
