import type { Doc, LayoutProps } from "@contentflurry/theme-sdk";

/** What most components here need from the page. */
export type Page = Pick<LayoutProps, "content" | "options">;

/** What comes along with each post of a list: its categories, and its cover as a picture. */
export const along = { categories: true, cover: true } as const;

/** How to find posts for a list. `how` says how many, and brings `along` with each post. */
export type Find = (how: { limit: number; with: typeof along }) => PromiseLike<Doc[]>;

/**
 * For a list of any kind, where not every kind has a cover: each item's categories, and its cover
 * as a picture when it has one.
 */
export const anyKind =
  (
    { content }: Page,
    find: (how: { limit: number; with: { categories: true } }) => PromiseLike<Doc[]>,
  ): Find =>
  async ({ limit }) => {
    const items = await find({ limit, with: { categories: true } });
    for (const item of items)
      if (typeof item.cover === "string") item.cover = await content.media.get(item.cover);
    return items;
  };

/** Posts in the order the owner put them, with new ones first; newest first if they didn't. */
export const postsInOrder =
  ({ content }: Page): Find =>
  (how) =>
    content.posts.find({ ...how, sort: { order: 1 } });

/** The category to show on a post: the most specific one, skipping catch-alls used by every post. */
export function mainCategory(post: Doc, counts: Counts): Doc | undefined {
  const many = (c: Doc) => counts.get(c.id) ?? 0;
  const found: Doc[] = (post.categories ?? []).filter((c: Doc) => many(c) < counts.total);
  return found.sort((a, b) => many(a) - many(b))[0];
}

export type Counts = Map<string, number> & { total: number };

/** For a list that isn't of posts, where no category is a catch-all. */
export const noCounts: Counts = Object.assign(new Map<string, number>(), { total: 0 });

/** How many of the latest posts each category has, and how many posts that is. Reads only their categories. */
export async function categoryCounts({ content }: Page): Promise<Counts> {
  const posts = await content.posts.find({
    sort: { publishedAt: -1 },
    limit: 200,
    fields: { categories: true },
  });
  const counts = Object.assign(new Map<string, number>(), { total: posts.length });
  for (const { categories } of posts)
    for (const id of categories ?? []) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

interface Node {
  type: string;
  attrs?: Record<string, unknown>;
  content?: Node[];
}

function first(node: Node | undefined, type: string): Node | undefined {
  if (!node) return undefined;
  if (node.type === type) return node;
  for (const c of node.content ?? []) {
    const found = first(c, type);
    if (found) return found;
  }
  return undefined;
}

/** A picture for a post read with its cover along: the cover, else the first image in its text. */
export function pictureOf(post: Doc): { url: string; alt: string; srcset: string } | null {
  const cover = post.cover;
  if (cover?.url) return { url: cover.url, alt: cover.alt, srcset: cover.srcset ?? "" };
  const img = first(post.body as Node | undefined, "image");
  return typeof img?.attrs?.src === "string"
    ? {
        url: img.attrs.src,
        alt: String(img.attrs.alt ?? ""),
        srcset: typeof img.attrs.srcset === "string" ? img.attrs.srcset : "",
      }
    : null;
}

/** The first video in a post, if it opens with one. */
export function videoOf(post: Doc): string | null {
  const body = post.body as Node | undefined;
  const firstBlocks = (body?.content ?? []).slice(0, 3);
  const embed = firstBlocks.find((n) => n.type === "embed");
  return typeof embed?.attrs?.url === "string" ? embed.attrs.url : null;
}

/** Plain text split into text and web addresses, so a theme can make the addresses links. */
export function textParts(text: string): { text: string; url?: string }[] {
  const parts: { text: string; url?: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)]/g)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });
    parts.push({ text: m[0], url: m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
