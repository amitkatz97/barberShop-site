/**
 * F1 / SEO: תגיות שיתוף, canonical, Schema ו-noindex – עם דומיין (PUBLIC_SITE_URL / site) ובלעדיו.
 * הבנייה עצמה (בלי דומיין, כמו staging) נבדקת ב-build.test.ts.
 */
import { describe, expect, it } from "vitest";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import BaseLayout from "../src/layouts/BaseLayout.astro";
import Privacy from "../src/pages/privacy.astro";

async function render(site?: string, path = "/") {
  const c = await AstroContainer.create(site ? { astroConfig: { site } } : undefined);
  return c.renderToString(BaseLayout, { request: new Request(`https://x.example${path}`), props: { title: "בדיקה" } });
}

describe("תגיות שיתוף ו-canonical", () => {
  it("עם דומיין: canonical, og:url, og:image מלא (1200×630) ו-summary_large_image", async () => {
    const html = await render("https://kobi.example", "/privacy/");
    expect(html).toContain('<link rel="canonical" href="https://kobi.example/privacy/">');
    expect(html).toContain('<meta property="og:url" content="https://kobi.example/privacy/">');
    expect(html).toContain('<meta property="og:image" content="https://kobi.example/images/og.jpg">');
    expect(html).toContain('<meta property="og:image:width" content="1200">');
    expect(html).toContain('<meta property="og:image:height" content="630">');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(html).toContain('<meta property="og:site_name" content="קובי טולדנו עיצוב שיער">');
  });

  it("בלי דומיין (staging): בלי canonical ובלי og:image; כותרת ותיאור כן", async () => {
    const html = await render();
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain("og:image");
    expect(html).toContain('<meta name="twitter:card" content="summary">');
    expect(html).toContain("<title>בדיקה | קובי טולדנו עיצוב שיער</title>");
    expect(html).toMatch(/<meta name="description" content="[^"]+">/);
  });
});

describe("מדיניות פרטיות", () => {
  it("מה נאסף, למה, למי, כמה זמן, העוגייה ואיך מוחקים, ובקשת מחיקה – בלי 'בבנייה'", async () => {
    const c = await AstroContainer.create();
    const html = (await c.renderToString(Privacy)).replace(/ data-astro-cid-\w+/g, "");
    for (const s of [
      "שם, מספר טלפון נייד",
      "Cloudflare",
      "ספק SMS",
      "שירות מייל",
      "התראות push",
      "__Host-kt_device",
      "30 יום",
      "הסתר מהמכשיר הזה",
      "אחרי 24 שעות",
      "עוגיות פרסום או כלי מעקב",
      "לראות את הפרטים שנשמרו עליך, לתקן אותם או למחוק אותם",
      "הרב קוק 6, טבריה",
      "הטלפון יתעדכן בקרוב",
    ])
      expect(html, s).toContain(s);
    expect(html).not.toContain("העמוד הזה עוד בבנייה");
    // סימון הטיוטה – רק בהערה בקוד, לא בטקסט הגלוי
    expect(html.replace(/<!--[\s\S]*?-->/g, "")).not.toContain("טיוטה");
  });
});
