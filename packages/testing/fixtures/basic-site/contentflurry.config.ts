import { defineConfig } from "@contentflurry/core";
import { f, type } from "@contentflurry/schema";

export default defineConfig({
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "@contentflurry/theme-starter",
  plugins: [],
  types: {
    sermon: type.collection({
      route: "/sermons/:slug",
      title: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ required: true, unique: true }),
        preachedOn: f.datetime({ indexed: true }),
        video: f.url(),
      },
    }),
  },
});
