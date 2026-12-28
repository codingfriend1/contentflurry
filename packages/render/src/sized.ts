import type { Broker } from "@contentflurry/core";
import { blockHtml, cleanHtml, htmlToText } from "@contentflurry/text";
import { renderPrincipal } from "./viewers.ts";

/**
 * Adds the smaller copies of library images (`srcset`) and their size to rich text image nodes,
 * so themes can send phones a small file and reserve the image's space. HTML blocks are cleaned
 * here, on the way to the theme, so a theme never sees the HTML as it was saved.
 */
export function sized(broker: Broker, value: unknown, tags: Set<string>): unknown {
  if (Array.isArray(value)) return value.map((v) => sized(broker, v, tags));
  if (!value || typeof value !== "object") return value;
  const node = value as Record<string, unknown>;
  const attrs = node.attrs as Record<string, unknown> | undefined;
  if (node.type === "legacyHtml") {
    const html = cleanHtml(blockHtml(node));
    return { type: "legacyHtml", attrs: { html, text: htmlToText(html) } };
  }
  if (node.type === "image" && typeof attrs?.mediaId === "string") {
    tags.add(`media:${attrs.mediaId}`);
    const m = broker.images.get(renderPrincipal, attrs.mediaId);
    if (!m) return node;
    return {
      ...node,
      attrs: {
        ...attrs,
        ...(m.srcset ? { srcset: m.srcset } : {}),
        width: attrs.width ?? m.width,
        height: attrs.height ?? m.height,
      },
    };
  }
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, sized(broker, v, tags)]));
}
