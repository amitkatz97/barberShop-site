import type { APIRoute } from "astro";

// בשרת, כדי שהכתובות יתאימו לכתובת שהאתר רץ עליה כל עוד אין דומיין קבוע.
export const prerender = false;

// עמודים ציבוריים בלבד. עמודים אישיים (/my, /book/done) וניהול לא נכללים.
const PUBLIC_PATHS = ["/", "/book/", "/accessibility/", "/privacy/"];

export const GET: APIRoute = ({ site, url }) => {
  const base = site ?? new URL(url.origin);
  const urls = PUBLIC_PATHS.map((p) => `  <url><loc>${new URL(p, base).href}</loc></url>`).join("\n");
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
};
