import { moneyText } from "../formats/formats.ts";
import { type FieldDef, linksTo } from "../schema/define.ts";

/*
 * What each field of a form needs, decided from its description: which kind of control, its words,
 * its limits and the value as the control shows it. Drawing it is the app's: the same input can be
 * an HTML form, a native screen or a test's expectations.
 */

/** The words people see for a field named in code: `opening_hours` is "Opening hours". */
export const labelOf = (name: string): string =>
  name
    .replace(/[_-]/g, " ")
    .replace(/^\w/, (m) => m.toUpperCase())
    .replace(/([a-z])([A-Z])/g, "$1 $2");

/** One choice of a list, with more about it when its field says. */
export interface Choice {
  value: string;
  words: string;
  help?: string;
  group?: string;
}

interface Base {
  name: string;
  label: string;
  /** A sentence under it. */
  help?: string;
  required: boolean;
  /** It's never shown on the site. */
  sensitive: boolean;
}

/** One control. `value` is what the control shows, ready to be put in it. */
export type Input = Base &
  (
    | {
        control: "text";
        value: string;
        maxLength?: number;
        placeholder?: string;
        multiline: boolean;
      }
    | { control: "timeZone"; value: string }
    | { control: "url"; value: string; maxLength?: number; placeholder?: string; https: boolean }
    | { control: "slug"; value: string; follows?: string }
    | { control: "number"; value: string; min?: number; max?: number; step: number | "any" }
    /** Typed as 12.50 and saved as 1250, with its currency beside the box. */
    | { control: "money"; value: string; currency: string }
    | { control: "toggle"; value: boolean }
    /** One of a few, side by side, when one of them is always chosen. */
    | { control: "segmented"; value: string; choices: Choice[] }
    | { control: "select"; value: string; choices: Choice[]; empty: boolean }
    | { control: "checks"; value: string[]; choices: Choice[] }
    /** Records of another collection, chosen from those the app offers. */
    | { control: "link"; value: string[]; to: readonly string[]; many: boolean }
    /** An ISO date, for the app to show in the reader's time zone. */
    | { control: "datetime"; value: string }
    | { control: "media"; value: unknown; many: boolean; accept?: readonly string[] }
    | { control: "richText"; value: unknown }
    | { control: "json"; value: string }
  );

export interface InputOptions {
  /** It always has a value, such as a setting, so a list needs no empty choice. */
  settled?: boolean;
}

const text = (v: unknown) => (v === undefined || v === null ? "" : String(v));
const json = (v: unknown) => (v === undefined || v === null ? "" : JSON.stringify(v, null, 2));

/** What a control for this field needs, filled with what's saved. */
export function inputOf(
  name: string,
  field: FieldDef,
  value: unknown,
  { settled = false }: InputOptions = {},
): Input {
  const base: Base = {
    name,
    label: field.label ?? labelOf(name),
    ...(field.help ? { help: field.help } : {}),
    required: Boolean(field.required),
    sensitive: Boolean(field.sensitive),
  };
  // A field that has to be filled in has a value once it is.
  const always = settled || Boolean(field.required && value);
  switch (field.kind) {
    case "text":
      if (field.format === "timeZone") return { ...base, control: "timeZone", value: text(value) };
      return {
        ...base,
        control: "text",
        value: text(value),
        multiline: Boolean(field.multiline),
        ...(field.maxLength ? { maxLength: field.maxLength } : {}),
        ...(field.placeholder ? { placeholder: field.placeholder } : {}),
      };
    case "url":
      return {
        ...base,
        control: "url",
        value: text(value),
        https: Boolean(field.https),
        ...(field.maxLength ? { maxLength: field.maxLength } : {}),
        ...(field.placeholder ? { placeholder: field.placeholder } : {}),
      };
    case "slug":
      return {
        ...base,
        control: "slug",
        value: text(value),
        ...(field.from ? { follows: field.from } : {}),
      };
    case "number":
      if (field.currency)
        return {
          ...base,
          control: "money",
          currency: field.currency,
          value: typeof value === "number" ? moneyText(value, field.currency) : "",
        };
      return {
        ...base,
        control: "number",
        value: text(value),
        step: field.step ?? (field.int ? 1 : "any"),
        ...(field.min === undefined ? {} : { min: field.min }),
        ...(field.max === undefined ? {} : { max: field.max }),
      };
    case "boolean":
      return { ...base, control: "toggle", value: Boolean(value) };
    case "choice": {
      const about = field.explained ?? {};
      const choices = Object.entries(field.choices).map(([v, words]) => ({
        value: v,
        words,
        ...about[v],
      }));
      if (field.many)
        return {
          ...base,
          control: "checks",
          choices,
          value: (Array.isArray(value) ? value : []).map(String),
        };
      const one = typeof value === "string" && Object.hasOwn(field.choices, value);
      if (one && always && choices.length <= 4)
        return { ...base, control: "segmented", choices, value };
      return { ...base, control: "select", choices, value: one ? value : "", empty: !always };
    }
    case "reference":
      return {
        ...base,
        control: "link",
        to: linksTo(field),
        many: Boolean(field.many),
        value: (Array.isArray(value) ? value : value ? [value] : []).filter(
          (v): v is string => typeof v === "string",
        ),
      };
    case "datetime":
      return { ...base, control: "datetime", value: typeof value === "string" ? value : "" };
    case "media":
      return {
        ...base,
        control: "media",
        value,
        many: Boolean(field.many),
        ...(field.accept ? { accept: field.accept } : {}),
      };
    case "richText":
      return { ...base, control: "richText", value };
    case "json":
      return { ...base, control: "json", value: json(value) };
  }
}

/** A control for each field of a description, filled with what's saved. */
export const inputsOf = (
  fields: Readonly<Record<string, FieldDef>>,
  values: Readonly<Record<string, unknown>> = {},
  options?: InputOptions,
): Input[] => Object.entries(fields).map(([name, f]) => inputOf(name, f, values[name], options));
