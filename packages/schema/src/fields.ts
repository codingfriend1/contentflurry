import { z } from "zod";
import { type FieldDef, linksTo } from "./f.ts";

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
 * JSON Schema for what a field holds in the web API: formatted text is Markdown, everything else is as it's saved.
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
