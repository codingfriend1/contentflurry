import type { Content, Doc } from "@contentflurry/theme-sdk";

export const repo = "https://github.com/codingfriend1/contentflurry";

export interface Section {
  name: string;
  pages: Doc[];
}

/** Guides or docs in reading order, grouped by their section, sections in the order they first appear. */
export async function sectionsOf(content: Content, type: "guides" | "docs"): Promise<Section[]> {
  const pages = await content[type].find({
    sort: { order: 1 },
    limit: 200,
    fields: { title: true, section: true, summary: true },
  });
  const sections: Section[] = [];
  for (const page of pages) {
    const name = page.section;
    let section = sections.find((s) => s.name === name);
    if (!section) {
      section = { name, pages: [] };
      sections.push(section);
    }
    section.pages.push(page);
  }
  return sections;
}
