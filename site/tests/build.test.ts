import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, statSync } from "node:fs";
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

  it("ארבעת סוגי התספורת, בלי שום אזכור של מחיר", () => {
    for (const name of ["תספורת מלאה", "רק שיער", "רק זקן", "תספורת ילד"]) {
      expect(html).toContain(name);
    }
    expect(html).not.toContain("₪");
    expect(html).not.toContain("מחיר:");
  });

  it("כתובת, טלפון זמני וכפתורי חיוג/וואטסאפ לא פעילים", () => {
    expect(html).toContain("הרב קוק 6, טבריה");
    expect(html).toContain("הטלפון יתעדכן בקרוב");
    expect(html).not.toContain("tel:");
    expect(html).not.toContain("wa.me");
    expect(html.match(/<button[^>]*disabled[^>]*>(חיוג|וואטסאפ)</g)?.length).toBe(2);
  });

  it("כל התמונות קיימות כקבצים (אין תמונה שבורה)", () => {
    const srcs = [...html.matchAll(/<img[^>]*src="([^"]+)"/g)].map((m) => m[1]!);
    expect(srcs.length).toBeGreaterThan(0);
    for (const src of srcs) {
      const file = join(clientDir, src);
      expect(existsSync(file) && statSync(file).size > 0, `missing image ${src}`).toBe(true);
    }
  });

  it("נתוני Schema לעסק מקומי", () => {
    expect(html).toContain('"@type":"HairSalon"');
  });
});

describe("staging לא נסרק", () => {
  it("robots.txt חוסם הכל כשאין PUBLIC_SITE_URL", () => {
    const robots = readFileSync(join(clientDir, "robots.txt"), "utf-8");
    expect(robots).toContain("Disallow: /");
  });

  it("כל עמודי ה-placeholder נבנו", () => {
    for (const p of ["book", "book/done", "my", "accessibility", "privacy"]) {
      expect(existsSync(join(clientDir, p, "index.html")), p).toBe(true);
    }
  });
});
