import { resolveThemeOptions, type ThemeOption, type ThemeOptionValue } from "@contentflurry/core";
import { z } from "zod";

/** A setting a plugin offers the owner: the kinds themes have, less the ones about looks. */
export type PluginSetting = Extract<
  ThemeOption,
  { type: "text" | "number" | "boolean" | "choice" | "multiselect" }
> & { required?: boolean };

const common = { label: z.string().min(1).max(80), help: z.string().max(200).optional() };
const choices = z
  .record(
    z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,39}$/, "use letters and digits"),
    z.string().min(1).max(60),
  )
  .refine((c) => Object.keys(c).length >= 2, "give at least two choices");

/** What `settings` in a manifest may hold. Mistakes are refused, so a plugin's author hears of them. */
export const settingsSchema = z
  .record(
    z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,39}$/, "use letters and digits, like buttonText"),
    z
      .discriminatedUnion("type", [
        z.strictObject({
          type: z.literal("text"),
          ...common,
          default: z.string().default(""),
          maxLength: z.int().min(1).max(2000).default(200),
          multiline: z.boolean().optional(),
          placeholder: z.string().max(80).optional(),
          required: z.boolean().optional(),
        }),
        z.strictObject({
          type: z.literal("number"),
          ...common,
          default: z.number(),
          min: z.number().optional(),
          max: z.number().optional(),
          step: z.number().positive().optional(),
        }),
        z.strictObject({ type: z.literal("boolean"), ...common, default: z.boolean() }),
        z.strictObject({ type: z.literal("choice"), ...common, choices, default: z.string() }),
        z.strictObject({
          type: z.literal("multiselect"),
          ...common,
          choices,
          default: z.array(z.string()).default([]),
        }),
      ])
      .superRefine((s, ctx) => {
        const bad = (message: string) =>
          ctx.addIssue({ code: "custom", path: ["default"], message });
        if (s.type === "text" && s.default.length > s.maxLength)
          bad(`is longer than maxLength (${s.maxLength})`);
        if (s.type === "text" && s.required && !s.default.trim())
          bad("can't be empty when the setting is required");
        if (s.type === "number" && rangeProblem(s, s.default))
          bad(`must be ${rangeProblem(s, s.default)}`);
        if (s.type === "choice" && !Object.hasOwn(s.choices, s.default))
          bad(`must be one of its choices: ${Object.keys(s.choices).join(", ")}`);
        if (s.type === "multiselect" && s.default.some((d) => !Object.hasOwn(s.choices, d)))
          bad(`must be among its choices: ${Object.keys(s.choices).join(", ")}`);
      }),
  )
  .refine((all) => Object.keys(all).length <= 30, "a plugin can have up to 30 settings");

function rangeProblem(s: { min?: number | undefined; max?: number | undefined }, n: number) {
  if (s.min !== undefined && s.max !== undefined && (n < s.min || n > s.max))
    return `between ${s.min} and ${s.max}`;
  if (s.min !== undefined && n < s.min) return `${s.min} or more`;
  if (s.max !== undefined && n > s.max) return `${s.max} or less`;
  return null;
}

type Declared = Record<string, PluginSetting>;

/** Every setting with the owner's choice, or the plugin's default where they made none that fits. */
export function settingValues(
  declared: Declared,
  saved: unknown,
): Record<string, ThemeOptionValue> {
  return resolveThemeOptions(declared, saved);
}

/**
 * What to store for values from a form, and what's wrong with them in plain words. Only what differs
 * from the default is stored, so a better default in a new version reaches owners who never chose.
 */
export function checkSettings(
  declared: Declared,
  sent: Record<string, unknown>,
): { changed: Record<string, ThemeOptionValue>; problems: string[] } {
  const problems: string[] = [];
  for (const [key, s] of Object.entries(declared)) {
    const v = sent[key];
    if (s.type === "text" && typeof v === "string") {
      if (s.required && !v.trim()) problems.push(`Write something for “${s.label}”.`);
      if (v.length > s.maxLength)
        problems.push(`“${s.label}” can have up to ${s.maxLength} characters. It has ${v.length}.`);
    }
    if (s.type === "number" && v !== undefined) {
      const n = typeof v === "string" && !v.trim() ? Number.NaN : Number(v);
      const range = Number.isFinite(n) ? rangeProblem(s, n) : "a number";
      if (range) problems.push(`“${s.label}” has to be ${range}.`);
    }
  }
  const values = settingValues(declared, sent);
  const changed = Object.fromEntries(
    Object.entries(values).filter(
      ([key, v]) => JSON.stringify(v) !== JSON.stringify(declared[key]?.default),
    ),
  );
  return { changed, problems };
}
