/**
 * כותרות אבטחה לכל התשובות.
 * - תשובות מה-Worker (עמודים שרצים בשרת, API): מוגדרות ב-src/middleware.ts דרך applySecurityHeaders.
 * - קבצים סטטיים (עמודים שנבנו מראש, CSS, תמונות, פונטים): Workers Static Assets מגיש אותם בלי לעבור ב-Worker,
 *   ולכן הן מוגדרות בקובץ _headers שנוצר בבנייה (integration ב-astro.config.mjs, מאותה רשימה כאן).
 *
 * עדיין אין CSP מלא לסקריפטים: יש סקריפטים inline (Astro islands, הזמנת תור, כפתורי יומן), ו-CSP עם nonce/hash
 * דורש מעבר מסודר. כרגע רק frame-ancestors 'none' (מניעת הטמעה במסגרת).
 */
export const BASE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), browsing-topics=()",
};

/** HSTS רק כשיש דומיין קבוע (PUBLIC_SITE_URL). על workers.dev לא – הדומיין שם לא שלנו. בלי includeSubDomains/preload: הדומיין עוד לא נבחר. */
export const HSTS_VALUE = "max-age=31536000";

export function securityHeaders(siteUrl: string | undefined): Record<string, string> {
  return siteUrl ? { ...BASE_SECURITY_HEADERS, "Strict-Transport-Security": HSTS_VALUE } : { ...BASE_SECURITY_HEADERS };
}

/** קבצים סטטיים: פונטים (שמות קבועים, תוכן לא משתנה) – שנה; תמונות (שמות לא מגובבים) – יום, ואז אימות מחדש. /_astro/* מגובב – ה-adapter מוסיף immutable. */
export const STATIC_CACHE_RULES: ReadonlyArray<readonly [pattern: string, value: string]> = [
  ["/fonts/*", "public, max-age=31536000, immutable"],
  ["/images/*", "public, max-age=86400, must-revalidate"],
];

/** תוכן קובץ _headers של Cloudflare (Workers Static Assets). */
export function staticHeadersFile(siteUrl: string | undefined): string {
  const lines = ["/*", ...Object.entries(securityHeaders(siteUrl)).map(([k, v]) => `  ${k}: ${v}`)];
  for (const [pattern, value] of STATIC_CACHE_RULES) lines.push("", pattern, `  Cache-Control: ${value}`);
  return lines.join("\n") + "\n";
}

/**
 * מוסיף את הכותרות לתשובה מה-Worker. כותרת שהעמוד כבר הגדיר (למשל Referrer-Policy מחמיר יותר ב-/my או ב-/book/done)
 * נשארת כמו שהיא.
 */
export function applySecurityHeaders(original: Response, siteUrl: string | undefined): Response {
  let res = original;
  const entries = Object.entries(securityHeaders(siteUrl));
  try {
    for (const [k, v] of entries) if (!res.headers.has(k)) res.headers.set(k, v);
  } catch {
    // כותרות immutable (Response.redirect, fetch) – מעתיקים לתשובה חדשה
    res = new Response(original.body, original);
    for (const [k, v] of entries) if (!res.headers.has(k)) res.headers.set(k, v);
  }
  return res;
}
