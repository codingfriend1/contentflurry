import { currencyProblem } from "@contentflurry/collections/formats";
import type { FieldDef } from "@contentflurry/schema";
import { z } from "zod";

/*
 * What plugins and themes let the owner change, described with the same fields as content. A setting
 * always has a value: what the owner chose, or else its default.
 */

/** The kinds of fields that work as a setting. */
export type SettingField = Extract<
  FieldDef,
  { kind: "text" | "number" | "boolean" | "choice" | "media" }
> & { label: string };

/** A setting's value, as layouts and plugins see it in `options`. */
export type SettingValue = string | number | boolean | string[];

export const settingName = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9]{0,39}$/, "use letters and digits, like buttonText");
const about = {
  label: z.string().trim().min(1).max(80),
  help: z.string().max(200).optional(),
  required: z.boolean().optional(),
};

/** One setting as a plugin or theme describes it. Mistakes are refused, so its author hears of them. */
export const settingField = z
  .discriminatedUnion(
    "kind",
    [
      z.strictObject({
        kind: z.literal("text"),
        format: z.literal("email").optional(),
        ...about,
        default: z.string().optional(),
        maxLength: z.int().min(1).max(2000).default(200),
        multiline: z.boolean().optional(),
        placeholder: z.string().max(80).optional(),
      }),
      z.strictObject({
        kind: z.literal("number"),
        ...about,
        default: z.number().optional(),
        min: z.number().optional(),
        max: z.number().optional(),
        step: z.number().positive().optional(),
        int: z.boolean().optional(),
        currency: z
          .string()
          .refine((c) => !currencyProblem(c), {
            error: (issue) => currencyProblem(issue.input) ?? "use a currency such as USD",
          })
          .optional(),
      }),
      z.strictObject({ kind: z.literal("boolean"), ...about, default: z.boolean().optional() }),
      z.strictObject({
        kind: z.literal("choice"),
        ...about,
        choices: z
          .record(settingName, z.string().trim().min(1).max(60))
          .refine((c) => Object.keys(c).length >= 2, "give at least two choices"),
        many: z.boolean().optional(),
        default: z.union([z.string(), z.array(z.string())]).optional(),
      }),
      z.strictObject({
        kind: z.literal("media"),
        ...about,
        accept: z.array(z.string()).optional(),
      }),
    ],
    "use a kind that works as a setting: text, number, boolean, choice or media",
  )
  .superRefine((field, ctx) => {
    const problem = settingProblem(field as SettingField, defaultOf(field as SettingField));
    if (problem) ctx.addIssue({ code: "custom", path: ["default"], message: problem });
  }) as unknown as z.ZodType<SettingField>;

/** What a setting is until the owner chooses. */
function defaultOf(field: SettingField): SettingValue {
  switch (field.kind) {
    case "text":
      return field.default ?? "";
    case "number":
      return field.default ?? field.min ?? 0;
    case "boolean":
      return field.default ?? false;
    case "media":
      return "";
    case "choice":
      if (field.many) return [...(field.default ?? [])];
      return String(field.default ?? Object.keys(field.choices)[0]);
  }
}

/** Why a setting can't be this, such as "has to be 3 or less", or null when it can. */
function settingProblem(field: SettingField, value: unknown): string | null {
  switch (field.kind) {
    case "text": {
      const text = typeof value === "string" ? value : "";
      if (field.required && !text.trim()) return "can't be empty";
      const most = field.maxLength ?? 200;
      return text.length > most ? `can have up to ${most} characters. It has ${text.length}` : null;
    }
    case "number": {
      const n = toNumber(value);
      const { min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY } = field;
      if (!Number.isFinite(n)) return "has to be a number";
      if (n >= min && n <= max) return null;
      if (field.min === undefined) return `has to be ${max} or less`;
      return `has to be ${field.max === undefined ? `${min} or more` : `between ${min} and ${max}`}`;
    }
    case "choice": {
      const picked = [value].flat();
      const names = Object.keys(field.choices);
      if (field.many === true && !Array.isArray(value)) return "has to be a list";
      return picked.every((v) => names.includes(String(v)))
        ? null
        : `has to be ${field.many ? "among" : "one of"} its choices: ${names.join(", ")}`;
    }
    default:
      return null;
  }
}

const toNumber = (v: unknown) =>
  typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : Number.NaN;

/** The saved value when it fits the field, or as near as it can be, and otherwise the default. */
export function settingValue(field: SettingField, saved: unknown): SettingValue {
  switch (field.kind) {
    case "text":
      return typeof saved === "string" ? saved.slice(0, field.maxLength ?? 200) : defaultOf(field);
    case "number": {
      const n = toNumber(saved);
      return Number.isFinite(n) ? nearest(field, n) : defaultOf(field);
    }
    case "boolean":
      return typeof saved === "boolean" ? saved : defaultOf(field);
    case "media":
      return typeof saved === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(saved) ? saved : "";
    case "choice": {
      if (!field.many)
        return typeof saved === "string" && Object.hasOwn(field.choices, saved)
          ? saved
          : defaultOf(field);
      const wanted = Array.isArray(saved) ? saved : (defaultOf(field) as string[]);
      return Object.keys(field.choices).filter((id) => wanted.includes(id));
    }
  }
}

function nearest(field: SettingField & { kind: "number" }, n: number): number {
  const from = field.min ?? 0;
  const step = field.step ?? (field.int || field.currency ? 1 : 0);
  let v = step ? from + Math.round((n - from) / step) * step : n;
  if (field.min !== undefined) v = Math.max(field.min, v);
  if (field.max !== undefined) v = Math.min(field.max, v);
  return Number(v.toFixed(6));
}

type Fields = Readonly<Record<string, SettingField>>;

/** Every setting with the owner's choice, or its default where they made none that fits. */
export function settingValues(fields: Fields, saved: unknown): Record<string, SettingValue> {
  const values = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
  return Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [name, settingValue(field, values[name])]),
  );
}

/**
 * What to store for values from a form, and what's wrong with them in plain words. Only what differs
 * from the default is stored, so a better default in a new version reaches owners who never chose.
 */
export function checkSettings(
  fields: Fields,
  sent: Readonly<Record<string, unknown>>,
): { changed: Record<string, SettingValue>; problems: string[] } {
  const problems = Object.entries(fields).flatMap(([name, field]) => {
    const problem = sent[name] === undefined ? null : settingProblem(field, sent[name]);
    return problem ? [`“${field.label}” ${problem}.`] : [];
  });
  const usual = settingValues(fields, {});
  const changed = Object.entries(settingValues(fields, sent)).filter(
    ([name, value]) => JSON.stringify(value) !== JSON.stringify(usual[name]),
  );
  return { changed: Object.fromEntries(changed), problems };
}
