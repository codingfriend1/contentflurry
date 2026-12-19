import { defineTheme } from "@contentflurry/theme-sdk";
import { Shell } from "./components/Shell.tsx";
import { Archive, Article, Home, List, NotFound, Page, Search } from "./layouts/index.tsx";

export default defineTheme({
  Document: Shell,
  layouts: {
    home: Home,
    default: Page,
    notFound: NotFound,
    posts: Article,
    pages: Page,
    categories: Archive,
    tags: Archive,
    list: List,
    search: Search,
  },
  title: (doc, ctx) => {
    const site = String(ctx.site.title ?? "My site");
    const own = doc ? String(doc.data.title ?? doc.data.name ?? "") : "";
    return own ? `${own} · ${site}` : site;
  },
});
