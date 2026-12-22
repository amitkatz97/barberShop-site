import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// הבדיקה רצה אחרי `astro build` (npm test עושה את שניהם).
// @astrojs/cloudflare כותב את הפלט בפורמט Build Output של Cloudflare (זה מה ש-cf deploy מעלה).
const clientDir = join(import.meta.dirname, "..", ".cloudflare", "output", "v1", "workers", "default", "assets");

function findIndexHtml(): string {
  const file = join(clientDir, "index.html");
  if (!existsSync(file)) throw new Error(`index.html not found under ${clientDir}. Run "npm run build" first.`);
  return file;
}

describe("דף הבית נבנה", () => {
  const html = readFileSync(findIndexHtml(), "utf-8");

  it("בעברית ומימין לשמאל", () => {
    expect(html).toMatch(/<html[^>]*lang="he"/);
    expect(html).toMatch(/<html[^>]*dir="rtl"/);
  });

  it("שם העסק כטקסט וכפתור קבע תור", () => {
    expect(html).toContain("קובי טולדנו");
    expect(html).toMatch(/href="\/book"[^>]*>קבע תור</);
    expect(html).toContain('href="/my"');
  });

  it("סוגי התספורת נטענים מהמסד (server island), לא כטקסט קבוע; בלי שום אזכור של מחיר", () => {
    expect(html).toContain("server-island");
    expect(html).toContain("/_server-islands/ServicesLive");
    // אין רשימה קבועה בבנייה – שינוי באדמין מופיע בלי בנייה מחדש (F8)
    expect(html).not.toContain("svc__item");
    expect(html).not.toContain("₪");
    expect(html).not.toContain("מחיר:");
    // בלי JavaScript / עד שהרשימה נטענת: קישור לקביעת תור
    expect(html).toMatch(/class="svc-loading"[\s\S]*?href="\/book"/);
    // ה-fallback ניטרלי: לא "טוען…" קבוע כשאין JS או כשהטעינה נכשלה
    expect(html).not.toContain("טוען את סוגי התספורת");
  });

  it("שעות הפתיחה נטענות מהזמינות במסד (server island), לא כטקסט קבוע", () => {
    expect(html).toContain("/_server-islands/OpeningHours");
    expect(html).not.toContain("שעות הפתיחה יתעדכנו בקרוב"); // הטקסט הזמני רק מהשרת, כשאין שעות
  });

  it("כתובת, טלפון זמני וכפתורי חיוג/וואטסאפ לא פעילים", () => {
    expect(html).toContain("הרב קוק 6, טבריה");
    expect(html).toContain("הטלפון יתעדכן בקרוב");
    expect(html).not.toContain("tel:");
    expect(html).not.toContain("wa.me");
    expect(html.match(/<button[^>]*disabled[^>]*>(חיוג|וואטסאפ)</g)?.length).toBe(2);
    // הכפתורים המושבתים מקושרים להסבר "הטלפון יתעדכן בקרוב"
    expect(html.match(/<button[^>]*disabled[^>]*aria-describedby="phone-status"[^>]*>(חיוג|וואטסאפ)</g)?.length).toBe(2);
    expect(html).toMatch(/<span id="phone-status"[^>]*>הטלפון יתעדכן בקרוב<\/span>/);
  });

  it("כל התמונות קיימות כקבצים (אין תמונה שבורה)", () => {
    const srcs = [...html.matchAll(/<img[^>]*src="([^"]+)"/g)].map((m) => m[1]!);
    expect(srcs.length).toBeGreaterThan(0);
    for (const src of srcs) {
      const file = join(clientDir, src);
      expect(existsSync(file) && statSync(file).size > 0, `missing image ${src}`).toBe(true);
    }
  });

  it("נתוני Schema לעסק מקומי, עם המיקום המדויק", () => {
    expect(html).toContain('"@type":"HairSalon"');
    expect(html).toContain('"geo":{"@type":"GeoCoordinates","latitude":32.77742,"longitude":35.510745}');
  });

  it("Schema בלי שעות פתיחה (הן מהמסד ומשתנות – עותק סטטי היה מתיישן), ובלי טלפון כל עוד אין", () => {
    const ld = JSON.parse(/<script type="application\/ld\+json">([^<]*)<\/script>/.exec(html)![1]!);
    expect(ld.openingHoursSpecification).toBeUndefined();
    expect(ld.openingHours).toBeUndefined();
    expect(ld.telephone).toBeUndefined();
    expect(ld.address.streetAddress).toBe("הרב קוק 6");
  });

  it("LCP: טעינה מוקדמת רק לתמונת הפתיח שמתאימה למסך (AVIF), והתמונה עצמה בעדיפות גבוהה", () => {
    expect(html).toContain('<link rel="preload" as="image" href="/images/hero-mobile.avif" type="image/avif" media="(max-width: 47.99rem)" fetchpriority="high">');
    expect(html).toContain('<link rel="preload" as="image" href="/images/hero.avif" type="image/avif" media="(min-width: 48rem)" fetchpriority="high">');
    expect(html.match(/rel="preload" as="image"/g)).toHaveLength(2);
    expect(html).toMatch(/<img src="\/images\/hero\.webp"[^>]*fetchpriority="high"/);
  });

  it("המפה בלי figure (השם הנגיש לא יוצא מהקרדיט)", () => {
    expect(html).not.toContain("<figure");
    expect(html).toMatch(/<p class="visit__credit"/);
  });

  it("כרטיס ביקור: ניווט ב-Google Maps וב-Waze, מפה קבועה עם קרדיט OSM, בלי הטמעה של גוגל", () => {
    const gmaps = "https://www.google.com/maps/dir/?api=1&amp;destination=32.777420%2C35.510745";
    const waze = "https://waze.com/ul?ll=32.777420,35.510745&amp;navigate=yes";
    const links = [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)];
    const gm = links.filter((m) => m[1] === gmaps);
    const wz = links.filter((m) => m[1] === waze);
    expect(gm.length).toBe(2); // התמונה + הכפתור
    expect(wz.length).toBe(1);
    for (const m of [...gm, ...wz]) {
      expect(m[0]).toContain('target="_blank"');
      expect(m[0]).toContain('rel="noopener"');
      expect(m[2]).toContain("(נפתח באפליקציה או בחלון חדש)");
    }
    expect(wz[0]![2]).toContain("ניווט ב-Waze");
    expect(gm.some((m) => m[2]!.includes("ניווט ב-Google Maps"))).toBe(true);
    expect(html).toMatch(/<a[^>]*href="https:\/\/www\.openstreetmap\.org\/copyright"[^>]*dir="ltr"[^>]*>© OpenStreetMap contributors/);
    expect(html).toContain('srcset="/images/map.avif"');
    expect(html).toContain('alt="מפה: המספרה ברחוב הרב קוק 6, טבריה"');
    // אין iframe, סקריפט או API של גוגל מפות, ואין יותר "פתח במפות" יחיד
    expect(html).not.toMatch(/<iframe/i);
    expect(html).not.toMatch(/maps\.googleapis\.com|google\.com\/maps\/embed|<script[^>]*google/i);
    expect(html).not.toContain("פתח במפות");
  });
});

