import type { APIRoute } from "astro";
import { clearSessionCookie, logout, readSessionToken } from "../../lib/admin/auth";
import { adminAuthConfig } from "../../lib/admin/runtime";
import { getDb } from "../../lib/db";

// יציאה: מוחקת את הסשן במסד ואת העוגייה. רק POST (מהכפתור בכותרת), כדי שקישור חיצוני לא ינתק.
// הבדיקה שהבקשה מאותו מקור ושיש סשן – ב-src/middleware.ts.
export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  await logout(getDb(), adminAuthConfig(), readSessionToken(request.headers.get("Cookie")));
  return new Response(null, {
    status: 303,
    headers: { Location: "/admin/login?out=1", "Set-Cookie": clearSessionCookie() },
  });
};
