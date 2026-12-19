import { defineTheme } from "@contentflurry/theme-sdk";
import { Shell } from "./components/Shell.tsx";
import { Guide } from "./layouts/Guide.tsx";
import { Home } from "./layouts/Home.tsx";
import { NotFound, Page } from "./layouts/Page.tsx";

export default defineTheme({
  Document: Shell,
  layouts: { home: Home, guides: Guide, page: Page, default: Page, notFound: NotFound },
  title: (doc, ctx) => {
    const site = String(ctx.site.title ?? "ContentFlurry");
    const own = doc ? String(doc.data.title ?? "") : "";
    return own ? `${own} · ${site}` : `${site}: ${String(ctx.site.tagline ?? "")}`;
  },
});