describe("staging לא נסרק", () => {
  it("robots.txt חוסם הכל כשאין PUBLIC_SITE_URL", () => {
    const robots = readFileSync(join(clientDir, "robots.txt"), "utf-8");
    expect(robots).toContain("Disallow: /");
  });

  it("העמודים הסטטיים נבנו; /my רץ בשרת (F10: מידע אישי, no-store)", () => {
    expect(existsSync(join(clientDir, "my", "index.html"))).toBe(false);
    for (const p of ["accessibility", "privacy"]) {
      expect(existsSync(join(clientDir, p, "index.html")), p).toBe(true);
    }
  });
});

describe("עמוד ההזמנה רץ בשרת (F2/F3: שעות פנויות חיות)", () => {
  it("אין /book סטטי – כל בקשה מחושבת מחדש", () => {
    expect(existsSync(join(clientDir, "book", "index.html"))).toBe(false);
    const bundle = join(clientDir, "..", "bundle");
    const code = readdirSync(join(bundle, "chunks"))
      .filter((f) => f.endsWith(".mjs"))
      .map((f) => readFileSync(join(bundle, "chunks", f), "utf-8"))
      .join("\n");
    expect(code).toContain("מתי נוח לך?");
    expect(code).toContain("private, no-store");
  });
});

describe("אישור התור רץ בשרת (F4: מידע אישי, no-store)", () => {
  it("אין /book/done סטטי", () => {
    expect(existsSync(join(clientDir, "book", "done", "index.html"))).toBe(false);
  });
});

