/** How a content type or field is written for people, such as "Opening hours" for `opening_hours`. */
export const typeName = (s: string) =>
  s
    // A plugin's kind starts with the plugin: `plugins.shop.order` is a “Shop order”.
    .replace(/^plugins\.(\w+)\.(\w+)$/, (_, plugin: string, name: string) =>
      name.startsWith(plugin) ? name : `${plugin} ${name}`,
    )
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

/** The kind of content a plugin describes as `name`: `content.plugins.shop.order` in code. */
export const pluginKind = (plugin: string, name: string) =>
  `plugins.${plugin.replaceAll("-", "_")}.${name}`;

export const isPluginKind = (type: string) =>
  /^plugins\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(type);

/** What a path goes through: `posts.categories` is `posts` and then `categories`. A plugin's kind is one step. */
export function pathSteps(path: string): [type: string, ...fields: string[]] {
  const [first = "", ...rest] = path.split(".");
  return first === "plugins" && rest.length > 1
    ? [[first, ...rest.splice(0, 2)].join("."), ...rest]
    : [first, ...rest];
}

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
