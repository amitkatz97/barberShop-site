import { describe, expect, it } from "vitest";
import { applySecurityHeaders, securityHeaders, staticHeadersFile } from "../src/lib/security-headers";

describe("כותרות אבטחה", () => {
  it("HSTS רק עם דומיין קבוע (PUBLIC_SITE_URL)", () => {
    expect(securityHeaders(undefined)["Strict-Transport-Security"]).toBeUndefined();
    expect(securityHeaders("https://kobi.example")["Strict-Transport-Security"]).toBe("max-age=31536000");
  });

  it("Permissions-Policy מינימלי בלי interest-cohort", () => {
    const pp = securityHeaders(undefined)["Permissions-Policy"];
    expect(pp).toBe("camera=(), microphone=(), geolocation=(), browsing-topics=()");
    expect(pp).not.toContain("interest-cohort");
  });

  it("לא דורס כותרת שהעמוד הגדיר, ועובד גם על כותרות immutable", () => {
    const res = applySecurityHeaders(new Response("x", { headers: { "Referrer-Policy": "no-referrer" } }), "https://kobi.example");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
    const redirect = applySecurityHeaders(Response.redirect("https://kobi.example/x", 302), undefined);
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("Location")).toBe("https://kobi.example/x");
    expect(redirect.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("_headers: כלל לכל האתר + מטמון לפונטים ולתמונות; בלי Cache-Control ל-/_astro (ה-adapter מוסיף)", () => {
    const f = staticHeadersFile(undefined);
    expect(f.startsWith("/*\n  X-Content-Type-Options: nosniff\n")).toBe(true);
    expect(f).toContain("/fonts/*\n  Cache-Control: public, max-age=31536000, immutable");
    expect(f).toContain("/images/*\n  Cache-Control: public, max-age=86400, must-revalidate");
    expect(f).not.toContain("/_astro/");
    expect(f).not.toContain("Strict-Transport-Security");
    // Cache-Control לא מוגדר בכלל ה-/* (Cloudflare מחבר ערכים כפולים בפסיק)
    expect(f.split("\n\n")[0]).not.toContain("Cache-Control");
    expect(staticHeadersFile("https://kobi.example")).toContain("  Strict-Transport-Security: max-age=31536000\n");
  });
});
