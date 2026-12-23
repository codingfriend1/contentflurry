import type { z } from "zod";
import type { FieldDef } from "./f.ts";
import { fieldToZod } from "./fields.ts";
import { moneyText } from "./money.ts";

type Fields = Readonly<Record<string, FieldDef>>;
/** Something that isn't right, in a sentence for whoever filled it in. */
export interface Problem {
  field: string;
  problem: string;
}

/** What someone reads about a field. Each is a whole sentence, so it can be translated later. */
const say = {
  empty: (name: string) => `“${name}” has to be filled in.`,
  unknown: (name: string) => `There's nothing called “${name}” to fill in here.`,
  long: (name: string, most: unknown) => `“${name}” can have at most ${most} letters.`,
  least: (name: string, least: unknown) => `“${name}” has to be ${least} or more.`,
  most: (name: string, most: unknown) => `“${name}” has to be ${most} or less.`,
  number: (name: string) => `“${name}” has to be a number.`,
  whole: (name: string) => `“${name}” has to be a whole number.`,
  yesOrNo: (name: string) => `“${name}” has to be yes or no.`,
  text: (name: string) => `“${name}” has to be text.`,
  list: (name: string) => `“${name}” has to be a list.`,
  choice: (name: string, all: string) => `“${name}” has to be one of these: ${all}.`,
  time: (name: string) => `“${name}” has to be a date and time, such as 2026-12-31T09:00:00Z.`,
  zone: (name: string) => `“${name}” has to be a time zone, such as America/Chicago.`,
  url: (name: string) => `“${name}” has to be an address, such as https://example.com.`,
  https: (name: string) => `“${name}” has to be an address that starts with https://.`,
  slug: (name: string) => `“${name}” can only have lowercase letters, numbers and dashes.`,
  image: (name: string) => `“${name}” has to be an image from this site.`,
  item: (name: string) => `“${name}” has to be something that's on this site.`,
  formatted: (name: string) => `The text in “${name}” didn't arrive in one piece.`,
  json: (name: string) => `“${name}” can't be read as JSON.`,
};

function sentence(name: string, field: FieldDef, value: unknown, issue: z.core.$ZodIssue): string {
  if (value === null || value === undefined || value === "") return say.empty(name);
  if (issue.path.length === 0 && issue.code === "invalid_type" && issue.expected === "array")
    return say.list(name);
  switch (field.kind) {
    case "text":
      if (issue.code === "too_big") return say.long(name, issue.maximum);
      return field.format === "timeZone" && typeof value === "string"
        ? say.zone(name)
        : say.text(name);
    case "number": {
      const shown = (n: unknown) => (field.currency ? moneyText(Number(n), field.currency) : n);
      if (issue.code === "too_small") return say.least(name, shown(issue.minimum));
      if (issue.code === "too_big") return say.most(name, shown(issue.maximum));
      return typeof value === "number" && Number.isFinite(value)
        ? say.whole(name)
        : say.number(name);
    }
    case "boolean":
      return say.yesOrNo(name);
    case "choice":
      return say.choice(name, Object.values(field.choices).join(", "));
    case "datetime":
      return say.time(name);
    case "url":
      if (field.maxLength && String(value).length > field.maxLength)
        return say.long(name, field.maxLength);
      return field.https ? say.https(name) : say.url(name);
    case "slug":
      return say.slug(name);
    case "media":
      return say.image(name);
    case "reference":
      return say.item(name);
    case "richText":
      return say.formatted(name);
    case "json":
      return say.json(name);
  }
}

/** Checks values against their description: what they are when it's all right, or what's wrong. */
export function check(
  fields: Fields,
  values: Readonly<Record<string, unknown>>,
  { partial = false } = {},
): { values: Record<string, unknown>; problems: Problem[] } {
  const problems = Object.keys(values)
    .filter((name) => !Object.hasOwn(fields, name))
    .map((name) => ({ field: name, problem: say.unknown(name) }));
  const read: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(fields)) {
    if (partial && !Object.hasOwn(values, name)) continue;
    const found = fieldToZod(field).safeParse(values[name]);
    if (found.success) {
      if (found.data !== undefined) read[name] = found.data;
    } else {
      const issue = found.error.issues[0] as z.core.$ZodIssue;
      problems.push({
        field: name,
        problem: sentence(field.label ?? name, field, values[name], issue),
      });
    }
  }
  return { values: read, problems };
}
