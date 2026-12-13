// @ts-check
import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";

// כתובת האתר הציבורית. תוגדר בשער 3 כשייבחר דומיין (משתנה בנייה PUBLIC_SITE_URL).
// עד אז האתר רץ על כתובת זמנית של Cloudflare ואינו נסרק (ראו src/pages/robots.txt.ts).
const site = process.env.PUBLIC_SITE_URL || undefined;

export default defineConfig({
  site,
  // דפים ציבוריים נבנים מראש (סטטיים). דפים עם מידע אישי מסומנים prerender = false.
  output: "static",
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
