/*
 * The fields a collection is described with: `f.text()`, `f.choice(…)`, `f.reference("posts")`. Code
 * that runs in a sandbox loads this file too, so it imports nothing.
 */

/** A setting of the app that a number of days can name instead, looked up each time: `settings.…`. */
export type SettingName = `settings.${string}`;

interface Common {
  label?: string;
  help?: string;
  required?: boolean;
  /** Content can be filtered and sorted by it. */
  indexed?: boolean;
  unique?: boolean;
  localized?: boolean;
  /**
   * Only for the people who work there, such as a phone number. Nobody else gets it unless it's
   * opened to them by name.
   */
  sensitive?: boolean;
  /**
   * Words from outside, such as a stranger's review. Anyone sees them once the record is live, but a
   * permission has to name the field to see it before then or to change it: "every field" doesn't
   * include it. It can't be what names a record, which always shows.
   */
  explicit?: boolean;
  /**
   * Only the app knows it, such as who sent something. No form asks for it and no request can set it:
   * only the app's own code.
   */
  bySite?: boolean;
  /**
   * It says who the record is about, such as a buyer's name on an order. It's emptied when that person
   * asks to be erased, and the rest of the record stays. One such field is an `f.email`.
   */
  eraseOnRequest?: boolean;
  /**
   * When something requires it to be kept even when they ask: for this many days after the record last
   * changed, or a setting that says how many. It's emptied by itself after that. Left out, it goes as
   * soon as they ask.
   */
  requiredPreservationDays?: number | SettingName;
  /** It's also emptied this many days after the item last changed, when nobody asks. */
  autoEraseAfterDays?: number;
  /**
   * What restoring a backup does with this field, when that's otherwise than with the rest: `true`
   * brings it back, `false` leaves it as it is now. The app's own also say `never` or `members`.
   */
  restore?: boolean | "members" | "never";
  /**
   * What it keeps about people, when that's otherwise than the rest: `nothing` for one that says
   * nothing about anyone, such as when a code runs out.
   */
  about?: string;
  /** A heading a form shows this field under, with others of the same group. */
  group?: string;
  /** What this field was called before, so what's already saved moves along to the new name. */
  renamedFrom?: string;
  /**
   * For a people field: the person can change it themselves, such as their date of birth. Without it,
   * only the site sets it, and only then can a permission depend on it.
   */
  self?: boolean;
}

export type FieldDef =
  | ({
      kind: "text";
      multiline?: boolean;
      maxLength?: number;
      format?: "timeZone" | "email";
      /** An example, shown while it's empty. */
      placeholder?: string;
      default?: string;
    } & Common)
  | ({ kind: "richText" } & Common)
  | ({ kind: "slug"; from?: string } & Common)
  | ({
      kind: "number";
      min?: number;
      max?: number;
      step?: number;
      int?: boolean;
      /** An amount of money in this currency, such as USD, saved in its smallest unit (cents). */
      currency?: string;
      default?: number;
    } & Common)
  | ({ kind: "boolean"; default?: boolean } & Common)
  | ({ kind: "datetime" } & Common)
  | ({
      kind: "choice";
      /** Each value, with the words people see. */
      choices: Readonly<Record<string, string>>;
      /** More about some of them: a sentence under it, and the heading it's listed under. */
      explained?: Readonly<Record<string, { help?: string; group?: string }>>;
      many?: boolean;
      default?: string | readonly string[];
    } & Common)
  | ({ kind: "url"; maxLength?: number; https?: boolean; placeholder?: string } & Common)
  | ({ kind: "media"; many?: boolean; accept?: readonly string[] } & Common)
  | ({
      kind: "reference";
      /** The collection it links to, or several, such as `["posts", "pages"]` for a comment on either. */
      to: string | readonly string[];
      many?: boolean;
      onDelete?: "restrict" | "nullify";
    } & Common)
  | ({ kind: "json"; default?: unknown } & Common);

declare const holds: unique symbol;
declare const kept: unique symbol;
/** Whether a field always has a value: from its `default`, or because it's `required`. */
export type Kept = "default" | "required" | "optional";
type KeptBy<O> = O extends { default: unknown }
  ? "default"
  : O extends { required: true }
    ? "required"
    : "optional";
/** A field that remembers what it holds, so code that reads it is checked. */
export type Field<T, K extends Kept = Kept> = FieldDef & {
  readonly [holds]?: T;
  readonly [kept]?: K;
};
/** What a field holds: `Holds<typeof count>` is `number`. */
export type Holds<F> = F extends { readonly [holds]?: infer T } ? Exclude<T, undefined> : unknown;
/** Whether it always has a value. */
export type KeptOf<F> = F extends { readonly [kept]?: infer K } ? Exclude<K, undefined> : Kept;

