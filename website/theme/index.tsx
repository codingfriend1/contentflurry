import { defineTheme } from "@contentflurry/theme-sdk";
import { Shell } from "./components/Shell.tsx";
import { Guide } from "./layouts/Guide.tsx";
import { Home } from "./layouts/Home.tsx";
import { NotFound, Page } from "./layouts/Page.tsx";

export default defineTheme({
  Document: Shell,
  layouts: { home: Home, guides: Guide, docs: Guide, default: Page, notFound: NotFound },
  title: ({ doc, settings }) => {
    const { title: site = "ContentFlurry", tagline = "" } = settings.site;
    return doc?.title ? `${doc.title} · ${site}` : `${site}: ${tagline}`;
  },
});
