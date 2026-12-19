import { defineTheme } from "@contentflurry/theme-sdk";
import { Shell } from "./components/Shell.tsx";
import { Archive, List } from "./layouts/Archive.tsx";
import { Article } from "./layouts/Article.tsx";
import { Home } from "./layouts/Home.tsx";
import { NotFound, Page } from "./layouts/Page.tsx";
import { Search } from "./layouts/Search.tsx";

export default defineTheme({
  Document: Shell,
  layouts: {
    home: Home,
    posts: Article,
    pages: Page,
    categories: Archive,
    tags: Archive,
    list: List,
    search: Search,
    default: Page,
    notFound: NotFound,
  },
  blocks: {
    "key-points": ({ children }) => <aside class="key-points">{children}</aside>,
  },
  title: (doc, ctx) => {
    const site = String(ctx.site.title ?? "My site");
    if (ctx.search)
      return ctx.search.query ? `Search: ${ctx.search.query} | ${site}` : `Search | ${site}`;
    const own = doc ? String(doc.data.title ?? doc.data.name ?? "") : "";
    return own
      ? `${own} | ${site}`
      : `${site} | ${String(ctx.site.tagline ?? "")}`.replace(/ \| $/, "");
  },
});
