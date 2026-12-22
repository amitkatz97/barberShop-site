import { defineMiddleware } from "astro:middleware";
import {
  clearSessionCookie,
  getSession,
  isAdminPath,
  isPublicAdminPath,
  isSameOrigin,
  readSessionToken,
} from "./lib/admin/auth";
import { applySecurityHeaders } from "./lib/security-headers";

const SITE_URL: string | undefined = import.meta.env.PUBLIC_SITE_URL || undefined;

/**
 * כל תשובה מה-Worker מקבלת כותרות אבטחה (src/lib/security-headers.ts). כותרות שהעמוד הגדיר בעצמו נשארות.
 *
 * בנוסף, שומר על אזור הניהול (requirements F9: "אף עמוד ניהול לא נגיש בלי התחברות").
 * כל בקשה ל-/admin או ל-/api/admin נבדקת כאן בצד השרת, לפני שהעמוד רץ:
 * - בלי סשן תקף: עמוד → הפניה לטופס ההתחברות; API → 401.
 * - בקשה שמשנה מצב (POST וכו') ממקור אחר → 403 (CSRF).
 * - כל תשובה: בלי מטמון ובלי סריקה.
 */
export const onRequest = defineMiddleware(async (ctx, next) => {
  // עמודים שנבנו מראש מוגשים כקבצים סטטיים – הכותרות שלהם ב-_headers (astro.config.mjs)
  if (ctx.isPrerendered) return adminGuard(ctx, next);
  return applySecurityHeaders(await adminGuard(ctx, next), SITE_URL);
});

const adminGuard = async (ctx: Parameters<Parameters<typeof defineMiddleware>[0]>[0], next: () => Promise<Response>): Promise<Response> => {
  const { pathname } = ctx.url;
  if (!isAdminPath(pathname)) return next();

  const secure = (original: Response): Response => {
    let res = original;
    try {
      res.headers.set("Cache-Control", "private, no-store");
    } catch {
      // כותרות של Response.redirect() הן immutable – מעתיקים לתשובה חדשה
      res = new Response(original.body, original);
      res.headers.set("Cache-Control", "private, no-store");
    }
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    res.headers.set("Referrer-Policy", "same-origin");
    res.headers.set("X-Frame-Options", "DENY");
    return res;
  };
  const isApi = pathname.startsWith("/api/");

  if (ctx.isPrerendered) {
    // לא אמור לקרות: כל עמודי הניהול מוגדרים prerender = false. אם בכל זאת – לא מגישים.
    return secure(new Response("Not found", { status: 404 }));
  }

  const method = ctx.request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && !isSameOrigin(ctx.request, ctx.url)) {
    return secure(new Response("Forbidden", { status: 403 }));
  }

  // cloudflare:workers נטען רק כאן (לא בזמן בניית הדפים הסטטיים)
  const [{ adminAuthConfig }, { getDb }] = await Promise.all([import("./lib/admin/runtime"), import("./lib/db")]);
  const token = readSessionToken(ctx.request.headers.get("Cookie"));
  const session = token ? await getSession(getDb(), adminAuthConfig(), token) : null;
  ctx.locals.admin = session;

  if (!session && !isPublicAdminPath(pathname)) {
    if (isApi) {
      return secure(
        new Response(JSON.stringify({ error: "unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    const loginUrl = new URL("/admin/login", ctx.url);
    if (method === "GET" && pathname !== "/admin" && pathname !== "/admin/") loginUrl.searchParams.set("next", pathname + ctx.url.search);
    const res = new Response(null, { status: 303, headers: { Location: loginUrl.pathname + loginUrl.search } });
    // עוגייה שכבר לא בתוקף (פג תוקף / יציאה ממכשיר אחר) – מוחקים אותה
    if (token) res.headers.append("Set-Cookie", clearSessionCookie());
    return secure(res);
  }

  return secure(await next());
};
