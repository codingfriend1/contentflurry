/*
 * Whether values are what their fields describe, and a sentence about each that isn't, for
 * whoever filled it in.
 */
import { z } from "zod";
import { moneyText } from "../formats/formats.ts";
import { type FieldDef, linksTo } from "../schema/define.ts";

const id = z.uuid();
// ProseMirror JSON: a tree of nodes. Which nodes there are is for the editor and Markdown to know.
const pmNode: z.ZodType<unknown> = z.lazy(() =>
  z.looseObject({
    type: z.string().min(1),
    content: z.array(pmNode).optional(),
    text: z.string().optional(),
  }),
);
const safeUrl = z
  .string()
  .refine(
    (v) => /^(https?:|mailto:|tel:|\/|#)/i.test(v),
    "must be http(s), mailto, tel or a relative path",
  );

const isTimeZone = (v: unknown) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: String(v) });
    return true;
  } catch {
    return false;
  }
};

export function fieldToZod(def: FieldDef): z.ZodType {
  let s: z.ZodType;
  switch (def.kind) {
    case "text": {
      let t = z.string();
      if (def.maxLength) t = t.max(def.maxLength);
      s = def.required ? t.min(1) : t;
      if (def.format === "timeZone")
        s = s.refine(
          (v) => isTimeZone(v),
          "choose a time zone from the list, like America/Chicago",
        );
      break;
    }
    case "richText":
      s = z.looseObject({ type: z.literal("doc"), content: z.array(pmNode) });
      break;
    case "slug":
      s = z
        .string()
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "use lowercase letters, numbers and dashes");
      break;
    case "number": {
      let n = def.int || def.currency ? z.number().int() : z.number();
      if (def.min !== undefined) n = n.min(def.min);
      if (def.max !== undefined) n = n.max(def.max);
      s = n;
      break;
    }
    case "boolean":
      s = z.boolean();
      break;
    case "datetime":
      s = z.iso.datetime({ offset: true });
      break;
    case "choice": {
      const one = z.enum(Object.keys(def.choices) as [string, ...string[]]);
      s = def.many ? z.array(one) : one;
      break;
    }
    case "url":
      s = safeUrl.refine(
        (v) =>
          (!def.https || String(v).startsWith("https://")) &&
          (!def.maxLength || String(v).length <= def.maxLength),
        def.https ? "the address has to start with https://" : "the address is too long",
      );
      break;
    case "media":
    case "reference":
      s = def.many ? z.array(id) : id;
      break;
    case "json":
      s = z.json();
      break;
  }
  return def.required ? s : s.nullable().optional();
}

/**
 * JSON Schema for what a field holds, as an API takes it: formatted text is Markdown, everything else is as it's saved.
 */
export function plainFieldSchema(field: FieldDef): Record<string, unknown> {
  const note = [field.label, field.help].filter(Boolean).join(". ");
  const about: Record<string, string> = {
    richText: "Markdown.",
    number:
      field.kind === "number" && field.currency
        ? `An amount of ${field.currency} in its smallest unit, such as cents: 1250 is 12.50.`
        : "",
    media: field.kind === "media" && field.many ? "Ids of images." : "The id of an image.",
    reference:
      field.kind === "reference"
        ? `${field.many ? "Ids" : "The id"} of content of the type ${linksTo(field)
            .map((t) => `\`${t}\``)
            .join(" or ")}.`
        : "",
  };
  const description = [note, about[field.kind]].filter(Boolean).join(" ");
  let value: Record<string, unknown> = {};
  if (field.kind === "richText") value = { type: "string", contentMediaType: "text/markdown" };
  // Anything that can be written as JSON is what an empty schema means.
  else if (field.kind !== "json") {
    value = z.toJSONSchema(fieldToZod({ ...field, required: true }), {
      // A format such as date-time says it all, without Zod's long pattern for the same thing.
      override: ({ jsonSchema }) => {
        if (jsonSchema.format) delete jsonSchema.pattern;
      },
    });
    delete value.$schema;
    // Empty text is fine in a draft too.
    delete value.minLength;
  }
  // A draft can be saved without a field that publishing asks for.
  return {
    ...(field.kind === "json" ? {} : { anyOf: [value, { type: "null" }] }),
    ...(description ? { description } : {}),
  };
}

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
