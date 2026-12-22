import { describe, expect, it } from "vitest";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { images, type SiteImage } from "../src/config/images";

// החריצים והמידות לפי docs/design.md, סעיף 6.
const publicDir = join(import.meta.dirname, "..", "public");
const fileOf = (src: string) => join(publicDir, src);

const slots: Record<string, { width: number; height: number; maxKB: number }> = {
  hero: { width: 1600, height: 1067, maxKB: 180 },
  heroMobile: { width: 720, height: 1280, maxKB: 100 },
  visit: { width: 1600, height: 1067, maxKB: 200 },
  visitMobile: { width: 720, height: 1280, maxKB: 120 },
  map: { width: 1200, height: 750, maxKB: 60 },
  og: { width: 1200, height: 630, maxKB: 120 },
};

function expectFile(src: string, maxKB?: number) {
  const file = fileOf(src);
  expect(existsSync(file), `missing ${src}`).toBe(true);
  const kb = statSync(file).size / 1024;
  expect(kb, `${src} is empty`).toBeGreaterThan(0);
  if (maxKB) expect(kb, `${src} is ${kb.toFixed(0)}KB, max ${maxKB}KB`).toBeLessThanOrEqual(maxKB);
}

describe("תמונות לפי חריצי design.md", () => {
  it("כל החריצים קיימים, ואין חריצים מיותרים", () => {
    expect(Object.keys(images).sort()).toEqual([...Object.keys(slots), "gallery"].sort());
  });

  for (const [key, spec] of Object.entries(slots)) {
    it(`${key}: מידות, קובץ קיים ומשקל בתקציב`, () => {
      const img = images[key as keyof typeof images] as SiteImage;
      expect([img.width, img.height]).toEqual([spec.width, spec.height]);
      expectFile(img.src, spec.maxKB);
      if (img.avif) expectFile(img.avif, spec.maxKB);
    });
  }

  it("צילומי האווירה (פתיח, ביקור) עם alt ריק ו-AVIF + WebP", () => {
    for (const key of ["hero", "heroMobile", "visit", "visitMobile"] as const) {
      expect(images[key].alt).toBe("");
      expect(images[key].src).toMatch(/\.webp$/);
      expect(images[key].avif).toMatch(/\.avif$/);
    }
  });

  it("גלריה: 6 תמונות ריבועיות עם alt תיאורי", () => {
    expect(images.gallery).toHaveLength(6);
    for (const img of images.gallery) {
      expect(img.width).toBe(img.height);
      expect(img.alt.length).toBeGreaterThan(0);
      expectFile(img.src, 70);
    }
  });

  it("מפה: תמונה אמיתית (AVIF + WebP, 8:5), עם alt תיאורי, בלי ה-SVG הזמני", () => {
    expect(images.map.src).toBe("/images/map.webp");
    expect(images.map.avif).toBe("/images/map.avif");
    expect(images.map.width / images.map.height).toBeCloseTo(8 / 5);
    expect(images.map.alt).toContain("הרב קוק 6");
    expect(existsSync(fileOf("/images/map.svg"))).toBe(false);
  });
});
