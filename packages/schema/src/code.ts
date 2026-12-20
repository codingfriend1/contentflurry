/*
 * Colors for code in a text: which words are a comment, a string and so on. It reads code the way a
 * person skims it, not the way a compiler does, so it's small enough to run in a theme's sandbox. When
 * it's wrong, a word has another color, and the text is always exactly what was written.
 */

export type CodeKind =
  "comment" | "string" | "keyword" | "number" | "function" | "property" | "tag" | "text";

// Each pattern has a limit, so text without spaces, such as an image inside CSS, is read once.
const string = /"(?:\\.|[^"\\\n]){0,2000}"|(?<!\w)'(?:\\.|[^'\\\n]){0,2000}'/;
const script: [CodeKind, RegExp][] = [
  ["comment", /(?<!:)\/\/[^\n]*|\/\*[\s\S]*?\*\//],
  // Words between two tags are read by people, so `for` in them is only a word.
  ["text", /(?<=[\w"'}/]>)[^<>{}=;]+(?=[<{])|(?<=\})[^<>{}()=;,]+(?=<\/)/],
  ["string", string],
  ["string", /`(?:\\[\s\S]|[^`\\]){0,5000}`/],
  ["tag", /(?:<\/|(?<![\w)\]])<)(?:[A-Za-z][\w.-]*)?|\/>/],
  ["property", /(?<![\w-])[\w-]{1,80}(?==["{])|\b[A-Za-z_$][\w$]{0,80}(?=\??:\s)/],
  [
    "keyword",
    /(?<![.\w$])(?:import|export|default|const|let|if|else|return|async|await|function|for|new|null|true|false|undefined|interface|extends|try|catch|throw|typeof|from(?= ["'])|type(?= \w)|(?:of|in|as)(?= ))(?![\w$])/,
  ],
  ["function", /\b[A-Za-z_$][\w$]{0,80}(?=\()/],
  ["number", /\b\d[\d_.]*\b/],
];
const shell: [CodeKind, RegExp][] = [
  ["comment", /(?<=^|\s)#[^\n]*/m],
  ["string", /"(?:\\.|[^"\\]){0,2000}"|'[^']*'/],
  ["function", /(?<=^|[|&] )[a-z][\w-]*/m],
  ["property", /(?<=\s)--?[A-Za-z][\w-]*/],
];
const json: [CodeKind, RegExp][] = [
  ["property", /"(?:\\.|[^"\\\n]){0,2000}"(?=\s*:)/],
  ["string", /"(?:\\.|[^"\\\n]){0,2000}"/],
  ["keyword", /\b(?:true|false|null)\b/],
  ["number", /-?\b\d[\d.]*\b/],
];
const css: [CodeKind, RegExp][] = [
  ["comment", /\/\*[\s\S]*?\*\//],
  ["string", /"[^"\n]*"|'[^'\n]*'/],
  ["keyword", /@[\w-]+/],
  ["property", /(?<![\w-])[\w-]{1,80}(?=:\s)/],
  ["function", /(?<![\w-])[\w-]{1,80}(?=\()/],
  ["number", /(?<![\w-])\d[\d.]*[a-z%]*/],
];

const languages: Record<string, [CodeKind, RegExp][]> = {};
for (const [rules, names] of [
  [script, "ts tsx js jsx mjs typescript javascript html xml svg"],
  [shell, "sh bash shell zsh console"],
  [json, "json jsonc"],
  [css, "css scss"],
] as const)
  for (const name of names.split(" ")) languages[name] = rules;

/** Longer than this, it's left as it is, so a huge file never slows a page down. */
const longest = 20_000;

/** The code in pieces, in order. Put together again, they're the code. */
export function codeParts(code: string, language: string): [CodeKind, string][] {
  const rules = Object.hasOwn(languages, language) ? languages[language] : undefined;
  if (!rules || code.length > longest) return [["text", code]];
  const any = new RegExp(rules.map(([, rule]) => `(${rule.source})`).join("|"), "gm");
  const parts: [CodeKind, string][] = [];
  let at = 0;
  for (const match of code.matchAll(any)) {
    const kind = rules[match.slice(1).findIndex((found) => found !== undefined)]?.[0] ?? "text";
    if (match.index > at) parts.push(["text", code.slice(at, match.index)]);
    parts.push([kind, match[0]]);
    at = match.index + match[0].length;
  }
  if (at < code.length) parts.push(["text", code.slice(at)]);
  return parts;
}
