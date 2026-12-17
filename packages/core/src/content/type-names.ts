/** How a content type or field is written for people, such as "Opening hours" for `opening_hours`. */
export const typeName = (s: string) =>
  s
    .replace(/[_-]/g, " ")
    .replace(/^\w/, (m) => m.toUpperCase())
    .replace(/([a-z])([A-Z])/g, "$1 $2");

/** The same for several of them, such as "Categories". */
export const typeNames = (s: string) => {
  const one = typeName(s);
  if (/[^aeiou]y$/.test(one)) return `${one.slice(0, -1)}ies`;
  if (/(s|x|ch|sh)$/.test(one)) return `${one}es`;
  return `${one}s`;
};

/** What one of a kind of content is called, and several of them. */
export interface Called {
  one: string;
  many: string;
}
