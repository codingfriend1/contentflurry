import { didYouMean, nearest } from "../errors/did-you-mean.ts";

/** What a service is asked, as it comes out of a sandbox. Nothing in it is known to be what it should be. */
export type Ask = Record<string, unknown>;

export const isRecord = (v: unknown): v is Ask =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A whole number between these, or the usual one when something else was sent. */
export const whole = (
  n: unknown,
  usual: number,
  least: number,
  most = Number.MAX_SAFE_INTEGER,
): number => (Number.isInteger(n) ? Math.min(Math.max(n as number, least), most) : usual);

/** What can be asked with a list. `with` and `fields` work for one item too. */
const optionNames = [
  "query",
  "sort",
  "limit",
  "skip",
  "fields",
  "with",
  "drafts",
  "locale",
  "version",
];
const adminOptionNames = [...optionNames, "search", "author", "state", "message", "heed", "after"];

/**
 * An option that isn't one is a mistake, and leaving it out would ask for everything:
 * `find({ slug: "old" }).remove()` would empty a site.
 */
export function strangeOption(
  options: Ask,
  fields: readonly string[],
  admin = false,
): string | null {
  const name = Object.keys(options).find(
    (key) => options[key] !== undefined && !adminOptionNames.includes(key),
  );
  if (!name) return null;
  const meant = nearest(name, fields);
  return meant || ["where", "filter"].includes(name)
    ? `\`${name}\` isn't an option. What to look for goes in \`query\`, such as { query: { ${meant ?? "slug"}: … } }`
    : `\`${name}\` isn't an option. ${didYouMean(name, admin ? adminOptionNames : optionNames)}`;
}
