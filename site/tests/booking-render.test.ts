/**
 * עמוד /book כולו (כולל טעינה מ-D1 מדומה), דרך Astro Container. "עכשיו" קבוע: ב׳ 21.12.2026 08:00 בישראל.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { createTestD1 } from "./helpers/d1";
import { zonedToUtc } from "../src/lib/time";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("cloudflare:workers", () => ({
  env: {
    get DB() {
      return holder.db;
    },
  },
}));

const NOW = zonedToUtc("2026-12-21", 8 * 60);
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
});

/** א׳–ה׳ 08:00–13:00 */
function seedHours() {
  for (const wd of [0, 1, 2, 3, 4]) raw.prepare("INSERT INTO weekly_hours (weekday, start_min, end_min) VALUES (?, 480, 780)").run(wd);
}

async function get(path: string) {
  const { default: Page } = await import("../src/pages/book/index.astro");
  const c = await AstroContainer.create();
  const res = await c.renderToResponse(Page, { request: new Request(`http://localhost${path}`) });
  const html = await res.text();
  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  return { res, html, main };
}

describe("שלב 1 – תספורת", () => {
  it("רשימת הסוגים הפעילים כ-radio בתוך fieldset, בלי מחיר כשאין, ועם מחיר כשהוזן", async () => {
    raw.prepare("UPDATE services SET price_ils = 80 WHERE name = 'רק שיער'").run();
    raw.prepare("UPDATE services SET active = 0 WHERE name = 'תספורת ילד'").run();
    const { res, html, main } = await get("/book");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(html).toContain("<title>בחירת תספורת · קבע תור | קובי טולדנו עיצוב שיער</title>");
    expect(main).toContain("שלב 1 מתוך 3 · תספורת");
    expect(main).toMatch(/<fieldset class="fieldset"><legend[^>]*>סוג התספורת<\/legend>/);
    expect(main.match(/type="radio" name="service"/g)).toHaveLength(3);
    expect(main).not.toContain("תספורת ילד");
    expect(main).toContain("₪80");
    expect(main.match(/₪/g)).toHaveLength(1);
    expect(main.match(/מחיר/g)).toHaveLength(1);
    expect(main).toMatch(/<form method="get" action="\/book"/);
    expect(html).not.toContain('class="dock"');
  });

  it("כותרת אטומה, בלי הסקריפט של דף הבית (design.md 2.5)", async () => {
    seedHours();
    for (const path of ["/book", "/book?service=1"]) {
      const { html } = await get(path);
      expect(html.match(/<header[^>]*>/)?.[0], path).toMatch(/class="[^"]*site-header--solid/);
      expect(html, path).not.toContain("is-over-hero");
      expect(html, path).not.toContain("IntersectionObserver");
      expect(html, path).not.toContain("data-header-overlay");
    }
  });

  it("step=1&service=2: הסוג מסומן, והיום נשמר בטופס", async () => {
    const { main } = await get("/book?step=1&service=2&day=2026-12-22");
    expect(main).toMatch(/id="service-2" value="2" checked/);
    expect(main).toContain('<input type="hidden" name="day" value="2026-12-22">');
  });

  it("סוג מוסתר מהקישור: הודעה עדינה ושלב 1", async () => {
    raw.prepare("UPDATE services SET active = 0 WHERE id = 4").run();
    const { main } = await get("/book?service=4");
    expect(main).toContain("סוג התספורת מהקישור כבר לא זמין להזמנה");
    expect(main).not.toMatch(/checked/);
  });

  it("אין אף סוג פעיל: מצב ריק", async () => {
    raw.prepare("UPDATE services SET active = 0").run();
    const { main } = await get("/book");
    expect(main).toContain("אין כרגע סוגי תספורת להזמנה אונליין.");
    expect(main).not.toContain("<form");
  });

  it("שם עם HTML לא מוזרק", async () => {
    raw.prepare("UPDATE services SET name = '<img src=x onerror=alert(1)>' WHERE id = 1").run();
    const { main } = await get("/book");
    expect(main).not.toContain("<img src=x");
    expect(main).toContain("&lt;img src=x");
  });
});

