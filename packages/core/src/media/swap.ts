// Puts one image in another's place in a document's data, or takes it out. An image is named by its
// id in image fields, theme settings and rich text, and by its address in links and old HTML.

export interface SwapImage {
  id: string;
  url: string;
  alt: string;
  caption: string;
}

/** Stands for "leave this out" while the data is rewritten. */
const gone = Symbol("gone");

/** The same data with `from` replaced by `to`, or without it when `to` is null. */
export function swapImage<T>(data: T, from: SwapImage, to: SwapImage | null): T {
  const address = new RegExp(`/media/${from.id}/[^"'\\s<>()?#\\\\]+`, "g");
  const tag = new RegExp(`<img\\b[^>]*/media/${from.id}/[^>]*>`, "gi");

  const text = (s: string): string | typeof gone => {
    if (s === from.id) return to ? to.id : gone;
    if (!s.includes(`/media/${from.id}/`)) return s;
    if (to) return s.replace(address, to.url);
    // Old HTML loses the picture. A field that holds only the address is emptied.
    const without = s.replace(tag, "");
    return without.replace(address, "").trim() === "" ? "" : without;
  };

  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return text(value);
    if (Array.isArray(value)) return value.map(walk).filter((v) => v !== gone);
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    const attrs = node.attrs as Record<string, unknown> | undefined;
    const names = (v: unknown) =>
      typeof v === "string" && (v === from.id || v.includes(`/media/${from.id}/`));

    if (node.type === "image" && attrs && (names(attrs.mediaId) || names(attrs.src))) {
      if (!to) return gone;
      // The old words describe the old picture. A caption someone wrote for this page is theirs.
      const { width: _w, height: _h, ...rest } = attrs;
      const caption = attrs.caption === from.caption ? to.caption : attrs.caption;
      return {
        ...node,
        attrs: {
          ...rest,
          src: to.url,
          mediaId: to.id,
          alt: to.alt,
          ...(attrs.caption === undefined ? {} : { caption }),
        },
      };
    }
    // A link to the picture keeps its words.
    if (node.type === "link" && attrs && names(attrs.href) && !to) return gone;

    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(node)) {
      const next = walk(v);
      out[key] = next === gone ? null : next;
    }
    const had = node.content;
    if (Array.isArray(had) && had.length && !(out.content as unknown[]).length) {
      // Most blocks can't be empty; a paragraph can.
      if (node.type === "paragraph") delete out.content;
      else out.content = [{ type: "paragraph" }];
    }
    return out;
  };
  const result = walk(data);
  return (result === gone ? null : result) as T;
}

/** Whether data still names an image. */
export const namesImage = (data: unknown, id: string): boolean => JSON.stringify(data).includes(id);
