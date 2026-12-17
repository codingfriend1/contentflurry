import { t } from "./messages.ts";

/** An element of a page, with what's inside it. */
interface El {
  tag: string;
  attrs: Record<string, string>;
  children: (El | string)[];
}

const alone = new Set(
  "area base br col embed hr img input link meta param source track wbr".split(" "),
);
const asIs = new Set(["script", "style", "textarea", "title"]);
const piece =
  /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-z][\w-]*)\s*>|<([a-z][\w-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/gi;

/** A page as a tree. Themes are drawn by a library that closes its tags, so this can stay simple. */
export function pageTree(html: string): El {
  const root: El = { tag: "", attrs: {}, children: [] };
  const open = [root];
  const text = (to: number) => {
    const words = html.slice(at, to);
    if (words.trim()) open.at(-1)?.children.push(words);
  };
  let at = 0;
  piece.lastIndex = 0;
  for (let m = piece.exec(html); m; m = piece.exec(html)) {
    text(m.index);
    at = piece.lastIndex;
    const [, closes, opens, given = "", self] = m;
    if (closes) {
      const to = open.findLastIndex((e) => e.tag === closes.toLowerCase());
      if (to > 0) open.length = to;
    }
    if (!opens) continue;
    const attrs = Object.fromEntries(
      [...given.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)].map(
        ([, name = "", a, b, c]) => [name.toLowerCase(), a ?? b ?? c ?? ""],
      ),
    );
    const el: El = { tag: opens.toLowerCase(), attrs, children: [] };
    open.at(-1)?.children.push(el);
    if (asIs.has(el.tag)) {
      const end = html.toLowerCase().indexOf(`</${el.tag}`, at);
      el.children.push(html.slice(at, end < 0 ? undefined : end));
      at = end < 0 ? html.length : end;
      piece.lastIndex = at;
    } else if (!self && !alone.has(el.tag)) open.push(el);
  }
  text(html.length);
  return root;
}

const all = (el: El): El[] =>
  el.children.flatMap((c) => (typeof c === "string" ? [] : [c, ...all(c)]));

/** What a screen reader says for it. */
const nameOf = (el: El): string =>
  el.attrs["aria-label"] ||
  el.attrs["aria-labelledby"] ||
  el.attrs.title ||
  el.children
    .map((c) => (typeof c === "string" ? c : c.tag === "img" ? (c.attrs.alt ?? "") : nameOf(c)))
    .join("")
    .trim();

/** What's wrong with a page for the people who read it, in plain words. Empty when nothing is. */
export function pageProblems(html: string): string[] {
  const page = all(pageTree(html));
  const the = (tag: string) => page.filter((e) => e.tag === tag);
  const problems = new Set<string>();
  const add = (bad: unknown, ...say: Parameters<typeof t>) => bad && problems.add(t(...say));

  add(!the("html")[0]?.attrs.lang, "pageNoLang");
  add(!the("title").some((e) => nameOf(e)), "pageNoTitle");
  add(the("main").length !== 1, "pageMain", { count: the("main").length });
  add(the("h1").length !== 1, "pageH1", { count: the("h1").length });
  let last = 1;
  for (const e of page) {
    const level = Number(/^h([1-6])$/.exec(e.tag)?.[1]);
    if (!level) continue;
    add(level > last + 1, "pageHeadings", { tag: e.tag, words: nameOf(e), last });
    last = level;
  }
  for (const e of the("img"))
    add(e.attrs.alt === undefined, "pageNoAlt", { src: e.attrs.src ?? "" });
  for (const e of [...the("a").filter((a) => a.attrs.href !== undefined), ...the("button")])
    add(!nameOf(e), e.tag === "a" ? "pageEmptyLink" : "pageEmptyButton", {
      where: e.attrs.href ?? e.attrs.class ?? "",
    });
  const labels = new Set(the("label").map((e) => e.attrs.for));
  const wrapped = new Set(the("label").flatMap(all));
  for (const e of [...the("input"), ...the("select"), ...the("textarea")]) {
    if (["hidden", "submit", "button"].includes(e.attrs.type ?? "")) continue;
    const named =
      e.attrs["aria-label"] ||
      e.attrs["aria-labelledby"] ||
      wrapped.has(e) ||
      (e.attrs.id && labels.has(e.attrs.id));
    add(!named, "pageNoLabel", { name: e.attrs.name ?? e.tag });
  }
  const ids = page.flatMap((e) => e.attrs.id || []);
  for (const id of new Set(ids)) add(ids.indexOf(id) !== ids.lastIndexOf(id), "pageTwoIds", { id });
  return [...problems];
}