describe("שלב 2 – יום ושעה", () => {
  it("היום הקרוב נבחר, ימים ושעות כ-radio עם legend, תוויות מלאות לקורא מסך", async () => {
    seedHours();
    const { res, html, main } = await get("/book?service=1");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(html).toContain('<meta name="robots" content="noindex, nofollow"');
    expect(main).toContain("שלב 2 מתוך 3 · יום ושעה");
    expect(main).toMatch(/id="day-2026-12-21" value="2026-12-21" checked/);
    // WCAG 2.5.3: הטקסט הגלוי ("21.12") בשם הנגיש, ואחריו התאריך המלא לקורא מסך
    expect(main).toContain('<span class="day__dm">21.12</span><span class="visually-hidden">, יום שני 21 בדצמבר</span>');
    expect(main).toContain("שעות פנויות ביום שני 21 בדצמבר</legend>");
    // ו׳ סגור – מוצג מושבת (disabled אמיתי), עם "סגור" גלוי ובשם הנגיש
    expect(main).toMatch(/<div class="choice chip day--off"><input type="radio" name="day" id="day-2026-12-25" value="2026-12-25" disabled>/);
    expect(main).toContain(
      '<span class="day__dm">25.12</span><span class="visually-hidden">, יום שישי 25 בדצמבר</span><span class="day__status"><span class="visually-hidden">, </span>סגור</span>',
    );
    expect(main).not.toMatch(/id="day-2026-12-22"[^>]*disabled/);
    expect(main).toMatch(/name="time" id="time-0900" value="09:00" required/);
    expect(main).toContain('<span dir="ltr">12:15</span>');
    expect(main).not.toContain('value="12:30"'); // 45 דקות לא נכנסות
    expect(main).toContain("הצג שעות"); // בלי JS
    expect(main).toContain("<h1 tabindex=\"-1\" autofocus");
  });

  it('יום מלא: מושבת עם "מלא"; בקשה ישירה ליום הזה → היום הפנוי הקרוב עם הודעה', async () => {
    seedHours();
    raw
      .prepare(
        `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, manage_code_hash)
         VALUES (1, 'x', 300, 'x', '+972500000000', '2026-12-22T06:00:00Z', '2026-12-22T11:00:00Z', 'full')`,
      )
      .run();
    const { main } = await get("/book?service=1&day=2026-12-22");
    expect(main).toMatch(/id="day-2026-12-22" value="2026-12-22" disabled>/);
    expect(main).toContain('<span class="visually-hidden">, יום שלישי 22 בדצמבר</span><span class="day__status"><span class="visually-hidden">, </span>מלא</span>');
    expect(main).toMatch(/id="day-2026-12-23" value="2026-12-23" checked>/);
    expect(main).toContain("אין שעות פנויות ביום שלישי 22 בדצמבר. היום הפנוי הקרוב: יום רביעי 23 בדצמבר.");
  });

  it("יום ספציפי מהכתובת", async () => {
    seedHours();
    const { main } = await get("/book?service=3&day=2026-12-23");
    expect(main).toMatch(/value="2026-12-23" checked/);
    expect(main).toContain("שעות פנויות ביום רביעי 23 בדצמבר");
  });

  it("יום בלי שעות → הודעה, והיום הפנוי הקרוב מוצג", async () => {
    seedHours();
    const { main } = await get("/book?service=1&day=2026-12-25");
    expect(main).toContain("אין שעות פנויות ביום שישי 25 בדצמבר. היום הפנוי הקרוב: יום ראשון 27 בדצמבר.");
    expect(main).toMatch(/value="2026-12-27" checked/);
  });

  it("אין שום זמינות: מצב ריק ברור, עם קישור לתספורת אחרת", async () => {
    const { res, main } = await get("/book?service=1");
    expect(res.status).toBe(200);
    expect(main).toContain("אין כרגע שעות פנויות לתספורת מלאה בשבועיים הקרובים.");
    expect(main).toMatch(/<a class="link-action" href="[^"]*">\s*לבחור תספורת אחרת/); // יעד לחיצה 48px
    expect(main).not.toContain('name="time"');
  });

  it("שגיאה מהבדיקה החוזרת: הודעה עם role=alert שמקבלת פוקוס", async () => {
    seedHours();
    const { main } = await get("/book?service=1&day=2026-12-22&err=not_available");
    expect(main).toMatch(/<div class="msg msg--error" role="alert" tabindex="-1" autofocus>/);
    expect(main).toContain("השעה שבחרת כבר לא פנויה");
    expect(main).not.toMatch(/<h1[^>]*autofocus/);
  });

  it("step=2 עם time (חזרה משלב 3): השעה מסומנת", async () => {
    seedHours();
    const { main } = await get("/book?step=2&service=1&day=2026-12-22&time=10:15");
    expect(main).toMatch(/value="10:15" checked/);
  });
});

