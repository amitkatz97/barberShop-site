import type { APIRoute } from "astro";

// F9: דף הבית של הניהול הוא היומן (המסך שהספר פותח הכי הרבה). /admin נשאר הכתובת הקבועה –
// אליה מגיעים אחרי התחברות, מהאייקון במסך הבית (manifest) ומהתראות push – ומפנה ליומן של היום.
// הסשן נבדק ב-src/middleware.ts.
export const prerender = false;

export const GET: APIRoute = ({ url }) =>
  new Response(null, { status: 303, headers: { Location: `/admin/appointments${url.search}` } });
