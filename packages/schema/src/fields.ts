import { z } from "zod";

interface Common {
  required?: boolean;
  indexed?: boolean;
  unique?: boolean;
  localized?: boolean;
  label?: string;
  help?: string;
  /** A heading the admin shows this field under, with others of the same group. */
  group?: string;
  /** What this field was called before, so what's already saved moves along to the new name. */
  renamedFrom?: string;
}

export type FieldDef =
  | ({ kind: "text"; multiline?: boolean; maxLength?: number; format?: "timeZone" } & Common)
  | ({ kind: "richText" } & Common)
  | ({ kind: "slug"; from?: string } & Common)
  | ({ kind: "number"; min?: number; max?: number; int?: boolean } & Common)
  | ({ kind: "boolean" } & Common)
  | ({ kind: "datetime" } & Common)
  | ({ kind: "enum"; values: readonly string[] } & Common)
  | ({ kind: "url" } & Common)
  | ({ kind: "media"; many?: boolean; accept?: readonly string[] } & Common)
  | ({ kind: "reference"; to: string; many?: boolean; onDelete?: "restrict" | "nullify" } & Common)
  | ({ kind: "json" } & Common);

type Opts<K extends FieldDef["kind"]> = Omit<Extract<FieldDef, { kind: K }>, "kind">;

export const f = {
  text: (o: Opts<"text"> = {}): FieldDef => ({ kind: "text", ...o }),
  richText: (o: Opts<"richText"> = {}): FieldDef => ({ kind: "richText", ...o }),
  // Slugs are always indexed: routes and bySlug lookups depend on them.
  slug: (o: Opts<"slug"> = {}): FieldDef => ({ kind: "slug", indexed: true, ...o }),
  number: (o: Opts<"number"> = {}): FieldDef => ({ kind: "number", ...o }),
  int: (o: Opts<"number"> = {}): FieldDef => ({ kind: "number", int: true, ...o }),
  boolean: (o: Opts<"boolean"> = {}): FieldDef => ({ kind: "boolean", ...o }),
  datetime: (o: Opts<"datetime"> = {}): FieldDef => ({ kind: "datetime", ...o }),
  enum: (values: readonly string[], o: Omit<Opts<"enum">, "values"> = {}): FieldDef => ({
    kind: "enum",
    values,
    ...o,
  }),
  url: (o: Opts<"url"> = {}): FieldDef => ({ kind: "url", ...o }),
  media: (o: Opts<"media"> = {}): FieldDef => ({ kind: "media", ...o }),
  reference: (to: string, o: Omit<Opts<"reference">, "to"> = {}): FieldDef => ({
    kind: "reference",
    to,
    ...o,
  }),
  json: (o: Opts<"json"> = {}): FieldDef => ({ kind: "json", ...o }),
};

const id = z.uuid();
// ProseMirror JSON: a typed node tree. Node-level validation lands with the editor (step 4).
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
      let n = def.int ? z.number().int() : z.number();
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
    case "enum":
      s = z.enum(def.values as [string, ...string[]]);
      break;
    case "url":
      s = safeUrl;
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
    media: field.kind === "media" && field.many ? "Ids of images." : "The id of an image.",
    reference:
      field.kind === "reference"
        ? `${field.many ? "Ids" : "The id"} of content of the type \`${field.to}\`.`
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
