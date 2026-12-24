import { defineTheme } from "@contentflurry/theme-sdk";
import { Shell } from "./components/Shell.tsx";
import { Guide } from "./layouts/Guide.tsx";
import { Home } from "./layouts/Home.tsx";
import { NewsPost } from "./layouts/News.tsx";
import { NotFound, Page } from "./layouts/Page.tsx";

export default defineTheme({
  Document: Shell,
  layouts: {
    home: Home,
    guides: Guide,
    docs: Guide,
    posts: NewsPost,
    default: Page,
    notFound: NotFound,
  },
  title: ({ doc, branding }) => {
    const { title: site = "ContentFlurry", tagline = "" } = branding;
    return doc?.title ? `${doc.title} · ${site}` : `${site}: ${tagline}`;
  },
});
