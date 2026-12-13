import type { APIRoute } from "astro";

// עד שער 3 (אין דומיין קבוע) – חוסמים סריקה לגמרי, כדי ש-staging לא ייכנס לגוגל.
// בבניית production עם PUBLIC_SITE_URL: מאפשרים סריקה, חוץ מעמודים אישיים וניהול.
export const GET: APIRoute = ({ site }) => {
  const indexable = Boolean(import.meta.env.PUBLIC_SITE_URL) && site;
  const body = indexable
    ? [
        "User-agent: *",
        "Disallow: /my",
        "Disallow: /admin",
        "Disallow: /book/done",
        "",
        `Sitemap: ${new URL("/sitemap.xml", site).href}`,
        "",
      ].join("\n")
    : ["User-agent: *", "Disallow: /", ""].join("\n");
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
