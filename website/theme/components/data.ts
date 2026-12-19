import type { Content, Doc } from "@contentflurry/theme-sdk";

export const repo = "https://github.com/codingfriend1/contentflurry";

/** Guides in reading order, grouped by their section, sections in the order they first appear. */
export async function guideSections(content: Content) {
  const guides = await content.guides.find({
    sort: { order: 1 },
    limit: 200,
    fields: { title: true, section: true, summary: true },
  });
  const sections: { name: string; guides: Doc[] }[] = [];
  for (const g of guides) {
    const name = g.section ?? "Guides";
    let s = sections.find((x) => x.name === name);
    if (!s) {
      s = { name, guides: [] };
      sections.push(s);
    }
    s.guides.push(g);
  }
  return sections;
}
