// @ts-check
import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import { readFile, writeFile } from "node:fs/promises";
import { staticHeadersFile } from "./src/lib/security-headers.ts";

// כתובת האתר הציבורית. תוגדר בשער 3 כשייבחר דומיין (משתנה בנייה PUBLIC_SITE_URL).
// עד אז האתר רץ על כתובת זמנית של Cloudflare ואינו נסרק (ראו src/pages/robots.txt.ts).
const site = process.env.PUBLIC_SITE_URL || undefined;

/**
 * כותרות אבטחה ומטמון לקבצים הסטטיים (Workers Static Assets לא מעביר אותם ב-Worker/middleware).
 * כותב את _headers לתיקיית הפלט. ה-adapter מוסיף לאותו קובץ את כלל ה-immutable של /_astro/*,
 * ולכן קוראים את מה שכבר קיים ומוסיפים אליו (בלי תלות בסדר ה-hooks). ראו src/lib/security-headers.ts.
 * @type {import("astro").AstroIntegration}
 */
const staticHeaders = {
  name: "kt-static-headers",
  hooks: {
    "astro:build:done": async ({ dir }) => {
      const file = new URL("./_headers", dir);
      const existing = await readFile(file, "utf-8").catch(() => "");
      await writeFile(file, staticHeadersFile(site) + (existing ? "\n" + existing : ""));
    },
  },
};

export default defineConfig({
  site,
  // דפים ציבוריים נבנים מראש (סטטיים). דפים עם מידע אישי מסומנים prerender = false.
  output: "static",
  integrations: [staticHeaders],
  adapter: cloudflare({
    // התמונות הזמניות הן SVG בתיקיית public, אין צורך בעיבוד תמונות בשרת.
    imageService: "passthrough",
  }),
  // אין עדיין שימוש ב-Astro sessions. כשתיבנה התחברות אדמין (F8) נחליט אם להפעיל
  // (מפעיל KV binding בשם SESSION; KV כלול במסלול החינמי).
  session: false,
  build: {
    format: "directory",
  },
});