describe("שלב 3 – בדיקה חוזרת בשרת וטופס פרטים (F4)", () => {
  it("שעה פנויה: סיכום עם 'שנה', כתובת, ושדות שם וטלפון נגישים", async () => {
    seedHours();
    const { res, main } = await get("/book?service=1&day=2026-12-22&time=10:15");
    expect(res.status).toBe(200);
    expect(main).toContain("שלב 3 מתוך 3 · פרטים");
    expect(main).toContain("יום שלישי 22 בדצמבר");
    expect(main).toContain("10:15–11:00");
    expect(main).toContain("הרב קוק 6, טבריה");
    expect(main).toContain('href="/book?step=2&amp;service=1&amp;day=2026-12-22&amp;time=10%3A15"');
    expect(main).toMatch(/<form method="post" action="\/book"/);
    expect(main).toMatch(/<label class="field__label" for="name">שם<\/label>/);
    expect(main).toMatch(/<label class="field__label" for="phone">טלפון נייד<\/label>/);
    expect(main).toMatch(/id="name"[^>]*autocomplete="name"/);
    expect(main).toMatch(/id="phone"[^>]*type="tel"[^>]*inputmode="tel"[^>]*autocomplete="tel"/);
    expect(main).toMatch(/id="phone"[^>]*aria-describedby="phone-hint"/);
    expect(main).toMatch(/type="hidden" name="day" value="2026-12-22"/);
    expect(main).toMatch(/type="hidden" name="time" value="10:15"/);
    expect(main).toContain("קבע תור");
    expect(main).not.toContain("aria-invalid");
  });

  it("שעה שנתפסה: 303 חזרה לבחירת שעה, בלי מטמון", async () => {
    seedHours();
    raw
      .prepare(
        `INSERT INTO appointments (service_id, service_name, duration_min, customer_name, customer_phone, starts_at, ends_at, manage_code_hash)
         VALUES (1, 'x', 30, 'x', '972500000000', '2026-12-22T08:00:00Z', '2026-12-22T08:30:00Z', 'h1')`,
      )
      .run();
    const { res } = await get("/book?service=1&day=2026-12-22&time=10:15");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/book?service=1&day=2026-12-22&err=not_available");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("פחות משעה מראש: too_soon", async () => {
    seedHours();
    const { res } = await get("/book?service=1&day=2026-12-21&time=08:45");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("err=too_soon");
  });
});

it("תקלה במסד: 503 עם הודעה ברורה", async () => {
  holder.db = {
    prepare() {
      throw new Error("db down");
    },
  };
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  const { res, main } = await get("/book?service=1");
  expect(res.status).toBe(503);
  expect(main).toContain("משהו השתבש בטעינת השעות.");
  const step1 = await get("/book");
  expect(step1.res.status).toBe(503);
  expect(step1.main).toContain("משהו השתבש בטעינת סוגי התספורת.");
  err.mockRestore();
});
