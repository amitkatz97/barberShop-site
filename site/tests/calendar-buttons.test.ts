/**
 * F5 – כפתורי היומן לפי פלטפורמה (החלטת הבעלים 22.12.2026):
 * אנדרואיד – intent לאפליקציית יומן גוגל עם חזרה לדפדפן; אייפון – "הוסף ליומן" (ics) ראשי + הסבר; מחשב – כמו קודם.
 */
import { describe, expect, it } from "vitest";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import CalendarButtons from "../src/components/CalendarButtons.astro";
import { androidIntentUrl, calendarPlatform, googleCalendarHref, googleCalendarUrl } from "../src/lib/calendar";

const UA = {
  androidChrome:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  androidSamsung:
    "Mozilla/5.0 (Linux; Android 13; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  iphoneChrome: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  ipad: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  desktop: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
};

const web = googleCalendarUrl({
  serviceName: "רק שיער",
  start: new Date("2026-12-22T08:15:00Z"),
  end: new Date("2026-12-22T09:00:00Z"),
  link: "https://kobi.example/my/AbC_dEf-123;x#y", // תווים שחייבים קידוד בתוך intent
});

describe("זיהוי פלטפורמה", () => {
  it.each([
    ["androidChrome", "android"],
    ["androidSamsung", "android"],
    ["iphone", "ios"],
    ["iphoneChrome", "ios"],
    ["ipad", "ios"],
    ["desktop", "other"],
    ["mac", "other"], // iPadOS במצב שולחן עבודה – מתוקן בדפדפן
  ] as const)("%s → %s", (k, p) => {
    expect(calendarPlatform(UA[k])).toBe(p);
  });
  it("בלי User-Agent → other", () => {
    expect(calendarPlatform(null)).toBe("other");
    expect(calendarPlatform("")).toBe("other");
  });
});

