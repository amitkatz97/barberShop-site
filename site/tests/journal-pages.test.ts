/**
 * F9 דרך העמודים: /admin → יומן, תצוגת יום/שבוע, ביטול עם אישור (אימות, CSRF, אידמפוטנטי),
 * השעה מתפנה להזמנה חדשה, ובלי שום התראה/הודעה בביטול של הספר.
 * "עכשיו": ב׳ 21.12.2026 08:00 בישראל.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { createTestD1 } from "./helpers/d1";
import { zonedToUtc } from "../src/lib/time";
import { hashPassword } from "../src/lib/admin/crypto";
import { getAuthConfig, login, SESSION_COOKIE } from "../src/lib/admin/auth";

const holder = vi.hoisted(() => ({ db: null as unknown, env: {} as Record<string, string> }));
vi.mock("cloudflare:workers", () => ({
  env: new Proxy({}, { get: (_t, k: string) => (k === "DB" ? holder.db : holder.env[k]) }),
}));

const NOW = zonedToUtc("2026-12-21", 8 * 60);
const ORIGIN = "http://localhost";
const SECRET = "test-only-session-secret-not-real-0123456789";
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
  holder.env = { NOTIFY_MODE: "mock", ADMIN_SESSION_SECRET: SECRET };
  for (const wd of [0, 1, 2, 3, 4]) raw.prepare("INSERT INTO weekly_hours (weekday, start_min, end_min) VALUES (?, 480, 780)").run(wd);
  logs = [];
  for (const m of ["log", "warn", "error", "info"] as const)
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
      logs.push(a.map(String).join(" "));
    });
});

const strip = (html: string) => html.replace(/ data-astro-cid-\w+/g, "");
const main = (html: string) => strip(html.slice(html.indexOf("<main"), html.indexOf("</main>")));

function addAppt(startLocal: [string, number], dur = 30, extra: { name?: string; status?: string; phone?: string } = {}) {
  const s = zonedToUtc(startLocal[0], startLocal[1]);
  const e = new Date(s.getTime() + dur * 60000);
  return Number(
    raw
      .prepare(
        `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, status, manage_code_hash)
         VALUES (1, 'רק שיער', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(dur, extra.name ?? "דנה כהן", extra.phone ?? "+972527654321", s.toISOString().replace(".000", ""), e.toISOString().replace(".000", ""), extra.status ?? "booked", `h-${Math.random()}`)
      .lastInsertRowid,
  );
}

async function render(file: "index" | "cancel", path: string, init: RequestInit = {}) {
  const mod = file === "index" ? await import("../src/pages/admin/appointments/index.astro") : await import("../src/pages/admin/appointments/cancel.astro");
  const c = await AstroContainer.create();
  const res = await c.renderToResponse(mod.default, { request: new Request(`${ORIGIN}${path}`, init) });
  const html = await res.text();
  return { res, html, main: main(html) };
}
const form = (fields: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: ORIGIN },
  body: new URLSearchParams(fields).toString(),
});

describe("/admin → יומן", () => {
  it("303 ליומן, עם הפרמטרים", async () => {
    const { GET } = await import("../src/pages/admin/index");
    const res = await (GET as unknown as (c: { url: URL }) => Response)({ url: new URL(`${ORIGIN}/admin?view=week`) });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/admin/appointments?view=week");
  });
});

describe("תצוגת יום", () => {
  it("רשימה כרונולוגית: שעה, תספורת, שם, טלפון tel:, כפתור בטל עם שם נגיש; חסימה באפור", async () => {
    addAppt(["2026-12-22", 10 * 60 + 15], 45, { name: "ישראל ישראלי", phone: "+972501234567" });
    addAppt(["2026-12-22", 9 * 60], 30);
    raw.prepare("INSERT INTO availability_blocks (starts_at, ends_at, reason) VALUES (?, ?, 'רופא')").run("2026-12-22T09:00:00Z", "2026-12-22T10:00:00Z");
    const { main: m, res } = await render("index", "/admin/appointments?view=day&date=2026-12-22");
    expect(res.status).toBe(200);
    expect(m).toContain("יום שלישי 22.12.2026");
    expect(m).toContain("2 תורים");
    expect(m.indexOf("09:00–09:30")).toBeLessThan(m.indexOf("10:15–11:00"));
    expect(m.indexOf("10:15–11:00")).toBeLessThan(m.indexOf("11:00–12:00")); // חסימה 11:00–12:00 בישראל
    expect(m).toContain('<a href="tel:+972501234567" aria-label="התקשר אל ישראל ישראלי, 050-1234567"><bdi dir="ltr">050-1234567</bdi></a>');
    expect(m).toContain("<bdi>רק שיער</bdi>");
    expect(m).toMatch(/href="\/admin\/appointments\/cancel\?id=\d+&amp;view=day&amp;date=2026-12-22"/);
    expect(m).toMatch(/בטל<span class="visually-hidden"> את התור של ישראל ישראלי ב-10:15<\/span>/);
    expect(m).toContain("חסום · <bdi>רופא</bdi>");
    expect(m).toContain("שעות פתיחה: <bdi dir=\"ltr\">08:00–13:00</bdi>");
  });

  it('תור מחוץ לשעות הנוכחיות מסומן "מחוץ לשעות" (QA F7)', async () => {
    addAppt(["2026-12-22", 15 * 60], 30);
    const { main: m } = await render("index", "/admin/appointments?date=2026-12-22");
    expect(m).toContain('class="jr-flag"');
    expect(m).toContain("מחוץ לשעות");
    expect(m).toContain("is-flagged");
  });

  it("ריק: הודעה, ויום סגור מסביר את זה", async () => {
    const { main: m } = await render("index", "/admin/appointments?date=2026-12-25");
    expect(m).toContain("אין תורים ביום הזה.");
    expect(m).toContain("סגור ביום הזה");
    const past = await render("index", "/admin/appointments?date=2026-12-14");
    expect(past.main).toContain("לא היו תורים ביום הזה.");
  });

  it("מבוטלים מוסתרים; עם show=all מוצגים עם הסטטוס ובלי כפתור ביטול", async () => {
    addAppt(["2026-12-22", 9 * 60], 30, { name: "זאב לוי", status: "cancelled_by_customer" });
    const hidden = await render("index", "/admin/appointments?date=2026-12-22");
    expect(hidden.main).not.toContain("זאב לוי");
    const shown = await render("index", "/admin/appointments?date=2026-12-22&show=all");
    expect(shown.main).toContain("<bdi>זאב לוי</bdi>");
    expect(shown.main).toContain("בוטל ע״י הלקוח");
    expect(shown.main).not.toContain("/admin/appointments/cancel?");
  });

  it("ניווט: יום קודם/הבא/היום ומתג יום/שבוע שומרים את התאריך", async () => {
    const { main: m } = await render("index", "/admin/appointments?date=2026-12-24");
    expect(m).toContain('href="/admin/appointments?view=day&amp;date=2026-12-23" rel="prev"');
    expect(m).toContain('href="/admin/appointments?view=day&amp;date=2026-12-25" rel="next"');
    expect(m).toContain('href="/admin/appointments?view=day&amp;date=2026-12-21">');
    expect(m).toContain('href="/admin/appointments?view=week&amp;date=2026-12-24"');
  });
});

describe("תצוגת שבוע", () => {
  it("7 ימים ראשון–שבת, היום פתוח ומסומן, ספירה לכל יום, קישור ליום המלא", async () => {
    addAppt(["2026-12-21", 9 * 60], 30, { name: "אבי" });
    addAppt(["2026-12-23", 10 * 60], 30, { name: "בני" });
    addAppt(["2026-12-23", 11 * 60], 30, { name: "גדי" });
    const { main: m } = await render("index", "/admin/appointments?view=week&date=2026-12-23");
    expect(m).toContain("20.12 – 26.12.2026");
    expect(m.match(/<details/g)).toHaveLength(7);
    expect(m).toMatch(/<details class="card jr-wday is-today" open>/);
    expect(m).toContain("2 תורים");
    expect(m).toContain("תור אחד");
    expect(m).toContain("סגור"); // שישי/שבת
    expect(m).toContain('href="/admin/appointments?view=day&amp;date=2026-12-23#appt-');
    expect(m).toContain("3 תורים"); // סה"כ בשבוע
  });

  it("שבוע ריק", async () => {
    const { main: m } = await render("index", "/admin/appointments?view=week&date=2027-01-05");
    expect(m).toContain("אין תורים");
    expect(m).not.toContain("jr-witem");
  });
});

describe("ביטול על ידי הספר", () => {
  it("GET: שאלת אישור עם הפרטים, רמז להתקשר ללקוח, ו'חזור' שלא משנה כלום", async () => {
    const id = addAppt(["2026-12-22", 10 * 60], 30);
    const { main: m, res } = await render("cancel", `/admin/appointments/cancel?id=${id}&view=week&date=2026-12-22`);
    expect(res.status).toBe(200);
    expect(m).toContain("לבטל את התור?");
    expect(m).toContain("<bdi>דנה כהן</bdi>");
    expect(m).toContain("יום שלישי 22.12.2026 ב-10:00");
    expect(m).toContain("כדאי להתקשר אליו ולהודיע");
    expect(m).toContain('<input type="hidden" name="view" value="week">');
    expect(m).toContain(`href="/admin/appointments?view=week&amp;date=2026-12-22#appt-${id}"`);
    expect(raw.prepare("SELECT status FROM appointments WHERE id = ?").get(id)).toEqual({ status: "booked" });
  });

  it("POST: מבטל → 303 ליומן עם הודעה; פעם שנייה – אותה הפניה בלי שינוי; בלי שום התראה", async () => {
    const id = addAppt(["2026-12-22", 10 * 60], 30, { name: "ישראל ישראלי", phone: "+972501234567" });
    raw.prepare("INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES ('https://fcm.googleapis.com/fcm/send/x', 'p', 'a')").run();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const first = await render("cancel", "/admin/appointments/cancel", form({ id: String(id), view: "day", date: "2026-12-22" }));
    expect(first.res.status).toBe(303);
    const loc = first.res.headers.get("Location")!;
    expect(loc).toBe(`/admin/appointments?view=day&date=2026-12-22&cancelled=${id}`);
    expect(raw.prepare("SELECT status, ics_sequence FROM appointments WHERE id = ?").get(id)).toEqual({ status: "cancelled_by_shop", ics_sequence: 1 });
    const second = await render("cancel", "/admin/appointments/cancel", form({ id: String(id), view: "day", date: "2026-12-22" }));
    expect(second.res.status).toBe(303);
    expect(second.res.headers.get("Location")).toBe(loc);
    expect(raw.prepare("SELECT ics_sequence FROM appointments WHERE id = ?").get(id)).toEqual({ ics_sequence: 1 });
    // אין התראה לספר (F6) ואין הודעה ללקוח (מחוץ לתכולה)
    await new Promise((r) => setTimeout(r, 20));
    expect((raw.prepare("SELECT COUNT(*) AS n FROM notification_outbox").get() as { n: number }).n).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    // הודעת ההצלחה ביומן
    const after = await render("index", loc);
    expect(after.main).toContain("התור של <bdi>ישראל ישראלי</bdi>");
    expect(after.main).toMatch(/ביום שלישי 22\.12 ב-10:00 בוטל\. השעה פנויה עכשיו\s+להזמנות\./);
    expect(after.main).toContain('href="tel:+972501234567"');
    expect(after.main).not.toContain(`id="appt-${id}"`);
    // בלי פרטים אישיים בלוג
    const out = logs.join("\n");
    for (const pii of ["ישראל", "0501234567", "972501234567"]) expect(out).not.toContain(pii);
  });

  it("השעה מתפנה מיד: אותה שעה נקבעת מחדש דרך /book", async () => {
    const { default: Book } = await import("../src/pages/book/index.astro");
    const c = await AstroContainer.create();
    const book = (name: string) =>
      c.renderToResponse(Book, {
        request: new Request(`${ORIGIN}/book`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: ORIGIN },
          body: new URLSearchParams({ service: "1", day: "2026-12-22", time: "10:15", name, phone: "050-123 4567" }).toString(),
        }),
      });
    expect((await book("ראשון")).status).toBe(303);
    expect((await book("שני")).status).toBe(409);
    const id = (raw.prepare("SELECT id FROM appointments WHERE status = 'booked'").get() as { id: number }).id;
    const r = await render("cancel", "/admin/appointments/cancel", form({ id: String(id), view: "day", date: "2026-12-22" }));
    expect(r.res.status).toBe(303);
    expect((await book("שלישי")).status).toBe(303);
    expect(raw.prepare("SELECT customer_name, status FROM appointments ORDER BY id").all()).toEqual([
      { customer_name: "ראשון", status: "cancelled_by_shop" },
      { customer_name: "שלישי", status: "booked" },
    ]);
  });

  it("תור שעבר / לא קיים / בוטל כבר / בלי id", async () => {
    const past = addAppt(["2026-12-20", 9 * 60], 30);
    const p = await render("cancel", "/admin/appointments/cancel", form({ id: String(past) }));
    expect(p.res.status).toBe(409);
    expect(p.main).toContain("התור כבר הסתיים");
    expect(raw.prepare("SELECT status FROM appointments WHERE id = ?").get(past)).toEqual({ status: "booked" });
    expect((await render("cancel", "/admin/appointments/cancel?id=999")).res.status).toBe(404);
    expect((await render("cancel", "/admin/appointments/cancel", form({ id: "999" }))).res.status).toBe(404);
    const done = addAppt(["2026-12-22", 9 * 60], 30, { status: "cancelled_by_customer" });
    const g = await render("cancel", `/admin/appointments/cancel?id=${done}`);
    expect(g.main).toContain("התור הזה כבר בוטל (בוטל ע״י הלקוח).");
    expect(g.main).not.toContain("כן, בטל את התור");
    expect((await render("cancel", "/admin/appointments/cancel")).res.status).toBe(400);
    expect((await render("cancel", "/admin/appointments/cancel", form({ id: "abc" }))).res.status).toBe(400);
  });
});

describe("הגנת ה-middleware על היומן והביטול", () => {
  async function run(path: string, init: RequestInit = {}) {
    const { onRequest } = await import("../src/middleware");
    const url = new URL(`${ORIGIN}${path}`);
    const next = vi.fn(async () => new Response("handler", { status: 200 }));
    const ctx = { url, request: new Request(url, init), isPrerendered: false, locals: {} };
    const res = await (onRequest as unknown as (c: unknown, n: unknown) => Promise<Response>)(ctx, next);
    return { res, next };
  }
  async function cookie() {
    holder.env = { ...holder.env, ADMIN_PASSWORD_HASH: await hashPassword("pw-for-tests-123") };
    const r = await login(d1, getAuthConfig(holder.env)!, "pw-for-tests-123", "203.0.113.5");
    if (!r.ok) throw new Error("login");
    return `${SESSION_COOKIE}=${r.token}`;
  }

  it("בלי סשן: היומן והביטול מפנים לכניסה, ו-POST לא מגיע לקוד", async () => {
    for (const p of ["/admin/appointments?date=2026-12-22", "/admin/appointments/cancel?id=1"]) {
      const { res, next } = await run(p);
      expect(res.status).toBe(303);
      expect(res.headers.get("Location")).toMatch(/^\/admin\/login/);
      expect(next).not.toHaveBeenCalled();
    }
    const post = await run("/admin/appointments/cancel", { method: "POST", headers: { Origin: ORIGIN } });
    expect(post.res.status).toBe(303);
    expect(post.next).not.toHaveBeenCalled();
  });

  it("ביטול ממקור אחר או בלי Origin → 403 גם עם סשן; עם Origin נכון – עובר; תמיד no-store/noindex", async () => {
    const c = await cookie();
    for (const h of [{ Origin: "https://evil.example" }, {}] as Record<string, string>[]) {
      const { res, next } = await run("/admin/appointments/cancel", { method: "POST", headers: { ...h, Cookie: c } });
      expect(res.status).toBe(403);
      expect(next).not.toHaveBeenCalled();
    }
    const ok = await run("/admin/appointments/cancel", { method: "POST", headers: { Origin: ORIGIN, Cookie: c } });
    expect(ok.next).toHaveBeenCalled();
    expect(ok.res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(ok.res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });
});