describe("אזור הניהול לא נבנה כקבצים סטטיים", () => {
  it("אין שום קובץ תחת /admin בנכסים הסטטיים (כל עמוד עובר בשרת דרך בדיקת הסשן)", () => {
    expect(existsSync(join(clientDir, "admin"))).toBe(false);
  });
});

describe("מערכת העיצוב (docs/design.md)", () => {
  const html = readFileSync(findIndexHtml(), "utf-8");
  // עמוד פנימי עם כותרת אטומה. /book, /book/done ו-/my רצים בשרת ונבדקים ב-booking-render / my-pages
  const book = readFileSync(join(clientDir, "privacy", "index.html"), "utf-8");
  const astroDir = join(clientDir, "_astro");
  const css = readdirSync(astroDir)
    .filter((f) => f.endsWith(".css"))
    .map((f) => readFileSync(join(astroDir, f), "utf-8"))
    .join("\n");

  it("פונטים מאוחסנים מקומית; preload רק לשני קבצי ה-hebrew", () => {
    const preloads = [...html.matchAll(/<link[^>]*rel="preload"[^>]*as="font"[^>]*>/g)].map((m) => m[0]);
    expect(preloads).toHaveLength(2);
    expect(preloads.every((l) => /-hebrew-/.test(l))).toBe(true);
    for (const f of ["FrankRuhlLibre-hebrew-400-900", "FrankRuhlLibre-latin-400-900", "Heebo-hebrew-300-800", "Heebo-latin-300-800"]) {
      expect(existsSync(join(clientDir, "fonts", `${f}.woff2`)), f).toBe(true);
    }
    expect(html + css).not.toContain("fonts.googleapis.com");
  });

  it("[hidden] גובר על display של רכיבים (למשל .btn), וה-✓ לא נכנס לשם הנגיש", () => {
    expect(css).toMatch(/\[hidden\]\{display:none!important\}/);
    expect(css).toMatch(/content:"✓"\s*\/\s*""/);
  });

  it("בלי הזהב הישן, ועם צבע המותג ember", () => {
    expect(css.toLowerCase()).not.toContain("#d4a24c");
    expect(css.toLowerCase()).toContain("#e8893a");
  });

  it("בדיוק שני פרקי תמונה קבועה בדף הבית, ובלי background-attachment: fixed", () => {
    expect(html.match(/<section[^>]*class="stage"/g)?.length).toBe(2);
    expect(css).not.toMatch(/background-attachment:\s*fixed/);
    expect(css).not.toMatch(/100dvh/);
  });

  it("כפתור צף בדף הבית, ולא בעמוד ההזמנה", () => {
    expect(html).toContain('class="dock"');
    expect(existsSync(join(clientDir, "design-preview")), "design-preview נמחק").toBe(false);
  });

  it("הכותרת אטומה כברירת מחדל; הסקריפט שהופך אותה לשקופה – רק בדף הבית", () => {
    const header = (h: string) => h.match(/<header[^>]*>/)?.[0] ?? "";
    expect(header(html)).toMatch(/class="[^"]*site-header--solid/);
    expect(header(html)).not.toContain("is-over-hero");
    expect(html).toContain("IntersectionObserver");
    expect(html).toContain("data-header-overlay");
    expect(header(book)).toMatch(/class="[^"]*site-header--solid/);
    for (const p of ["accessibility", "privacy"]) {
      expect(readFileSync(join(clientDir, p, "index.html"), "utf-8"), p).not.toContain("IntersectionObserver");
    }
  });

  it("שם הלוגו הנגיש מכיל את הטקסט הגלוי (WCAG 2.5.3)", () => {
    const brand = html.match(/<a class="brand"[^>]*>[\s\S]*?<\/a>/)?.[0] ?? "";
    expect(brand).not.toContain("aria-label");
    expect(brand).toContain("קובי טולדנו");
    expect(brand).toContain("לדף הבית");
  });

  it("הכפתור הצף בתוך nav עם שם", () => {
    expect(html).toMatch(/<nav class="dock"[^>]*aria-label="קביעת תור"/);
  });

  it("קישור דילוג לתוכן", () => {
    expect(html).toMatch(/<a class="skip-link" href="#main">דלג לתוכן<\/a>/);
  });
});