describe("קישור intent לאנדרואיד", () => {
  const intent = androidIntentUrl(web);

  it("מבנה: intent://<host><path>?<אותם פרמטרים>#Intent;scheme=https;package=…;S.browser_fallback_url=…;end", () => {
    const u = new URL(web);
    expect(intent.startsWith(`intent://calendar.google.com/calendar/render?${u.search.slice(1)}#Intent;`)).toBe(true);
    expect(intent).toContain(";scheme=https;");
    expect(intent).toContain(";package=com.google.android.calendar;");
    expect(intent.endsWith(";end")).toBe(true);
    // רק # אחד – המפריד של ה-Intent. הפרמטרים עצמם מקודדים (כולל ; ו-# מהקישור האישי)
    expect(intent.split("#")).toHaveLength(2);
    const extras = intent.split("#Intent;")[1]!.split(";");
    expect(extras).toEqual(["scheme=https", "package=com.google.android.calendar", expect.stringMatching(/^S\.browser_fallback_url=/), "end"]);
  });

  it("כתובת הגיבוי מקודדת, ובפענוח היא בדיוק קישור הדפדפן (עם אותם פרמטרים)", () => {
    const enc = /S\.browser_fallback_url=([^;]*);end$/.exec(intent)![1]!;
    expect(enc).not.toMatch(/[;#&?=/:]/);
    expect(decodeURIComponent(enc)).toBe(web);
    const back = new URL(decodeURIComponent(enc));
    expect(back.searchParams.get("details")).toContain("https://kobi.example/my/AbC_dEf-123;x#y");
    expect(back.searchParams.get("dates")).toBe("20261222T081500Z/20261222T090000Z");
  });

  it("הנתיב והפרמטרים ב-intent זהים לקישור הדפדפן (האפליקציה מקבלת את אותו קישור)", () => {
    const asHttps = `https://${intent.slice("intent://".length, intent.indexOf("#Intent;"))}`;
    expect(asHttps).toBe(web);
  });

  it("רק https", () => {
    expect(() => androidIntentUrl("http://calendar.google.com/x")).toThrow();
  });

  it("googleCalendarHref: intent רק באנדרואיד", () => {
    expect(googleCalendarHref(web, "android")).toBe(intent);
    expect(googleCalendarHref(web, "ios")).toBe(web);
    expect(googleCalendarHref(web, "other")).toBe(web);
  });
});

describe("הכפתורים לפי פלטפורמה", () => {
  const render = async (props: Record<string, unknown>) => {
    const c = await AstroContainer.create();
    const html = await c.renderToString(CalendarButtons, { props: { googleUrl: web, icsUrl: "/book/calendar.ics?code=abc", ...props } });
    return html.replace(/ data-astro-cid-\w+/g, "").replace(/&amp;/g, "&");
  };
  const anchors = (html: string) => [...html.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({ attrs: m[1]!, text: m[2]!.replace(/<[^>]+>/g, "").trim() }));

  it("אנדרואיד: גוגל ראשי עם intent, בלי target (Chrome פותח אפליקציה רק מניווט רגיל), גיבוי לדפדפן; ics משני", async () => {
    const a = anchors(await render({ platform: "android" }));
    // באנדרואיד בלי "(iPhone / Outlook)" – שם זה מבלבל
    expect(a.map((x) => x.text)).toEqual(["שמור ביומן גוגל", "הורד קובץ יומן"]);
    expect(a[0]!.attrs).toContain('class="btn"');
    expect(a[0]!.attrs).toContain(`href="${androidIntentUrl(web)}"`);
    expect(a[0]!.attrs).not.toContain("target=");
    expect(a[1]!.attrs).toContain('class="btn btn--ghost"');
  });

  it("אייפון: 'הוסף ליומן' (ics) ראשון וראשי + ההסבר; גוגל משני בדפדפן (חלון חדש)", async () => {
    const html = await render({ platform: "ios" });
    const a = anchors(html);
    expect(a.map((x) => x.text)).toEqual(["הוסף ליומן", "שמור ביומן גוגל (נפתח בחלון חדש)"]);
    expect(a[0]!.attrs).toMatch(/^class="btn" href="\/book\/calendar\.ics\?code=abc"/);
    expect(a[1]!.attrs).toContain('class="btn btn--ghost"');
    expect(a[1]!.attrs).toContain(`href="${web}"`);
    expect(a[1]!.attrs).toContain('target="_blank"');
    expect(html).toMatch(/<span data-cal-ios-hint>ביומן של האייפון אפשר לבחור את יומן הגוגל שלך\. <\/span>/);
  });

  it("מחשב: כמו קודם – גוגל ראשי בחלון חדש, ics משני; ההסבר לאייפון מוסתר", async () => {
    const html = await render({ platform: "other" });
    const a = anchors(html);
    expect(a.map((x) => x.text)).toEqual(["שמור ביומן גוגל (נפתח בחלון חדש)", "הורד קובץ יומן (iPhone / Outlook)"]);
    expect(a[0]!.attrs).toContain(`href="${web}"`);
    expect(a[0]!.attrs).toContain('target="_blank"');
    // ל-JS: intent מוכן למקרה של אנדרואיד במצב "אתר למחשב"
    expect(a[0]!.attrs).toContain(`data-intent="${androidIntentUrl(web)}"`);
    expect(html).toMatch(/<span data-cal-ios-hint hidden>/);
  });

  it("תור שבוטל: רק קובץ ביטול, בכל פלטפורמה; בלי ההסבר לאייפון", async () => {
    for (const platform of ["android", "ios", "other"]) {
      const html = await render({ platform, googleUrl: null, cancelled: true });
      const a = anchors(html);
      expect(a.map((x) => x.text.replace(" (iPhone / Outlook)", ""))).toEqual(["הורד קובץ ביטול ליומן"]);
      expect(a[0]!.attrs).toMatch(/^class="btn"/);
      expect(html).toMatch(/<span data-cal-ios-hint hidden>/);
    }
  });
});
