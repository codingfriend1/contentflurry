/** How a content type or field is written for people, such as "Opening hours" for `opening_hours`. */
export const typeName = (s: string) =>
  s
    .replace(/[_-]/g, " ")
    .replace(/^\w/, (m) => m.toUpperCase())
    .replace(/([a-z])([A-Z])/g, "$1 $2");

/** The same for several of them, such as "Categories". */
export const typeNames = (s: string) => severalOf(typeName(s));

/** What several are called when one is a “T-shirt”: “T-shirts”. */
export const severalOf = (one: string) => {
  if (/[^aeiou]y$/.test(one)) return `${one.slice(0, -1)}ies`;
  if (/(s|x|ch|sh)$/.test(one)) return `${one}es`;
  return `${one}s`;
};

/** `case_study` becomes `case_studies`. */
export const pluralOf = (type: string) => typeNames(type).toLowerCase().replaceAll(" ", "_");

/** What one of a kind of content is called, and several of them. */
export interface Called {
  one: string;
  many: string;
}

/** “Books” becomes “Book”, as a start: whoever imports, or describes a type, can say it better. */
export const oneOf = (label: string) =>
  label
    .replace(/([^aeiou\s])ies$/i, (all, letter) =>
      /^(mov|ser|cook)/i.test(all) ? all : `${letter}y`,
    )
    .replace(/(ch|sh|x|ss)es$/i, "$1")
    .replace(/([^s])s$/i, "$1")
    .trim()
    .slice(0, 40);

/** What a kind of content is called when its description doesn't say: `case_studies` are “Case studies”. */
export function wordsFor(type: string, said: { one?: string; label?: string } = {}): Called {
  const name = said.label ?? typeName(type);
  const one = said.one ?? (/(ss|us|is|news)$/i.test(name) ? name : oneOf(name));
  return { one, many: said.label ?? severalOf(one) };
}
