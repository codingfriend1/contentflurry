import type { Content, Doc } from "@contentflurry/theme-sdk";

export const repo = "https://github.com/codingfriend1/contentflurry";
/** A sample site where each visitor gets a private copy of the admin for an hour. */
export const demo = "https://demo.contentflurry.com/try";

export interface Section {
  name: string;
  pages: Doc[];
}
export interface Part {
  name: string;
  sections: Section[];
}

/** The menu beside every page: its parts, and the sections in each. A page says its section itself. */
const parts: [name: string, sections: string[]][] = [
  ["Start here", ["Concepts", "Getting started", "Work with AI"]],
  ["Build with code", ["API", "Themes", "Plugins", "More for plugins", "Examples", "Reference"]],
  ["Run your site", ["Write and publish", "Manage your site", "Ready-made plugins"]],
];

/** Every guide and every page of the docs, in the order of the menu. */
export async function menuOf(content: Content): Promise<Part[]> {
  const options = {
    sort: { order: 1 as const },
    limit: 200,
    fields: { title: true, section: true, summary: true, order: true } as const,
  };
  const pages: Doc[] = [
    ...(await content.guides.find(options)),
    ...(await content.docs.find(options)),
  ].sort((a, b) => a.order - b.order);
  const lost = pages.find((page) => !parts.some(([, names]) => names.includes(page.section)));
  if (lost) throw new Error(`The menu has no section "${lost.section}", for "${lost.title}"`);
  return parts.map(([name, names]) => ({
    name,
    sections: names.map((section) => ({
      name: section,
      pages: pages.filter((page) => page.section === section),
    })),
  }));
}
