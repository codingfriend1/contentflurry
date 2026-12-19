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
  title: ({ doc, settings }) => {
    const site = settings.site.title ?? "My site";
    const own = doc?.title ?? doc?.name;
    return own ? `${own} · ${site}` : site;
  },
});
