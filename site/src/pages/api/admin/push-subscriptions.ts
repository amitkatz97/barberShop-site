import type { APIRoute } from "astro";
import { getDb } from "../../../lib/db";
import { handleSubscriptionApi } from "../../../lib/push/subscriptions";

// F6 – רישום / ביטול מכשיר להתראות (JSON מהדף /admin/notifications).
// סשן אדמין + Origin זהה נבדקים ב-src/middleware.ts (בלי סשן → 401, ממקור אחר → 403).
export const prerender = false;

const handle: APIRoute = async ({ request }) => {
  const { status, body } = await handleSubscriptionApi(getDb(), request);
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
};

export const POST = handle;
export const DELETE = handle;
