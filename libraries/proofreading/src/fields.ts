import type { FieldDef } from "@contentflurry/collections/schema";

/** A kind of item, as the rules read it. */
export interface Kind {
  fields: Readonly<Record<string, FieldDef>>;
}
export type Kinds = Readonly<Record<string, Kind | undefined>>;

/** What people call a field: its `label`, or its name in words, such as "Cover image". */
export const fieldLabel = (kind: Kind, field: string): string =>
  kind.fields[field]?.label ??
  field
    .replace(/[_-]/g, " ")
    .replace(/^\w/, (m) => m.toUpperCase())
    .replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`);

const isEmpty = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && !value.trim()) ||
  (Array.isArray(value) && !value.length);

/**
 * Whether a field holds nothing. Rich text with no words is empty, unless it has something else in
 * it, such as a picture, a video or a line across the page. `textOf` gives its words.
 */
export function isEmptyField(
  field: FieldDef | undefined,
  value: unknown,
  textOf: (value: unknown) => string,
): boolean {
  if (field?.kind !== "richText") return isEmpty(value);
  const something = (node: unknown): boolean => {
    const { type, content } = (node ?? {}) as { type?: unknown; content?: unknown };
    if (Array.isArray(content) && content.some(something)) return true;
    return !["doc", "paragraph", "heading", "text", "hardBreak", undefined].includes(
      type as string,
    );
  };
  return isEmpty(value) || (!textOf(value).trim() && !something(value));
}