describe("מדיניות פרטיות ותחזוקה", () => {
  const privacy = readFileSync(join(clientDir, "privacy", "index.html"), "utf-8");
  it("/privacy: העוגייה נוצרת גם אחרי קוד SMS נכון; יומני התפעול של Cloudflare", () => {
    expect(privacy).toContain("מזינים נכון את הקוד שנשלח ב-SMS");
    expect(privacy).toContain("יומני תפעול של Cloudflare");
    expect(privacy).toMatch(/כתובת ה-IP/);
  });

  it("ה-Worker שנבנה כולל Cron יומי ו-handler של scheduled לצד fetch", () => {
    const workerDir = join(clientDir, "..");
    const cfg = JSON.parse(readFileSync(join(workerDir, "worker.config.json"), "utf-8"));
    expect(cfg.triggers).toEqual([{ type: "scheduled", schedule: "17 * * * *" }]);
    const entry = readFileSync(join(workerDir, "bundle", "entry.mjs"), "utf-8");
    expect(entry).toMatch(/scheduled\(controller, env, ctx\)/);
    expect(entry).toContain("runDailyPurge");
  });
});

describe("כותרות לקבצים סטטיים (_headers)", () => {
  const headers = readFileSync(join(clientDir, "_headers"), "utf-8");
  it("כותרות אבטחה לכל האתר, מטמון לפונטים/תמונות, immutable ל-/_astro (מה-adapter) – בלי כפילות", () => {
    expect(headers).toMatch(/^\/\*\n  X-Content-Type-Options: nosniff\n  Content-Security-Policy: frame-ancestors 'none'\n  X-Frame-Options: DENY\n/);
    expect(headers).toContain("/fonts/*\n  Cache-Control: public, max-age=31536000, immutable");
    expect(headers).toContain("/images/*\n  Cache-Control: public, max-age=86400, must-revalidate");
    expect(headers.match(/^\/_astro\/\*$/gm)).toHaveLength(1);
    expect(headers.match(/^\/\*$/gm)).toHaveLength(1);
    // build רגיל (בלי PUBLIC_SITE_URL) – בלי HSTS
    expect(headers).not.toContain("Strict-Transport-Security");
  });

  it("קישורים פנימיים לעמודים סטטיים עם / בסוף (בלי 307)", () => {
    const html = readFileSync(findIndexHtml(), "utf-8");
    expect(html).toContain('href="/privacy/"');
    expect(html).toContain('href="/accessibility/"');
    expect(html).not.toMatch(/href="\/(privacy|accessibility)["#?]/);
  });
});
