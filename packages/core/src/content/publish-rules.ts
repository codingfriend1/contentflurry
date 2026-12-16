import type { FieldDef, TypeDef } from "@contentflurry/schema";
import type { Principal } from "../access/principal.ts";
import { everything } from "../access/role.ts";
import type { Reading } from "../data/broker/reading.ts";
import type { Doc } from "../data/broker/types.ts";
import { type ContentCheck, checkContent, summaryFields } from "./checks.ts";
import { textOf } from "./search.ts";

// What has to be right before something is published (D-112). The site's owner turns these on, and
// this code does the checking, so nothing a plugin or a theme does can break, slow or fool it.

/** `filled:cover` is a field that can't be left empty. The others are advice that now has to be followed. */
export type PublishRule =
  "pictures" | "links" | "headings" | "title" | "summary" | `filled:${string}`;

/** A rule a draft doesn't meet yet, and what to do about it. */
export interface UnmetRule {
  /** `own` is one the owner put together (see own-rules.ts). */
  rule: PublishRule | "own";
  fix: string;
}

/** Which rule turns a piece of advice into something that has to be fixed. */
export function ruleOf(check: ContentCheck): PublishRule | null {
  switch (check.what) {
    case "picture":
    case "chosen-picture":
      return "pictures";
    case "link":
    case "button":
      return "links";
    // Whether a plugin is on is up to the site's owner, not to whoever publishes.
    case "plugin":
      return null;
    case "heading":
      return "headings";
    case "long-title":
      return "title";
    case "no-summary":
      return "summary";
    case "no-cover":
      return `filled:${check.field}`;
  }
}

/** The rules that make sense for a type. None for what has no page of its own, such as settings. */
export function rulesFor(def: TypeDef): PublishRule[] {
  if (!def.route) return [];
  const fields = Object.entries(def.fields);
  const has = (...kinds: string[]) => fields.some(([, f]) => kinds.includes(f.kind));
  return [
    ...(has("richText", "media") ? (["pictures"] as const) : []),
    ...(has("richText") ? (["links", "headings"] as const) : []),
    ...(def.fields.searchTitle ? (["title"] as const) : []),
    ...(summaryFields(def).length ? (["summary"] as const) : []),
    // A yes or no is never empty, and an address is made from the title.
    ...fields
      .filter(([, f]) => !f.required && !["boolean", "slug", "json"].includes(f.kind))
      .map(([name]): PublishRule => `filled:${name}`),
  ];
}

export const fieldLabel = (def: TypeDef, field: string): string =>
  def.fields[field]?.label ??
  field
    .replace(/[_-]/g, " ")
    .replace(/^\w/, (m) => m.toUpperCase())
    .replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`);

/** It reads what everyone can, so the answer is the same whoever publishes, and names no one's draft. */
const reader: Principal = {
  id: "system:publish-rules",
  kind: "system",
  name: "Publishing rules",
  sentences: [
    { can: "read", on: everything },
    { can: "see", on: "images" },
  ],
};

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

export function unmetRules(
  broker: Reading,
  doc: Pick<Doc, "type" | "data">,
  rules: readonly PublishRule[],
  siteUrl?: string,
): UnmetRule[] {
  const def = broker.types[doc.type];
  if (!def || !rules.length) return [];
  const found: UnmetRule[] = [];
  for (const rule of rules) {
    if (!rule.startsWith("filled:")) continue;
    const field = rule.slice("filled:".length);
    if (isEmptyField(def.fields[field], doc.data[field]))
      found.push({ rule, fix: `Fill in “${fieldLabel(def, field)}”.` });
  }
  // The checks look things up, so they only run when one of their rules is on.
  if (rules.every((rule) => rule.startsWith("filled:"))) return found;
  for (const check of checkContent(broker, reader, doc, siteUrl)) {
    const rule = ruleOf(check);
    if (rule && rules.includes(rule) && !rule.startsWith("filled:"))
      found.push({ rule, fix: wordsFor(check, def) });
  }
  return found;
}

function wordsFor(check: ContentCheck, def: TypeDef): string {
  switch (check.what) {
    case "picture":
      return `Describe the picture ${short(check.src)} in “${fieldLabel(def, check.field)}”.`;
    case "chosen-picture":
      return `Describe the picture chosen under “${fieldLabel(def, check.field)}”. You can do that under Images.`;
    case "link":
      return `The link to ${short(check.href)} doesn't open a page. Correct it, or publish that page first.`;
    case "heading":
      return `A level ${check.level} heading ${check.after === 1 ? "comes first" : `follows level ${check.after}`}. Make it level ${check.after + 1}.`;
    case "button":
      return `Give the button “${short(check.text || "without words")}” an address.`;
    case "plugin":
      return `The plugin ${short(check.plugin)} isn't on, so visitors see nothing in its place.`;
    case "long-title":
      return `The title has ${check.length} letters. Shorten it, or add a shorter one for search results.`;
    case "no-summary":
      return "Write a summary of one or two sentences.";
    case "no-cover":
      return "Choose a cover picture.";
  }
}

/** Claude reads these words too, so an address can't carry a sentence of its own. */
const short = (url: string) => encodeURI(url).slice(0, 200);
