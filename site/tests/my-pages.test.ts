/**
 * F10a דרך העמודים: /my/<קוד>, /my/t/<id>, /my, הפס בדף הבית (island) ובעמוד ההזמנה.
 * "עכשיו": ב׳ 21.12.2026 08:00 בישראל. שעות: א׳–ה׳ 08:00–13:00.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { createTestD1 } from "./helpers/d1";
import { toIsoUtc, zonedToUtc } from "../src/lib/time";
import { DEVICE_COOKIE, generateDeviceToken, generateManageCode, hashManageCode, MANAGE_CODE_RATE_LIMIT } from "../src/lib/manage-code";
import { linkDevice } from "../src/lib/manage";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("cloudflare:workers", () => ({
  env: {
    get DB() {
      return holder.db;
    },
    NOTIFY_MODE: "mock",
    ADMIN_SESSION_SECRET: "test-secret-test-secret-test-secret-123",
  },
}));

const NOW = zonedToUtc("2026-12-21", 8 * 60);
const ORIGIN = "http://localhost";
let raw: ReturnType<typeof createTestD1>["raw"];
let d1: D1Database;
let logs: string[];

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});
beforeEach(() => {
  const t = createTestD1();
  holder.db = t.d1;
  d1 = t.d1;
  raw = t.raw;
  for (const wd of [0, 1, 2, 3, 4]) raw.prepare("INSERT INTO weekly_hours (weekday, start_min, end_min) VALUES (?, 480, 780)").run(wd);
  logs = [];
  for (const m of ["log", "warn", "error", "info"] as const)
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
      logs.push(a.map(String).join(" "));
    });
});

const strip = (html: string) => html.replace(/ data-astro-cid-\w+/g, "");
const main = (html: string) => strip(html.slice(html.indexOf("<main"), html.indexOf("</main>")));

async function seed(date: string, min: number, opts: { status?: string; name?: string; dur?: number } = {}) {
  const code = generateManageCode();
  const s = zonedToUtc(date, min);
  const e = new Date(s.getTime() + (opts.dur ?? 30) * 60000);
  const id = Number(
    raw
      .prepare(
        `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, status, manage_code_hash)
         VALUES (1, 'רק שיער', ?, ?, '+972527654321', ?, ?, ?, ?)`,
      )
      .run(opts.dur ?? 30, opts.name ?? "דנה כהן", toIsoUtc(s), toIsoUtc(e), opts.status ?? "booked", await hashManageCode(code)).lastInsertRowid,
  );
  return { code, id };
}

type Init = { method?: string; body?: Record<string, string>; cookie?: string; ip?: string; origin?: string | null; ua?: string };
function req(path: string, init: Init = {}) {
  const headers: Record<string, string> = { "CF-Connecting-IP": init.ip ?? "198.51.100.1" };
  if (init.cookie) headers.Cookie = init.cookie;
  if (init.ua) headers["User-Agent"] = init.ua;
  if (init.method === "POST") {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    if (init.origin !== null) headers.Origin = init.origin ?? ORIGIN;
  }
  return new Request(`${ORIGIN}${path}`, { method: init.method ?? "GET", headers, body: init.body ? new URLSearchParams(init.body).toString() : undefined });
}

async function page(kind: "code" | "device" | "list", path: string, params: Record<string, string>, init: Init = {}) {
  const mod =
    kind === "code"
      ? await import("../src/pages/my/[code].astro")
      : kind === "device"
        ? await import("../src/pages/my/t/[id].astro")
        : await import("../src/pages/my/index.astro");
  const c = await AstroContainer.create();
  const res = await c.renderToResponse(mod.default, { request: req(path, init), params });
  const html = await res.text();
  return { res, html, main: main(html) };
}
const my = (code: string, q = "", init: Init = {}) => page("code", `/my/${code}${q}`, { code }, init);
const cookieOf = (res: Response) => /__Host-kt_device=([A-Za-z0-9_-]*)/.exec(res.headers.get("set-cookie") ?? "")?.[1];
const outbox = () => raw.prepare("SELECT channel, recipient, body, provider FROM notification_outbox ORDER BY id").all() as Record<string, string>[];
const status = (id: number) => (raw.prepare("SELECT status FROM appointments WHERE id = ?").get(id) as { status: string }).status;

describe("/my/<קוד> – צפייה", () => {
  it("תור עתידי: סוג, יום, שעה, כתובת, 'שנה תור' ו'בטל תור', שמירה ביומן; בלי שם ובלי טלפון; כותרות פרטיות", async () => {
    const { code } = await seed("2026-12-22", 10 * 60 + 15, { dur: 45 });
    const { res, main: m } = await my(code);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    // לא no-referrer: איתו הדפדפן שולח "Origin: null" בטפסי הביטול/שינוי, ובדיקת ה-CSRF חוסמת אותם
    expect(res.headers.get("referrer-policy")).toBe("same-origin");
    expect(m).toContain("<bdi>רק שיער</bdi> · 45 דקות");
    expect(m).toContain("יום שלישי 22 בדצמבר");
    expect(m).toContain('<bdi dir="ltr">10:15–11:00</bdi>');
    expect(m).toContain("הרב קוק 6, טבריה");
    expect(m).toContain(`href="/my/${code}?action=change"`);
    expect(m).toContain(`href="/my/${code}?action=cancel"`);
    expect(m).toContain("calendar.google.com");
    expect(m).toContain(`href="/book/calendar.ics?code=${code}"`);
    expect(m).not.toContain("דנה");
    expect(m).not.toContain("7654321");
  });

  it("פתיחת הקישור מקשרת את המכשיר (עוגייה חדשה או קיימת) – והמכשיר מזוהה אחר כך", async () => {
    const { code, id } = await seed("2026-12-22", 10 * 60);
    const first = await my(code);
    const token = cookieOf(first.res)!;
    expect(first.res.headers.get("set-cookie")).toMatch(/HttpOnly; Secure; SameSite=Lax; Max-Age=2592000/);
    expect(token).toHaveLength(43);
    const existing = generateDeviceToken();
    const second = await my(code, "", { cookie: `${DEVICE_COOKIE}=${existing}` });
    expect(cookieOf(second.res)).toBe(existing);
    const dev = await page("device", `/my/t/${id}`, { id: String(id) }, { cookie: `${DEVICE_COOKIE}=${token}` });
    expect(dev.res.status).toBe(200);
    expect(dev.main).toContain("<bdi>דנה כהן</bdi>"); // ממכשיר מזוהה – עם השם
  });

  it("קוד לא קיים / לא תקין: 'התור לא נמצא' + 'קבע תור', בלי מידע; אחרי 20 בדקה – 429 גם לקוד נכון", async () => {
    const { code } = await seed("2026-12-22", 10 * 60);
    const nf = await my(generateManageCode(), "", { ip: "192.0.2.50" });
    expect(nf.res.status).toBe(404);
    expect(nf.main).toContain("התור לא נמצא");
    expect(nf.main).toContain('href="/book"');
    expect(nf.res.headers.get("cache-control")).toBe("private, no-store");
    for (let i = 1; i < MANAGE_CODE_RATE_LIMIT.limit; i++) await my("x".repeat(22), "", { ip: "192.0.2.50" });
    const blocked = await my(code, "", { ip: "192.0.2.50" });
    expect(blocked.res.status).toBe(429);
    expect(blocked.res.headers.get("retry-after")).toBeTruthy();
    expect(blocked.main).not.toContain("רק שיער");
  });

  it("פחות משעתיים: הכפתורים מושבתים + הודעה; בקשה ישירה לבטל נדחית והתור לא משתנה", async () => {
    const { code, id } = await seed("2026-12-21", 10 * 60); // בדיוק שעתיים
    const { main: m } = await my(code);
    expect(m).toMatch(/<button class="btn btn--danger" type="button" disabled/);
    expect(m).toContain("אפשר לשנות או לבטל עד שעתיים לפני התור. לשינוי עכשיו, התקשר למספרה. הכתובת: הרב קוק 6, טבריה.");
    expect(m).not.toContain("?action=cancel");
    const asked = await my(code, "?action=cancel");
    expect(asked.main).not.toContain("כן, בטל את התור");
    expect(asked.main).toContain("הכתובת: הרב קוק 6, טבריה"); // אין עדיין טלפון למספרה
    const post = await my(code, "", { method: "POST", body: { intent: "cancel" } });
    expect(post.res.status).toBe(409);
    expect(status(id)).toBe("booked");
  });

  it("תור שעבר: פרטים בלי כפתורים ובלי יומן", async () => {
    const { code } = await seed("2026-12-20", 10 * 60);
    const { main: m } = await my(code);
    expect(m).toContain("התור כבר עבר");
    expect(m).not.toContain("?action=");
    expect(m).not.toContain("calendar.ics");
  });
});

describe("/my/<קוד> – יומן לפי טלפון (F5, החלטת הבעלים 22.12.2026)", () => {
  it("אנדרואיד: 'שמור ביומן גוגל' הוא intent לאפליקציה עם חזרה לדפדפן", async () => {
    const { code } = await seed("2026-12-22", 10 * 60);
    const { main: m } = await my(code, "", { ua: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" });
    expect(m).toMatch(/<a class="btn" href="intent:\/\/calendar\.google\.com\/calendar\/render\?[^"]*#Intent;scheme=https;package=com\.google\.android\.calendar;S\.browser_fallback_url=https%3A%2F%2Fcalendar\.google\.com[^"]*;end"/);
  });

  it("אייפון: 'הוסף ליומן' ראשון וראשי + ההסבר; גוגל משני", async () => {
    const { code } = await seed("2026-12-22", 10 * 60);
    const { main: m } = await my(code, "", { ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" });
    const ics = m.indexOf(`<a class="btn" href="/book/calendar.ics?code=${code}"`);
    const google = m.indexOf('<a class="btn btn--ghost" href="https://calendar.google.com');
    expect(ics).toBeGreaterThan(-1);
    expect(google).toBeGreaterThan(ics);
    expect(m).toContain("הוסף ליומן");
    expect(m).toContain("ביומן של האייפון אפשר לבחור את יומן הגוגל שלך.");
  });
});

describe("/my/<קוד> – ביטול", () => {
  it("שאלת אישור עם יום ושעה; 'חזור' לא משנה כלום", async () => {
    const { code, id } = await seed("2026-12-22", 10 * 60);
    const { main: m } = await my(code, "?action=cancel");
    expect(m).toContain("לבטל את התור ביום שלישי ב-10:00?");
    expect(m).toContain("כן, בטל את התור");
    expect(m).toContain(`<a class="btn btn--ghost" href="/my/${code}">`);
    expect(status(id)).toBe("booked");
  });

  it("אישור → 303 → 'התור בוטל', קבע תור חדש, קובץ ביטול ליומן; התראה 'תור בוטל' לספר; אין SMS ללקוח", async () => {
    const { code, id } = await seed("2026-12-22", 10 * 60);
    const post = await my(code, "", { method: "POST", body: { intent: "cancel" } });
    expect(post.res.status).toBe(303);
    expect(post.res.headers.get("location")).toBe(`/my/${code}?done=cancelled`);
    expect(status(id)).toBe("cancelled_by_customer");
    const done = await my(code, "?done=cancelled");
    expect(done.main).toContain("התור בוטל");
    expect(done.main).toContain('href="/book"');
    expect(done.main).toContain("הורד קובץ ביטול ליומן");
    expect(done.main).toContain("אם שמרת את התור ביומן גוגל, מחק אותו.");
    expect(done.main).not.toContain("calendar.google.com");
    await vi.waitFor(() => expect(outbox().length).toBeGreaterThan(0));
    const rows = outbox();
    expect(rows.filter((r) => r.channel === "sms")).toHaveLength(0);
    expect(rows.map((r) => r.body)).toContain(`cancelled:appointment:${id}`);
    // פתיחה חוזרת
    const again = await my(code);
    expect(again.main).toContain("התור הזה בוטל");
    // שליחה חוזרת – בלי התראה נוספת
    const n = outbox().length;
    expect((await my(code, "", { method: "POST", body: { intent: "cancel" } })).res.status).toBe(303);
    await new Promise((r) => setTimeout(r, 20));
    expect(outbox()).toHaveLength(n);
  });

  it("תור שהמספרה ביטלה: 'התור בוטל על ידי המספרה' + קבע תור חדש", async () => {
    const { code } = await seed("2026-12-22", 10 * 60, { status: "cancelled_by_shop" });
    const { main: m } = await my(code);
    expect(m).toContain("התור בוטל על ידי המספרה");
    expect(m).toContain('href="/book"');
  });

  it("CSRF: POST בלי Origin או ממקור אחר → 403, התור לא משתנה", async () => {
    const { code, id } = await seed("2026-12-22", 10 * 60);
    for (const origin of [null, "https://evil.example"]) {
      const r = await my(code, "", { method: "POST", body: { intent: "cancel" }, origin });
      expect(r.res.status).toBe(403);
    }
    expect(status(id)).toBe("booked");
  });
});

describe("/my/<קוד> – שינוי", () => {
  it("בחירת יום ושעה: השעה הנוכחית לא מוצגת; שעה חדשה → 303, אותו קישור, SMS ללקוח בפורמט F4, התראה 'תור שונה'", async () => {
    const { code, id } = await seed("2026-12-22", 10 * 60);
    const pick = await my(code, "?action=change&day=2026-12-22");
    expect(pick.main).toContain("לאיזו שעה להעביר?");
    expect(pick.main).toContain('value="10:15"');
    expect(pick.main).not.toContain('value="10:00"');
    const post = await my(code, "", { method: "POST", body: { intent: "change", day: "2026-12-22", time: "10:15" } });
    expect(post.res.status).toBe(303);
    expect(post.res.headers.get("location")).toBe(`/my/${code}?done=changed`);
    const done = await my(code, "?done=changed");
    expect(done.res.status).toBe(200); // אותו קישור עדיין עובד
    expect(done.main).toContain("התור הועבר לשעה החדשה.");
    expect(done.main).toContain('<bdi dir="ltr">10:15–10:45</bdi>');
    expect(done.main).toContain("אם שמרת את התור הקודם ביומן, מחק אותו.");
    expect(done.main).toContain("שמור ביומן גוגל");
    await vi.waitFor(() => expect(outbox().filter((r) => r.channel === "sms")).toHaveLength(1));
    expect(outbox().find((r) => r.channel === "sms")).toMatchObject({
      recipient: "+972527654321",
      body: `התור שלך אצל קובי טולדנו עיצוב שיער: יום שלישי 22.12 ב-10:15. לשינוי או ביטול: ${ORIGIN}/my/${code}`,
    });
    await vi.waitFor(() => expect(outbox().map((r) => r.body)).toContain(`changed:appointment:${id}`));
  });

  it("השעה נתפסה: 'השעה כבר נתפסה, בחר שעה אחרת', התור הישן נשאר, ומוצגת שוב הבחירה", async () => {
    const { code, id } = await seed("2026-12-22", 10 * 60);
    await seed("2026-12-22", 11 * 60, { name: "אחר" });
    const r = await my(code, "", { method: "POST", body: { intent: "change", day: "2026-12-22", time: "11:00" } });
    expect(r.res.status).toBe(422);
    expect(r.main).toContain("השעה כבר נתפסה, בחר שעה אחרת");
    expect(r.main).not.toContain("השעה שבחרת כבר לא פנויה");
    expect((raw.prepare("SELECT starts_at FROM appointments WHERE id = ?").get(id) as { starts_at: string }).starts_at).toBe(toIsoUtc(zonedToUtc("2026-12-22", 600)));
    expect(r.main).toContain("אשר את השעה החדשה");
    expect(outbox()).toHaveLength(0);
  });

  it("שליחה כפולה בלי JS אחרי שינוי שהצליח: 303 ל-'התור כבר בשעה הזו', בלי שגיאה, בלי SMS נוסף", async () => {
    const { code } = await seed("2026-12-22", 10 * 60);
    const body = { intent: "change", day: "2026-12-22", time: "11:00" };
    expect((await my(code, "", { method: "POST", body })).res.headers.get("location")).toBe(`/my/${code}?done=changed`);
    await vi.waitFor(() => expect(outbox().filter((r) => r.channel === "sms")).toHaveLength(1));
    const again = await my(code, "", { method: "POST", body });
    expect(again.res.status).toBe(303);
    expect(again.res.headers.get("location")).toBe(`/my/${code}?done=same`);
    const shown = await my(code, "?done=same");
    expect(shown.main).toContain("התור כבר בשעה הזו.");
    expect(shown.main).not.toContain('class="msg msg--error"');
    await new Promise((r) => setTimeout(r, 20));
    expect(outbox().filter((r) => r.channel === "sms")).toHaveLength(1);
  });

  it("שינוי בלי שעה: 'בחר שעה חדשה מהרשימה', בלי שינוי", async () => {
    const { code } = await seed("2026-12-22", 10 * 60);
    const r = await my(code, "", { method: "POST", body: { intent: "change", day: "2026-12-22" } });
    expect(r.res.status).toBe(422);
    expect(r.main).toContain("בחר שעה חדשה מהרשימה.");
  });

  it("?day= של יום סגור: היום הפנוי הקרוב ממנו + הודעה (כמו F3); יום לא תקין – הראשון, בלי הודעה", async () => {
    const { code } = await seed("2026-12-22", 10 * 60);
    // ו׳ 25.12 סגור → הקרוב ממנו והלאה: א׳ 27.12
    const closed = await my(code, "?action=change&day=2026-12-25");
    expect(closed.main).toContain("אין שעות פנויות ביום שישי 25 בדצמבר. היום הפנוי הקרוב: יום ראשון 27 בדצמבר.");
    expect(closed.main).toMatch(/value="2026-12-27"[^>]*checked/);
    const bad = await my(code, "?action=change&day=xyz");
    expect(bad.main).not.toContain("היום הפנוי הקרוב");
    expect(bad.main).toMatch(/value="2026-12-21"[^>]*checked/);
  });

  it("פחות משעתיים: שינוי ישיר נדחה (409)", async () => {
    const { code, id } = await seed("2026-12-21", 9 * 60 + 30);
    const r = await my(code, "", { method: "POST", body: { intent: "change", day: "2026-12-22", time: "11:00" } });
    expect(r.res.status).toBe(409);
    expect(r.main).toContain("אפשר לשנות או לבטל עד שעתיים לפני התור");
    expect((raw.prepare("SELECT starts_at FROM appointments WHERE id = ?").get(id) as { starts_at: string }).starts_at).toBe(toIsoUtc(zonedToUtc("2026-12-21", 570)));
  });
});

describe("מכשיר מזוהה: /my/t/<id>, /my, והפס", () => {
  it("/my/t/<id> בלי עוגייה, עם עוגייה אחרת, או לתור שלא מקושר → 404 'התור לא נמצא'", async () => {
    const { id } = await seed("2026-12-22", 10 * 60);
    const other = await seed("2026-12-23", 10 * 60);
    const token = generateDeviceToken();
    await linkDevice(d1, token, other.id, NOW);
    for (const cookie of [undefined, `${DEVICE_COOKIE}=${generateDeviceToken()}`, `${DEVICE_COOKIE}=${token}`]) {
      const r = await page("device", `/my/t/${id}`, { id: String(id) }, { cookie });
      expect(r.res.status).toBe(404);
      expect(r.main).not.toContain("רק שיער");
    }
  });

  it("ביטול ממכשיר מזוהה, אותם כללים; הקישור ב-ics הוא 'התורים שלי'", async () => {
    const { id } = await seed("2026-12-22", 10 * 60);
    const token = generateDeviceToken();
    await linkDevice(d1, token, id, NOW);
    const cookie = `${DEVICE_COOKIE}=${token}`;
    const view = await page("device", `/my/t/${id}`, { id: String(id) }, { cookie });
    expect(view.main).toContain(`href="/book/calendar.ics?id=${id}"`);
    const r = await page("device", `/my/t/${id}`, { id: String(id) }, { cookie, method: "POST", body: { intent: "cancel" } });
    expect(r.res.status).toBe(303);
    expect(r.res.headers.get("location")).toBe(`/my/t/${id}?done=cancelled`);
    expect(status(id)).toBe("cancelled_by_customer");
  });

  it("/my: רשימה לפי סדר עם השמות, שנה/בטל; חסום לתור קרוב; 'הסתר מהמכשיר הזה' מוחק עוגייה וקשר", async () => {
    const token = generateDeviceToken();
    const cookie = `${DEVICE_COOKIE}=${token}`;
    const a = await seed("2026-12-23", 9 * 60, { name: "אבא" });
    const b = await seed("2026-12-21", 9 * 60, { name: "ילד" }); // שעה מעכשיו – חסום
    const c = await seed("2026-12-24", 9 * 60, { status: "cancelled_by_customer", name: "מבוטל" });
    for (const x of [a, b, c]) await linkDevice(d1, token, x.id, NOW);
    const list = await page("list", "/my", {}, { cookie });
    expect(list.res.headers.get("cache-control")).toBe("private, no-store");
    expect(list.res.headers.get("referrer-policy")).toBe("same-origin");
    expect(list.main.indexOf("ילד")).toBeLessThan(list.main.indexOf("אבא"));
    expect(list.main).not.toContain("מבוטל");
    expect(list.main).toContain(`href="/my/t/${a.id}?action=cancel"`);
    expect(list.main).not.toContain(`href="/my/t/${b.id}?action=cancel"`);
    expect(list.main).toContain("הסתר מהמכשיר הזה");
    const forget = await page("list", "/my", {}, { cookie, method: "POST", body: { intent: "forget" } });
    expect(forget.res.status).toBe(303);
    expect(forget.res.headers.get("set-cookie")).toMatch(/__Host-kt_device=; .*Max-Age=0/);
    expect((raw.prepare("SELECT COUNT(*) AS n FROM devices").get() as { n: number }).n).toBe(0);
    expect(status(a.id)).toBe("booked");
    const after = await page("list", "/my", {}, { cookie });
    expect(after.main).toContain("המכשיר הזה לא מכיר תור שלך");
    // CSRF
    expect((await page("list", "/my", {}, { cookie, method: "POST", body: { intent: "forget" }, origin: "https://evil.example" })).res.status).toBe(403);
  });

  it("/my בלי עוגייה (OTP כבוי): הסבר על הקישור האישי, ואחרת – להתקשר", async () => {
    const r = await page("list", "/my", {});
    expect(r.main).toContain("פתח את הקישור האישי");
    expect(r.main).toContain("התקשר למספרה");
    expect(r.html).not.toContain('class="dock"');
  });

  it("הפס בדף הבית (island): רק למכשיר מזוהה עם תור עתידי; private, no-store; שנה/בטל לתור אחד, 'כל התורים' לכמה", async () => {
    const { default: Island } = await import("../src/components/manage/AppointmentBannerIsland.astro");
    const c = await AstroContainer.create();
    const render = async (cookie?: string) => {
      const res = await c.renderToResponse(Island, { request: req("/_server-islands/x", { cookie }), partial: true });
      return { res, html: strip(await res.text()) };
    };
    const none = await render();
    expect(none.html).not.toContain("appt-banner");
    expect(none.res.headers.get("cache-control")).toBe("private, no-store");
    expect((await render(`${DEVICE_COOKIE}=${generateDeviceToken()}`)).html).not.toContain("appt-banner");

    const token = generateDeviceToken();
    const a = await seed("2026-12-23", 10 * 60 + 30);
    await linkDevice(d1, token, a.id, NOW);
    const one = await render(`${DEVICE_COOKIE}=${token}`);
    expect(one.html).toContain("יש לך תור ביום ד׳ 23.12 ב-10:30");
    expect(one.html).toContain(`href="/my/t/${a.id}?action=change"`);
    expect(one.html).toContain(`href="/my/t/${a.id}?action=cancel"`);
    expect(one.html).toContain("appt-banner--floating");
    expect(one.res.headers.get("set-cookie")).toContain(token); // מתחדשת בשימוש

    const b = await seed("2026-12-24", 9 * 60);
    await linkDevice(d1, token, b.id, NOW);
    const two = await render(`${DEVICE_COOKIE}=${token}`);
    expect(two.html).toContain("(ועוד תור אחד)");
    expect(two.html).toContain('href="/my"');

    raw.prepare("UPDATE appointments SET status = 'cancelled_by_customer'").run();
    expect((await render(`${DEVICE_COOKIE}=${token}`)).html).not.toContain("appt-banner");
    raw.prepare("UPDATE appointments SET status = 'cancelled_by_shop' WHERE id = ?").run(a.id);
    const shop = await render(`${DEVICE_COOKIE}=${token}`);
    expect(shop.html).toContain("בוטל על ידי המספרה");
    expect(shop.html).toContain('href="/book"');
  });

  it("הפס בעמוד ההזמנה – מעל השלב הראשון בלבד", async () => {
    const token = generateDeviceToken();
    const a = await seed("2026-12-23", 10 * 60);
    await linkDevice(d1, token, a.id, NOW);
    const { default: Book } = await import("../src/pages/book/index.astro");
    const c = await AstroContainer.create();
    const step1 = strip(await (await c.renderToResponse(Book, { request: req("/book", { cookie: `${DEVICE_COOKIE}=${token}` }) })).text());
    expect(step1).toContain("יש לך תור ביום ד׳ 23.12 ב-10:00");
    expect(step1.indexOf("appt-banner")).toBeLessThan(step1.indexOf("<h1"));
    const step2 = strip(await (await c.renderToResponse(Book, { request: req("/book?service=1", { cookie: `${DEVICE_COOKIE}=${token}` }) })).text());
    expect(step2).not.toContain('class="appt-banner');
    const anon = strip(await (await c.renderToResponse(Book, { request: req("/book") })).text());
    expect(anon).not.toContain('class="appt-banner');
  });
});

describe("פרטיות", () => {
  it("אין שם, טלפון, קוד או מזהה מכשיר בלוג, לאורך ביטול ושינוי", async () => {
    const x = await seed("2026-12-22", 10 * 60);
    const y = await seed("2026-12-23", 10 * 60);
    await my(x.code, "", { method: "POST", body: { intent: "change", day: "2026-12-22", time: "11:00" } });
    await my(y.code, "", { method: "POST", body: { intent: "cancel" } });
    await vi.waitFor(() => expect(outbox().length).toBeGreaterThanOrEqual(3));
    const out = logs.join("\n");
    for (const s of ["דנה", "7654321", "972527654321", x.code, y.code]) expect(out, s).not.toContain(s);
  });
});
