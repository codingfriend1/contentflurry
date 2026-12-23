import type { ContentType, FieldDef } from "@contentflurry/schema";
import { textOf } from "../content/search.ts";

export const fieldLabel = (def: ContentType, field: string): string =>
  def.fields[field]?.label ??
  field
    .replace(/[_-]/g, " ")
    .replace(/^\w/, (m) => m.toUpperCase())
    .replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`);

const isEmpty = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && !value.trim()) ||
  (Array.isArray(value) && !value.length);

/** Text with nothing in it. A picture, a video or a line across the page is something. */
function isEmptyText(value: unknown): boolean {
  const something = (node: unknown): boolean => {
    const { type, content } = (node ?? {}) as { type?: unknown; content?: unknown };
    if (Array.isArray(content) && content.some(something)) return true;
    return !["doc", "paragraph", "heading", "text", "hardBreak", undefined].includes(
      type as string,
    );
  };
  return isEmpty(value) || (!textOf(value).trim() && !something(value));
}

export const isEmptyField = (f: FieldDef | undefined, value: unknown): boolean =>
  f?.kind === "richText" ? isEmptyText(value) : isEmpty(value);
