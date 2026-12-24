// ContentFlurry's own website, built with ContentFlurry. Guides for people with a site and docs for
// developers are Markdown files in content/guides and content/docs, and news is in content/news.
// `pnpm website:build` loads them into a fresh site and exports it as plain files.
import { f } from "@contentflurry/schema";

const fields = {
  title: f.text({ required: true }),
  slug: f.slug({ unique: true, required: true }),
  summary: f.text({ multiline: true }),
  section: f.text(),
  order: f.int({ indexed: true }),
  body: f.richText(),
};

export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "./theme",
  plugins: [],
  content: {
    guides: { one: "Guide", route: "/guides/:slug", titleField: "title", fields },
    docs: { label: "Docs", one: "Doc", route: "/docs/:slug", titleField: "title", fields },
  },
};
