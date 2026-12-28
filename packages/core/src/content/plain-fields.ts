import type { ContentType } from "@contentflurry/schema";
import { docToMarkdown, markdownToDoc } from "@contentflurry/text";

type Fields = Record<string, unknown>;

/** Fields as Claude and outside tools get them: formatted text as Markdown, the rest as it is. */
export function toPlainFields(def: ContentType | undefined, data: Fields): Fields {
  return Object.fromEntries(
    Object.entries(data).map(([name, value]) => [
      name,
      def?.fields[name]?.kind === "richText" ? docToMarkdown(value) : value,
    ]),
  );
}

/** The same fields on the way in. An HTML block in the Markdown still needs permission, which the broker checks. */
export function fromPlainFields(def: ContentType | undefined, fields: Fields): Fields {
  return Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [
      name,
      def?.fields[name]?.kind === "richText" && typeof value === "string"
        ? markdownToDoc(value)
        : value,
    ]),
  );
}
