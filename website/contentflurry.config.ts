// ContentFlurry's own website, built with ContentFlurry. The guides are Markdown files in
// content/guides; `pnpm website:build` loads them into a fresh site and exports it as plain files.
export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "./theme",
  plugins: [],
  content: {
    guides: {
      one: "Guide",
      url: "/guides/:slug",
      titleField: "title",
      fields: {
        title: { kind: "text", required: true },
        slug: { kind: "slug", indexed: true, unique: true, required: true },
        summary: { kind: "text", multiline: true },
        section: { kind: "text" },
        order: { kind: "number", int: true, indexed: true },
        body: { kind: "richText" },
      },
    },
  },
};
