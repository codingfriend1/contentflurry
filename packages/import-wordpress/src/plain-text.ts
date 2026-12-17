import { htmlToText } from "@contentflurry/core";

/** HTML as plain text, with its lines and paragraphs. */
export function plainText(source: string): string {
  return htmlToText(
    source
      .replace(/<br\b[^<>]*>/gi, "\uE000")
      .replace(/<\/(?:p|div|li|blockquote|pre|h[1-6])>/gi, "\uE001"),
  )
    .replace(/ ?\uE000 ?/g, "\n")
    .replace(/ ?\uE001 ?/g, "\n\n")
    .trim();
}
