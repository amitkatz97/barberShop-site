/**
 * F4 דרך העמודים עצמם (Astro Container): POST /book → 303 → GET /book/done. D1 מדומה.
 * "עכשיו" קבוע: ב׳ 21.12.2026 08:00 בישראל.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { createTestD1 } from "./helpers/d1";
import { zonedToUtc } from "../src/lib/time";
import { BOOKING_RATE_LIMIT } from "../src/lib/booking-submit";
import { generateManageCode, MANAGE_CODE_RATE_LIMIT } from "../src/lib/manage-code";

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
  raw = t.raw;
  for (const wd of [0, 1, 2, 3, 4]) raw.prepare("INSERT INTO weekly_hours (weekday, start_min, end_min) VALUES (?, 480, 780)").run(wd);
  vi.spyOn(console, "log").mockImplementation(() => {});
});

const main = (html: string) => html.slice(html.indexOf("<main"), html.indexOf("</main>"));

async function post(fields: Record<string, string>, headers: Record<string, string> = { Origin: ORIGIN }) {
  const { default: Page } = await import("../src/pages/book/index.astro");
  const c = await AstroContainer.create();
  const res = await c.renderToResponse(Page, {
    request: new Request(`${ORIGIN}/book`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
      body: new URLSearchParams(fields).toString(),
    }),
  });
  const html = await res.text();
  return { res, html, main: main(html) };
}

async function done(path: string, ip = "198.51.100.1", ua?: string) {
  const { default: Page } = await import("../src/pages/book/done.astro");
  const c = await AstroContainer.create();
  const headers: Record<string, string> = { "CF-Connecting-IP": ip };
  if (ua) headers["User-Agent"] = ua;
  const res = await c.renderToResponse(Page, { request: new Request(`${ORIGIN}${path}`, { headers }) });
  const html = await res.text();
  return { res, html, main: main(html) };
}

const valid = { service: "1", day: "2026-12-22", time: "10:15", name: "ישראל ישראלי", phone: "050-123 4567" };
const outbox = () => raw.prepare("SELECT recipient, body FROM notification_outbox WHERE channel = 'sms'").all() as { recipient: string; body: string }[];
const n = (sql: string) => (raw.prepare(sql).get() as { n: number }).n;

describe("POST /book – קביעת תור", () => {
  it("הצלחה: 303 ל-/book/done עם הקוד בלבד, עוגיית מכשיר, בלי מטמון; התור נשמר", async () => {
    const { res } = await post(valid);
    expect(res.status).toBe(303);
    const loc = res.headers.get("location")!;
    expect(loc).toMatch(/^\/book\/done\?code=[A-Za-z0-9_-]{22}$/);
    // בלי מידע אישי ובלי מזהה רץ בכתובת
    expect(loc).not.toMatch(/0501234567|972|ישראל|id=/);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^__Host-kt_device=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000$/);
    const row = raw.prepare("SELECT customer_name, customer_phone, manage_code_hash FROM appointments").get() as Record<string, string>;
    expect(row.customer_name).toBe("ישראל ישראלי");
    expect(row.customer_phone).toBe("+972501234567");
    expect(row.manage_code_hash).not.toContain(loc.split("=")[1]);
    expect(n("SELECT COUNT(*) AS n FROM device_appointments")).toBe(1);
  });

  it("SMS נשלח ברקע לספק המדומה, עם הטקסט המדויק והקישור האישי", async () => {
    const { res } = await post(valid);
    const code = res.headers.get("location")!.split("=")[1];
    await vi.waitFor(() => expect(outbox()).toHaveLength(1));
    expect(outbox()[0]).toEqual({
      recipient: "+972501234567",
      body: `התור שלך אצל קובי טולדנו עיצוב שיער: יום שלישי 22.12 ב-10:15. לשינוי או ביטול: ${ORIGIN}/my/${code}`,
    });
  });

  it("עוגיית מכשיר קיימת: אותו מכשיר מקושר לתור השני", async () => {
    const first = await post(valid);
    const token = first.res.headers.get("set-cookie")!.split(";")[0]!.split("=")[1]!;
    const second = await post({ ...valid, time: "11:30" }, { Origin: ORIGIN, Cookie: `__Host-kt_device=${token}` });
    expect(second.res.status).toBe(303);
    expect(second.res.headers.get("set-cookie")).toContain(`__Host-kt_device=${token};`);
    expect(n("SELECT COUNT(*) AS n FROM devices")).toBe(1);
    expect(n("SELECT COUNT(*) AS n FROM device_appointments")).toBe(2);
  });

  it("שליחה חוזרת של אותו טופס (fk): 303 לאותו אישור, בלי תור נוסף ובלי SMS נוסף", async () => {
    const { default: Page } = await import("../src/pages/book/index.astro");
    const c = await AstroContainer.create();
    const form = await (await c.renderToResponse(Page, { request: new Request(`${ORIGIN}/book?service=1&day=2026-12-22&time=10:15`) })).text();
    const fk = /name="fk" value="([A-Za-z0-9_-]{22})"/.exec(form)?.[1];
    expect(fk).toBeTruthy();
    const first = await post({ ...valid, fk: fk! });
    const second = await post({ ...valid, fk: fk! });
    expect(first.res.status).toBe(303);
    expect(second.res.status).toBe(303);
    expect(second.res.headers.get("location")).toBe(first.res.headers.get("location"));
    expect(n("SELECT COUNT(*) AS n FROM appointments")).toBe(1);
    await vi.waitFor(() => expect(outbox()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(outbox()).toHaveLength(1);
    // טופס אחר (fk אחר) על אותה שעה – "כבר לא פנויה" כרגיל
    expect((await post(valid)).res.status).toBe(409);
  });

  it("טופס שחוזר עם שגיאה שומר את אותו fk", async () => {
    const fk = "A".repeat(22);
    const { main } = await post({ ...valid, name: "", fk });
    expect(main).toContain(`name="fk" value="${fk}"`);
  });

  it("CSRF: בלי Origin או ממקור אחר – 403, לא נשמר כלום", async () => {
    for (const headers of [{}, { Origin: "https://evil.example" }] as Record<string, string>[]) {
      const { res } = await post(valid, headers);
      expect(res.status).toBe(403);
    }
    expect(n("SELECT COUNT(*) AS n FROM appointments")).toBe(0);
  });

  it("שגיאות בשדות: 422, סיכום שגיאות עם קישורים, aria-invalid + aria-describedby, הערכים נשמרים בטופס", async () => {
    const { res, main } = await post({ ...valid, name: "", phone: "03-1234567" });
    expect(res.status).toBe(422);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(main).toMatch(/role="alert"[^>]*autofocus[^>]*id="details-errors"/);
    expect(main).toContain('href="#name"');
    expect(main).toContain('href="#phone"');
    expect(main).toMatch(/id="name"[^>]*aria-invalid="true"[^>]*aria-describedby="name-error"/);
    expect(main).toMatch(/id="phone"[^>]*value="03-1234567"[^>]*aria-invalid="true"[^>]*aria-describedby="phone-hint phone-error"/);
    expect(main).toContain('<p class="field__error" id="phone-error">');
    expect(main).toContain("צריך מספר נייד");
  });

  it("noindex על תשובת POST", async () => {
    const { html } = await post({ ...valid, name: "" });
    expect(html).toMatch(/<meta name="robots" content="noindex/);
  });

  it("השעה נתפסה: 409, הודעה ברורה, שעות חלופיות לבחירה, והשם והטלפון נשארים", async () => {
    raw
      .prepare(
        `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, manage_code_hash)
         VALUES (1, 'x', 45, 'x', '+972500000000', '2026-12-22T08:00:00Z', '2026-12-22T09:00:00Z', 'h1')`,
      )
      .run();
    const { res, main } = await post(valid);
    expect(res.status).toBe(409);
    expect(main).toMatch(/class="msg msg--error" role="alert" tabindex="-1" autofocus id="booking-alert"/);
    expect(main).toContain("השעה 10:15 ביום שלישי 22 בדצמבר כבר לא פנויה, והתור לא נקבע.");
    expect(main).toContain('<legend class="fieldset__legend">שעות פנויות קרובות</legend>');
    expect(main).toMatch(/type="radio" name="slot" id="alt-2026-12-22-0915" value="2026-12-22\|09:15"/);
    expect(main).toMatch(/type="radio" name="slot" id="alt-2026-12-22-1100" value="2026-12-22\|11:00"/);
    expect(main).not.toContain('value="2026-12-22|10:15"');
    expect(main).not.toMatch(/name="time"/);
    expect(main).toMatch(/id="name"[^>]*value="ישראל ישראלי"/);
    expect(main).toMatch(/id="phone"[^>]*value="050-123 4567"/);
    expect(main).toContain("לכל השעות הפנויות");
    // בחירת שעה חלופית קובעת בלי להקליד שוב
    const again = await post({ service: "1", slot: "2026-12-22|11:00", name: "ישראל ישראלי", phone: "050-123 4567" });
    expect(again.res.status).toBe(303);
  });

  it(`הגבלת קצב לפי IP: השליחה ה-${BOOKING_RATE_LIMIT.limit + 1} ב-15 דקות – 429 עם Retry-After`, async () => {
    const h = { Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.9" };
    for (let i = 0; i < BOOKING_RATE_LIMIT.limit; i++) expect((await post({ ...valid, name: "" }, h)).res.status).toBe(422);
    const { res, main } = await post(valid, h);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(main).toContain("יותר מדי ניסיונות לקבוע תור");
    expect(n("SELECT COUNT(*) AS n FROM appointments")).toBe(0);
    // ה-IP לא נשמר כמו שהוא
    expect(JSON.stringify(raw.prepare("SELECT bucket FROM rate_limits").all())).not.toContain("203.0.113.9");
  });

  it("תקלה במסד: 503 עם הודעה שהתור לא נקבע, בלי פרטים אישיים בלוג", async () => {
    holder.db = {
      prepare() {
        throw new Error("db down");
      },
    };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { res, main } = await post(valid);
    expect(res.status).toBe(503);
    expect(main).toContain("משהו השתבש, והתור לא נקבע.");
    expect(err.mock.calls.flat().join(" ")).not.toMatch(/0501234567|ישראל/);
    err.mockRestore();
  });
});

describe("GET /book/done – מסך האישור", () => {
  it("סיכום: תספורת, יום, שעה, כתובת, קישור אישי והסבר מדויק; בלי שם וטלפון; no-store, noindex, no-referrer", async () => {
    const { res: p } = await post(valid);
    const loc = p.headers.get("location")!;
    const code = loc.split("=")[1];
    const { res, html, main } = await done(loc);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(html).toMatch(/<meta name="robots" content="noindex/);
    expect(main).toContain("התור נקבע.");
    expect(main).toContain("נתראה ביום שלישי!");
    expect(main).toContain("תספורת מלאה · 45 דקות");
    expect(main).toContain("יום שלישי 22 בדצמבר");
    expect(main).toContain("10:15–11:00");
    expect(main).toContain("הרב קוק 6, טבריה");
    expect(main).toContain(`href="${ORIGIN}/my/${code}"`);
    expect(main.replace(/\s+/g, " ")).toContain(
      "אפשר לשנות או לבטל את התור עד שעתיים לפני. מהמכשיר הזה תמצא אותו בדף הבית. ממכשיר אחר: דרך הקישור הזה, או 'התור שלי' עם מספר הטלפון וקוד ב-SMS.",
    );
    expect(main).not.toContain("ישראל ישראלי");
    expect(main).not.toContain("1234567");
  });

  it("F5: כפתורי יומן – גוגל בחלון חדש בלי Referer, וקובץ ics עם אותו קוד", async () => {
    const { res: p } = await post(valid);
    const loc = p.headers.get("location")!;
    const code = loc.split("=")[1]!;
    const main = (await done(loc)).main.replace(/ data-astro-cid-\w+/g, "");
    // מחשב (בלי User-Agent של טלפון): גוגל ראשי בחלון חדש, קובץ יומן משני. אנדרואיד / אייפון – calendar-buttons.test.ts
    const g = /<a class="btn" href="([^"]+)" target="_blank" rel="noopener noreferrer"[^>]*>\s*שמור ביומן גוגל\s*<span class="visually-hidden"[^>]*> \(נפתח בחלון חדש\)<\/span>/.exec(main);
    expect(g).toBeTruthy();
    const gUrl = new URL(g![1]!.replace(/&amp;/g, "&"));
    expect(gUrl.hostname).toBe("calendar.google.com");
    expect(gUrl.searchParams.get("dates")).toBe("20261222T081500Z/20261222T090000Z");
    expect(gUrl.searchParams.get("text")).toBe("תספורת מלאה – קובי טולדנו עיצוב שיער");
    expect(gUrl.searchParams.get("details")).toContain(`${ORIGIN}/my/${code}`);
    expect(gUrl.toString()).not.toMatch(/ישראל|0501234567|972501234567/);
    expect(main).toMatch(new RegExp(`<a class="btn btn--ghost" href="/book/calendar.ics\\?code=${code}" aria-describedby="ics-help" data-cal-ics>`));
    expect(main).toMatch(/<span data-cal-ics-label>הורד קובץ יומן<\/span> <bdi dir="ltr" data-cal-ics-devices>\(iPhone \/ Outlook\)<\/bdi>/);
  });

  it("F5 לפי טלפון: אנדרואיד – intent לאפליקציית יומן גוגל; אייפון – 'הוסף ליומן' ראשון", async () => {
    const { res: p } = await post(valid);
    const loc = p.headers.get("location")!;
    const android = (await done(loc, "198.51.100.1", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36")).main;
    expect(android).toMatch(/<a class="btn" href="intent:\/\/calendar\.google\.com\/[^"]*;package=com\.google\.android\.calendar;S\.browser_fallback_url=https%3A%2F%2F[^"]*;end"/);
    const ios = (await done(loc, "198.51.100.1", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1")).main;
    expect(ios.indexOf("הוסף ליומן")).toBeLessThan(ios.indexOf("שמור ביומן גוגל"));
    expect(ios).toContain("ביומן של האייפון אפשר לבחור את יומן הגוגל שלך.");
  });

  it("F5: בלי download, ועם שורת עזרה לדפדפנים בתוך אפליקציות", async () => {
    const { res: p } = await post(valid);
    const main = (await done(p.headers.get("location")!)).main.replace(/ data-astro-cid-\w+/g, "");
    expect(main).not.toMatch(/calendar\.ics[^>]*download/);
    expect(main).toMatch(/<p class="field__hint cal-buttons__help" id="ics-help">[\s\S]*לא נפתח\? פתח את האתר בספארי או בכרום\.\s*<\/p>/);
  });

  it("קוד שגוי / חסר / תור מבוטל: 404 'התור לא נמצא', בלי מידע", async () => {
    const { res: p } = await post(valid);
    const loc = p.headers.get("location")!;
    for (const path of [`/book/done?code=${generateManageCode()}`, "/book/done", "/book/done?code=1", "/book/done?code=%3Cscript%3E"]) {
      const { res, main } = await done(path, "198.51.100.2");
      expect(res.status, path).toBe(404);
      expect(main).toContain("הקישור לא תקין, או שהתור כבר לא פעיל.");
      expect(main).not.toContain("10:15");
    }
    raw.prepare("UPDATE appointments SET status = 'cancelled_by_customer'").run();
    expect((await done(loc, "198.51.100.3")).res.status).toBe(404);
  });

  it(`ניחוש קודים: אחרי ${MANAGE_CODE_RATE_LIMIT.limit} ניסיונות כושלים בדקה – 429`, async () => {
    for (let i = 0; i < MANAGE_CODE_RATE_LIMIT.limit; i++) {
      expect((await done(`/book/done?code=${generateManageCode()}`, "192.0.2.50")).res.status).toBe(404);
    }
    const { res, main } = await done(`/book/done?code=${generateManageCode()}`, "192.0.2.50");
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
    expect(main).toContain("יותר מדי ניסיונות");
  });
});
