import { typeNames } from "@contentflurry/core";
import { type FieldDef, f, linksTo } from "@contentflurry/schema";

/** The kinds of fields someone can add, in their words. */
export const fieldKinds = {
  text: ["Short text", "One line, such as a subtitle", (o) => f.text(o)],
  long: [
    "Long text",
    "A few sentences, without formatting",
    (o) => f.text({ multiline: true, ...o }),
  ],
  rich: [
    "Formatted text",
    "With headings, lists and links, in the visual editor",
    (o) => f.richText(o),
  ],
  number: ["Number", "Such as a page count", (o) => f.number(o)],
  money: ["Money", "Such as a price, in one currency", (o) => f.money({ currency: "USD", ...o })],
  boolean: ["Yes or no", "A box to tick", (o) => f.boolean(o)],
  choice: ["Choice", "From a list you make", (o) => f.choice([], o)],
  datetime: ["Date and time", "Such as when an event starts", (o) => f.datetime(o)],
  url: ["Web address", "A link to another page or site", (o) => f.url(o)],
  media: ["Image", "From your images", (o) => f.media(o)],
  reference: ["Link to content", "Such as a related post", (o) => f.reference("posts", o)],
} as const satisfies Record<
  string,
  readonly [string, string, (o: { label: string; help?: string }) => FieldDef]
>;
export type FieldKind = keyof typeof fieldKinds;
export const isFieldKind = (kind: unknown): kind is FieldKind =>
  typeof kind === "string" && Object.hasOwn(fieldKinds, kind);

/** Which of those a field is. */
export const kindOf = (field: FieldDef): FieldKind => {
  if (field.kind === "richText") return "rich";
  if (field.kind === "text") return field.multiline ? "long" : "text";
  if (field.kind === "number" && field.currency) return "money";
  return isFieldKind(field.kind) ? field.kind : "text";
};

/** “Choice: Easy, Medium, Hard”. */
export const kindWords = (field: FieldDef, plural = typeNames): string => {
  const [name] = fieldKinds[kindOf(field)];
  if (field.kind === "choice") {
    const choices = Object.values(field.choices);
    const more = choices.length - 5;
    return `${name}: ${choices.slice(0, 5).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  }
  if (field.kind === "reference")
    return `${name}: ${linksTo(field)
      .map((to) => plural(to).toLowerCase())
      .join(" or ")}`;
  if (field.kind === "number" && field.currency) return `${name}: ${field.currency}`;
  return name;
};

/** Choices from lines of text, next to the ones there are, which keep what they're saved as. */
export function choicesFrom(
  lines: string,
  known: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const choices: Record<string, string> = { ...known };
  for (const line of lines.split("\n").map((l) => l.trim())) {
    if (!line || Object.values(choices).includes(line)) continue;
    const base =
      line
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "choice";
    let id = base;
    for (let n = 2; id in choices; n++) id = `${base}-${n}`;
    choices[id] = line;
  }
  return choices;
}
