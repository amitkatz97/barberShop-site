import { env } from "cloudflare:workers";
import { getAuthConfig, type AdminAuthConfig, type AdminAuthEnv } from "./auth";

/** הגדרות ההתחברות מהסודות של ה-Worker (או מ-.dev.vars בפיתוח מקומי). null = לא הוגדר. */
export function adminAuthConfig(): AdminAuthConfig | null {
  return getAuthConfig(env as AdminAuthEnv);
}
