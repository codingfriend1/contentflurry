import { defineConfig } from "@contentflurry/core";

export default defineConfig({
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "@contentflurry/theme-starter",
  plugins: [],
  types: {
    post: { kind: "collection", route: "/blog/:slug" },
    page: { kind: "collection", route: "/:slug" },
  },
});
