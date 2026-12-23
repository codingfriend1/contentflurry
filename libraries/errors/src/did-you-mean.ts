import type { z } from "zod";
import { slips } from "./slips.ts";

/** The one of these that a misspelled name was most likely meant to be, such as `title` for `titel`. */
export function nearest(name: string, known: readonly string[]): string | undefined {
  const plain = name.toLowerCase();
  // A short name with two slips is another name.
  const most = plain.length < 4 ? 0 : plain.length < 6 ? 1 : 2;
  return known
    .map((one) => {
      const other = one.toLowerCase();
      // `post` for `posts`, or `category` for `categories`.
      const ending = other.replace(/ies$/, "y").replace(/e?s$/, "") === plain.replace(/e?s$/, "");
      return { one, n: ending ? 0 : slips(plain, other, most) };
    })
    .filter(({ n }) => n <= most)
    .sort((a, b) => a.n - b.n)[0]?.one;
}

/** “Did you mean …?”, or all there is to choose from when nothing is near. */
export function didYouMean(name: string, known: readonly string[]): string {
  const near = nearest(name, known);
  return near ? `Did you mean \`${near}\`?` : `It has ${known.map((k) => `\`${k}\``).join(", ")}`;
}

type Def = {
  type: string;
  shape?: Record<string, z.core.$ZodType>;
  innerType?: z.core.$ZodType;
  in?: z.core.$ZodType;
  element?: z.core.$ZodType;
  valueType?: z.core.$ZodType;
};
const inside = (schema: z.core.$ZodType | undefined): Def | undefined => {
  let def = schema?._zod.def as unknown as Def | undefined;
  while (def?.innerType || def?.in)
    def = (def.innerType ?? def.in)?._zod.def as unknown as Def | undefined;
  return def;
};

/** What the object at this place can have in it, when the schema says. */
function namesAt(schema: z.core.$ZodType, path: readonly PropertyKey[]): string[] {
  let def = inside(schema);
  for (const step of path)
    def = inside(def?.shape?.[String(step)] ?? def?.valueType ?? def?.element);
  return Object.keys(def?.shape ?? {});
}

const kinds: Record<string, string> = {
  string: "text in quotes",
  number: "a number",
  int: "a whole number",
  boolean: "true or false",
  object: "an object, as in { … }",
  record: "an object, as in { … }",
  array: "a list, as in [ … ]",
};

/** What's wrong in a file someone wrote, with where, and what to write instead. */
export function plainIssue(schema: z.core.$ZodType, issue: z.core.$ZodIssue): string {
  const at = issue.path.map(String).join(".");
  const say = (why: string) => (at ? `${at}: ${why}` : why);
  switch (issue.code) {
    case "unrecognized_keys": {
      const known = namesAt(schema, issue.path);
      const [name = ""] = issue.keys;
      return say(
        `there's nothing called \`${name}\` here.${known.length ? ` ${didYouMean(name, known)}` : ""}`,
      );
    }
    case "invalid_key":
      // What's wrong with a name that can't be used is one level down.
      return say(issue.issues[0]?.message ?? issue.message);
    case "invalid_type": {
      // Words of our own already say it.
      if (!issue.message.startsWith("Invalid input")) return say(issue.message);
      const missing = issue.message.endsWith("received undefined");
      return say(
        `${missing ? "it's missing, and has to be" : "it has to be"} ${kinds[issue.expected] ?? issue.expected}`,
      );
    }
    case "invalid_value":
      return issue.message.startsWith("Invalid")
        ? say(`it has to be ${or.format(issue.values.map((v) => JSON.stringify(v)))}`)
        : say(issue.message);
    case "invalid_union": {
      const choices = /^Invalid discriminator value\. Expected (.+)$/.exec(issue.message)?.[1];
      return say(
        choices
          ? `it has to be ${choices.replaceAll("'", '"').replaceAll(" | ", " or ")}`
          : issue.message,
      );
    }
    case "too_small":
    case "too_big": {
      // Words of our own already say it.
      if (!/^Too (small|big)/.test(issue.message)) return say(issue.message);
      const small = issue.code === "too_small";
      const n = Number(small ? issue.minimum : issue.maximum);
      const unit = { string: "character", array: "item", set: "item" }[issue.origin as string];
      if (!unit) return say(`it has to be ${n} or ${small ? "more" : "less"}`);
      if (small && n === 1)
        return say(unit === "item" ? "it needs at least one" : "it can't be empty");
      return say(
        `it has to have ${small ? "at least" : "at most"} ${n} ${unit}${n === 1 ? "" : "s"}`,
      );
    }
    case "invalid_format":
      if (!issue.message.startsWith("Invalid")) return say(issue.message);
      return say(
        issue.format === "url"
          ? "it has to be an address, such as https://example.com"
          : issue.format === "email"
            ? "it has to be an email address"
            : issue.format === "datetime"
              ? "it has to be a date and time, such as 2026-12-31T09:00:00Z"
              : `it isn't written the way it has to be (${issue.format})`,
      );
    default:
      return say(issue.message);
  }
}
const or = new Intl.ListFormat("en", { type: "disjunction" });