type Options<K extends FieldDef["kind"], Given extends string = never> = Omit<
  Extract<FieldDef, { kind: K }>,
  "kind" | Given
>;
/** An id, or a list of them with `many`. */
type One<O> = O extends { many: true } ? string[] : string;
interface Described {
  label: string;
  help?: string;
  group?: string;
}
type Choices<C extends string> = Readonly<Record<C, string | Described>> | readonly C[];

type ChoiceOptions<C extends string> = Options<"choice", "choices" | "many" | "default"> &
  ({ many: true; default?: readonly NoInfer<C>[] } | { many?: false; default?: NoInfer<C> });
function choice<const C extends string, const O extends ChoiceOptions<C> = { many?: false }>(
  choices: Choices<C>,
  o?: O,
): Field<O extends { many: true } ? C[] : C, KeptBy<O>>;
function choice(
  choices: Choices<string>,
  o: Options<"choice", "choices"> = {},
): Field<string | string[]> {
  const all: [string, string | Described][] = Array.isArray(choices)
    ? choices.map((c) => [c, c])
    : Object.entries(choices);
  const named = Object.fromEntries(all.map(([id, c]) => [id, typeof c === "string" ? c : c.label]));
  const about = all.flatMap(([id, c]) => (typeof c === "string" ? [] : [[id, c] as const]));
  return {
    kind: "choice",
    choices: named,
    ...(about.length ? { explained: Object.fromEntries(about) } : {}),
    ...o,
  };
}

function json<T = unknown>(o: Options<"json", "default"> & { default: T }): Field<T, "default">;
function json<T = unknown>(
  o: Options<"json", "default"> & { required: true },
): Field<T, "required">;
function json<T = unknown>(o?: Options<"json", "default">): Field<T, "optional">;
function json(o: Options<"json"> = {}): Field<unknown> {
  return { kind: "json", ...o };
}

/** What a whole description holds: `HoldsAll<typeof webhook>`. */
export type HoldsAll<F> = { [K in keyof F]: Holds<F[K]> };

export const f = {
  /** Plain text: one line, or more with `multiline`. */
  text: <const O extends Options<"text">>(o?: O): Field<string, KeptBy<O>> => ({
    kind: "text",
    ...o,
  }),
  email: (o: Options<"text", "format"> = {}): Field<string> => ({
    kind: "text",
    format: "email",
    maxLength: 254,
    ...o,
  }),
  /** Formatted text, written in a visual editor. */
  richText: (o: Options<"richText"> = {}): Field<object> => ({ kind: "richText", ...o }),
  /** The last part of a record's address, made from another field with `from`. */
  slug: <const O extends Options<"slug">>(o?: O): Field<string, KeptBy<O>> => ({
    kind: "slug",
    indexed: true,
    ...o,
  }),
  number: <const O extends Options<"number">>(o?: O): Field<number, KeptBy<O>> => ({
    kind: "number",
    ...o,
  }),
  /** A whole number. */
  int: <const O extends Options<"number">>(o?: O): Field<number, KeptBy<O>> => ({
    kind: "number",
    int: true,
    ...o,
  }),
  /**
   * An amount of money, such as a price: `f.money({ currency: "USD" })`. It's saved in the currency's
   * smallest unit, so $12.50 is 1250, and a form shows and takes it as 12.50.
   */
  money: (o: Options<"number", "int" | "step"> & { currency: string }): Field<number> => ({
    kind: "number",
    int: true,
    ...o,
  }),
  boolean: <const O extends Options<"boolean">>(o?: O): Field<boolean, KeptBy<O>> => ({
    kind: "boolean",
    ...o,
  }),
  datetime: <const O extends Options<"datetime">>(o?: O): Field<string, KeptBy<O>> => ({
    kind: "datetime",
    ...o,
  }),
  /** One of a few, or with `many` any number of them: `f.choice({ left: "Left", right: "Right" })`. */
  choice,
  url: <const O extends Options<"url">>(o?: O): Field<string, KeptBy<O>> => ({ kind: "url", ...o }),
  /** An uploaded file, such as an image, by its id. */
  media: <const O extends Options<"media">>(o?: O): Field<One<O>> => ({ kind: "media", ...o }),
  /** Another record, by its collection, or one of several: `f.reference(["posts", "pages"])`. */
  reference: <const O extends Options<"reference", "to">>(
    to: string | readonly string[],
    o?: O,
  ): Field<One<O>, KeptBy<O>> => ({
    kind: "reference",
    to,
    ...o,
  }),
  /** Any value: `f.json<string[]>({ default: [] })`. */
  json,
};

/** The collections a link field can point to: one, or several. */
export const linksTo = (field: { to: string | readonly string[] }): readonly string[] =>
  typeof field.to === "string" ? [field.to] : field.to;
