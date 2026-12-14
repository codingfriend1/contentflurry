import { defineTheme } from "@contentflurry/theme-sdk";
import { Shell } from "./components/Shell.tsx";
import { Archive } from "./layouts/Archive.tsx";
import { Article } from "./layouts/Article.tsx";
import { Home } from "./layouts/Home.tsx";
import { NotFound, Page } from "./layouts/Page.tsx";

export default defineTheme({
  Document: Shell,
  layouts: {
    home: Home,
    post: Article,
    page: Page,
    category: Archive,
    tag: Archive,
    default: Page,
    notFound: NotFound,
  },
  title: (doc, ctx) => {
    const site = String(ctx.site.title ?? "My site");
    const own = doc ? String(doc.data.title ?? doc.data.name ?? "") : "";
    return own
      ? `${own} | ${site}`
      : `${site} | ${String(ctx.site.tagline ?? "")}`.replace(/ \| $/, "");
  },
});
