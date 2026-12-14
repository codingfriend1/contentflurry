import { getSchema } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { extensions } from "./extensions.ts";
import { normalizeDoc } from "./normalize.ts";

export const schema = getSchema(extensions);

/**
 * Whether the editor can hold this document without changing it. If not (an inline image, an
 * attribute it doesn't know), the admin keeps the Markdown box for it, so nothing is lost.
 */
export function fitsEditor(doc: unknown): boolean {
  // An empty document is fine: the editor starts it with an empty paragraph.
  if (!normalizeDoc(doc as { content?: unknown[] }).content) return true;
  try {
    const node = PMNode.fromJSON(schema, doc);
    node.check();
    return stable(normalizeDoc(node.toJSON())) === stable(normalizeDoc(doc));
  } catch {
    return false;
  }
}

/** JSON with keys in a fixed order, so key order alone never makes two documents differ. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}
