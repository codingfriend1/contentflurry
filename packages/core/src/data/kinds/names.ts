import { oneLine } from "@contentflurry/mail";
import { type Called, severalOf } from "../../content/type-names.ts";

/** “In short” becomes `in_short`. */
export const nameFrom = (label: string) =>
  label
    .normalize("NFKD")
    .replace(/[̀-ͯ'’]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 40)
    .replace(/_+$/, "") || "field";

/** What code and people call a new kind, from what one of them is called: “Case study” is `case_studies`. */
export function named(called: string, several = ""): { type: string; words: Called } {
  const said = (words: string) => oneLine(words, 40).replace(/^./u, (first) => first.toUpperCase());
  const one = said(called);
  const many = said(several) || severalOf(one);
  return { type: nameFrom(many), words: { one, many } };
}

/** `case_studies` live under `case-studies`. */
export const prefixFor = (type: string) => type.replaceAll("_", "-");
