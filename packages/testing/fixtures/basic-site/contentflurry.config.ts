import { defineConfig } from "@contentflurry/core";
import { f } from "@contentflurry/schema";

export default defineConfig({
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "@contentflurry/theme-starter",
  plugins: [],
  content: {
    sermons: {
      route: "/sermons/:slug",
      titleField: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ required: true, unique: true }),
        preachedOn: f.datetime({ indexed: true }),
        video: f.url(),
      },
    },
  },
});
