import { fieldLabel } from "@contentflurry/proofreading";
import type { ContentType } from "@contentflurry/schema";
import type { Principal } from "../access/principal.ts";
import { all } from "../access/role.ts";
import type { Reading } from "../data/broker/reading.ts";
import type { Doc } from "../data/broker/types.ts";
import { type ContentCheck, checkContent, summaryFields } from "./advice.ts";

// The advice a rule can ask for by name, because no comparison of a field could say it.

export const readyChecks = ["pictures", "links", "headings", "title", "summary"] as const;
export type ReadyCheck = (typeof readyChecks)[number];

/** Which of them a piece of advice belongs to. Null when no rule can ask for it. */
export function checkOf(advice: ContentCheck): ReadyCheck | null {
  switch (advice.what) {
    case "picture":
    case "chosen-picture":
      return "pictures";
    case "link":
    case "button":
      return "links";
    case "heading":
      return "headings";
    case "long-title":
      return "title";
    case "no-summary":
      return "summary";
    // Whether a plugin is on is up to the site's owner, not to whoever publishes. A cover is a field.
    case "plugin":
    case "no-cover":
      return null;
  }
}

/** The ones that make sense for a type. None for what has no page of its own, such as settings. */
export function checksFor(def: ContentType): ReadyCheck[] {
  if (!def.route) return [];
  const has = (...kinds: string[]) => Object.values(def.fields).some((f) => kinds.includes(f.kind));
  const fits: Record<ReadyCheck, boolean> = {
    pictures: has("richText", "media"),
    links: has("richText"),
    headings: has("richText"),
    title: Boolean(def.fields.searchTitle),
    summary: summaryFields(def).length > 0,
  };
  return readyChecks.filter((check) => fits[check]);
}

/** It reads what everyone can, so the answer is the same whoever publishes, and names no one's draft. */
const reader: Principal = {
  id: "system:publish-rules",
  kind: "system",
  name: "Publishing rules",
  permissions: [
    { can: ["see"], tables: [all], fields: ["all"], whose: "any", if: { published: true } },
    { can: ["see"], tables: ["images"], fields: ["all"], whose: "any", if: true },
  ],
};

/** The advice for an item that a rule could ask for, and how to put each right. */
export function readyFixes(
  broker: Reading,
  doc: Pick<Doc, "type" | "data">,
  siteUrl?: string,
): { check: ReadyCheck; fix: string }[] {
  const def = broker.types[doc.type];
  if (!def) return [];
  return checkContent(broker, reader, doc, siteUrl).flatMap((advice) => {
    const check = checkOf(advice);
    return check ? [{ check, fix: wordsFor(advice, def) }] : [];
  });
}

function wordsFor(check: ContentCheck, def: ContentType): string {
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
