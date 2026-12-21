/// <reference types="vitest/config" />
import { getViteConfig } from "astro/config";

// getViteConfig: כדי שבדיקות יוכלו לרנדר רכיבי .astro (Astro Container API).
export default getViteConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
