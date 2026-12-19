import type { DocData, RenderContext } from "@contentflurry/theme-sdk";

export const repo = "https://github.com/codingfriend1/contentflurry";

/** Guides in reading order, grouped by their section, sections in the order they first appear. */
export function guideSections(ctx: RenderContext): { name: string; guides: DocData[] }[] {
  const guides = ctx.query("guides", { orderBy: ["order", "asc"], limit: 200 });
  const sections: { name: string; guides: DocData[] }[] = [];
  for (const g of guides) {
    const name = String(g.data.section ?? "Guides");
    let s = sections.find((x) => x.name === name);
    if (!s) {
      s = { name, guides: [] };
      sections.push(s);
    }
    s.guides.push(g);
  }
  return sections;
}
