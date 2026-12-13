import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

// בדיקת זמינות בסיסית (לניטור): האתר עונה ומסד הנתונים נגיש. בלי מידע אישי.
export const prerender = false;

export const GET: APIRoute = async () => {
  const e = env as { DB?: D1Database; APP_ENV?: string };
  let db = "missing";
  let schema = "unknown";
  try {
    if (e.DB) {
      await e.DB.prepare("SELECT 1").first();
      db = "ok";
      // האם המיגרציות הורצו (טבלת services קיימת)
      const t = await e.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'services'").first();
      schema = t ? "ok" : "not-migrated";
    }
  } catch {
    db = "error";
  }
  const ok = db === "ok" && schema === "ok";
  return new Response(JSON.stringify({ ok, env: e.APP_ENV ?? "unknown", db, schema }), {
    status: ok ? 200 : 503,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
};
