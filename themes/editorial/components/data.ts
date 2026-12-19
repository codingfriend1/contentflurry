import type { DocData, MediaData, RenderContext } from "@contentflurry/theme-sdk";

/** Posts in the order the owner put them, with new ones first; newest first if they didn't. */
export function postsInOrder(ctx: RenderContext, limit: number): DocData[] {
  return ctx.query("posts", { orderBy: ["postOrder", "asc"], limit });
}

/** The category to show on a post: the most specific one, skipping catch-alls used by every post. */
export function mainCategory(ctx: RenderContext, post: DocData, counts: Counts): DocData | null {
  const cats = ctx.linked(post, "categories").filter((c) => (counts.get(c.id) ?? 0) < counts.total);
  return cats.sort((a, b) => (counts.get(a.id) ?? 0) - (counts.get(b.id) ?? 0))[0] ?? null;
}

export type Counts = Map<string, number> & { total: number };

/** For a list that isn't of posts, where no category is a catch-all. */
export const noCounts: Counts = Object.assign(new Map<string, number>(), { total: 0 });

/** How many of the latest posts each category has, and how many posts that is. Reads only their categories. */
export function categoryCounts(ctx: RenderContext): Counts {
  const posts = ctx.query("posts", {
    orderBy: ["publishedAt", "desc"],
    limit: 200,
    fields: ["categories"],
  });
  const counts = Object.assign(new Map<string, number>(), { total: posts.length });
  for (const p of posts) {
    for (const id of Array.isArray(p.data.categories) ? (p.data.categories as string[]) : []) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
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

/** A picture for a post: its cover, else the first image in its text. */
export function pictureOf(
  ctx: RenderContext,
  post: DocData,
): { url: string; alt: string; srcset: string } | null {
  const cover: MediaData | null = post.data.cover ? ctx.media(post.data.cover) : null;
  if (cover) return { url: cover.url, alt: cover.alt, srcset: cover.srcset ?? "" };
  const img = first(post.data.body as Node | undefined, "image");
  return typeof img?.attrs?.src === "string"
    ? {
        url: img.attrs.src,
        alt: String(img.attrs.alt ?? ""),
        srcset: typeof img.attrs.srcset === "string" ? img.attrs.srcset : "",
      }
    : null;
}

/** The first video in a post, if it opens with one. */
export function videoOf(post: DocData): string | null {
  const body = post.data.body as Node | undefined;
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
