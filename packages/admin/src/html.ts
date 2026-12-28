import { type Broker, typeName as label, pagePolicy } from "@contentflurry/core";
import { type html, raw } from "hono/html";

export type Html = ReturnType<typeof html>;

// Theme output shown in the admin: same limits as the public site, and it can't submit forms.
export const previewCsp = `${pagePolicy("'none'")}; frame-ancestors 'self'`;

export const singular = (s: string) => label(s).toLowerCase();
/** What this site calls its kinds of content: `singular` in the middle of a sentence, `plural` as a title. */
export const typeWords = (broker: Broker) => ({
  singular: (type: string) => broker.kinds.called(type).one.toLowerCase(),
  plural: (type: string) => broker.kinds.called(type).many,
  /** What to call one item: its title, or its address when it has none. */
  titleOf: (item: { type: string; slug: string | null; [field: string]: unknown }) =>
    String(item[broker.types[item.type]?.titleField ?? "title"] ?? item.name ?? item.slug ?? "") ||
    "Untitled",
});
export const statusLabel = (s: string) =>
  ({
    draft: "Draft",
    published: "Live",
    published_with_changes: "Live, with changes",
    archived: "Unpublished",
  })[s] ?? s;
// Line icons for the sidebar, drawn inline (no icon font or third-party request).
const iconPaths: Record<string, string> = {
  Home: '<path d="M3 10.5 12 3l9 7.5V21H3z"/>',
  Content: '<path d="M5 3h10l4 4v14H5z"/><path d="M9 12h6M9 16h6"/>',
  Design:
    '<circle cx="12" cy="12" r="9"/><circle cx="8.5" cy="10" r="1.2"/><circle cx="15.5" cy="10" r="1.2"/><circle cx="12" cy="15.5" r="1.2"/>',
  Plugins: '<path d="M9 3v4M15 3v4M6 7h12v5a6 6 0 0 1-12 0zM12 18v3"/>',
  Staff:
    '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
  Audience:
    '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 17a3.5 3.5 0 0 1 7 0M15 10h3M15 14h3"/>',
  Settings:
    '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
  Report: '<path d="M4 20V10M10 20V4M16 20v-7M2 20h20"/>',
  "Site health": '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  "View site": '<path d="M14 4h6v6M20 4 10 14M18 14v6H4V6h6"/>',
  Add: '<path d="M12 5v14M5 12h14"/>',
  Check: '<path d="m4 12.5 5 5L20 6.5"/>',
  More: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  PDF: '<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/>',
  Search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  Filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
};
export const icon = (name: string) =>
  iconPaths[name]
    ? raw(`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${iconPaths[name]}</svg>`)
    : "";
export const initials = (name: string) =>
  name
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("") || "?";
