import { foreignMarkdownToHtml } from "@contentflurry/core";
import { videoEmbed } from "@contentflurry/schema/video";

// An export file has posts as they were typed, not as WordPress shows them. This does what WordPress
// would before showing one: paragraphs from empty lines, players from video addresses, and the
// shortcodes and blocks that come with it. With a Markdown plugin, posts are kept as Markdown.

export interface RawContext {
  /** The address of a picture in the media library. */
  picture(id: number): { url: string; alt: string } | undefined;
  /** Pictures added to this post, in order, for a gallery that doesn't say which. */
  attached: number[];
  /** A block kept on its own, to use in many posts. */
  reusable(id: number): string | undefined;
  /** The post's footnotes, which are kept beside it. */
  footnotes: { id: string; content: string }[];
  warn(message: string): void;
}

const blockTags =
  "address|article|aside|blockquote|caption|center|dd|details|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|iframe|legend|li|main|menu|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul|video|audio";
const opens = new RegExp(`<(?:${blockTags})(?=[\\s/>])`, "gi");
const closes = new RegExp(`</(?:${blockTags})>`, "gi");
const startsBlock = new RegExp(`^</?(?:${blockTags})(?=[\\s/>])`, "i");

/** Blocks WordPress fills in when a page is shown, so the file only has their name. Nothing is lost with these. */
const quiet = new Set(["spacer", "more", "nextpage", "footnotes", "block", "separator"]);

export function rawToHtml(raw: string, ctx: RawContext): string {
  let text = raw.replace(/\r\n?/g, "\n");
  // A reusable block can have another inside it, but never itself.
  for (let depth = 0; depth < 3 && text.includes("<!-- wp:block "); depth++)
    text = text.replace(
      /<!-- wp:block \{[^{}]*"ref":(\d+)[^{}]*\} \/-->/g,
      (_, id: string) => ctx.reusable(Number(id)) ?? "",
    );
  const blocks = text.includes("<!-- wp:");
  text = text.replace(/<!-- wp:([\w/-]+)[^\n]*? \/-->/g, (_, name: string) => {
    if (name === "footnotes")
      return `<ol class="wp-block-footnotes footnotes">${ctx.footnotes.map((n) => `<li id="${n.id.replace(/[^\w-]/g, "")}">${n.content}</li>`).join("")}</ol>`;
    if (!quiet.has(name))
      ctx.warn(`The “${name}” block is filled in by WordPress itself, so it isn't here.`);
    return "";
  });
  text = text.replace(/<!--[\s\S]*?-->/g, "");
  text = videos(shortcodes(text, ctx));
  if (blocks) return text;
  return isMarkdown(raw) ? marked(text) : paragraphs(text);
}

/** Names for a page's design after a link or a picture, or on their own: `{.alignright}`, `{#top}`. */
const designNames =
  /(?<=[)\]])\{:?[ \t]*[.#][\w-][^{}\n]*\}|^[ \t]*\{:?[ \t]*[.#][\w-][^{}\n]*\}[ \t]*$/gm;
/** The same at the end of a heading. */
const headingNames = /^(#{1,6} [^\n{]*)\{:?[ \t]*[.#][\w-][^{}\n]*\}[ \t]*$/gm;

const marked = (source: string) => {
  const text = outsideCode(source, (part) =>
    part.replace(designNames, "").replace(headingNames, "$1"),
  );
  // A footnote right under a player would be taken for part of its HTML.
  return foreignMarkdownToHtml(text.replace(/\n(?=\[\^[^\]\n]+\]:)/g, "\n\n")).replace(
    /<blockquote>\s*<\/blockquote>/g,
    "",
  );
};

/** Change the text around code, which is kept as it was written. */
const outsideCode = (text: string, change: (part: string) => string) =>
  text
    .split(/(^```[\s\S]*?^```|`[^`\n]+`|<pre\b[\s\S]*?<\/pre>)/m)
    .map((part, i) => (i % 2 ? part : change(part)))
    .join("");

const code = /<(pre|code)\b[\s\S]*?<\/\1>/gi;
/** Any one of these is Markdown: a smaller heading, a link, bold words, a footnote or a list of three. */
const surely =
  /^#{2,6} \S|\[[^\]\n]+\]\((?:https?:|\/|#|mailto:)[^)\n]*\)|\*\*[^\s*][^*\n]*\*\*|^\[\^[^\]\n]+\]:|(?:^[-*+] \S.*(?:\n|$)){3}/m;
/** Someone could type one of these without meaning it, so it takes two kinds. */
const maybe = [
  /^# \S/m,
  /^> \S/m,
  /^[-*+] \S.*\n[-*+] \S/m,
  /^1\. \S.*\n+2\. \S/m,
  /^(?:---|\*\*\*)$/m,
];

/** Whether a post was written in Markdown. WordPress doesn't say, and shows the signs as text without a plugin. */
export function isMarkdown(raw: string): boolean {
  if (raw.includes("<!-- wp:")) return false;
  const text = raw.replace(/\r\n?/g, "\n").replace(code, "");
  return surely.test(text) || maybe.filter((sign) => sign.test(text)).length > 1;
}

/** The attributes of a shortcode, such as `[gallery ids="1,2"]`. */
function attributes(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, name = "", double, single, bare] of source.matchAll(
    /([\w-]+)=(?:"([^"]*)"|'([^']*)'|([^\s"'\]]+))/g,
  ))
    out[name.toLowerCase()] = double ?? single ?? bare ?? "";
  return out;
}

const quoted = (text: string) => text.replace(/&(?!#?\w+;)/g, "&amp;").replace(/"/g, "&quot;");

function shortcodes(source: string, ctx: RawContext): string {
  const text = source
    .replace(
      /\[caption\b([^\]]*)\]([\s\S]*?)\[\/caption\]/g,
      (_, attrs: string, inside: string) => {
        const picture = /(?:<a\b[^>]*>\s*)?<img\b[^>]*>(?:\s*<\/a>)?/i.exec(inside)?.[0] ?? "";
        const { caption = "", align = "" } = attributes(attrs);
        const words = inside.replace(picture, "").trim() || caption;
        return `\n\n<figure${align ? ` class="${quoted(align)}"` : ""}>${picture}<figcaption>${words}</figcaption></figure>\n\n`;
      },
    )
    .replace(/\[gallery\b([^\]]*)\]/g, (_, attrs: string) => {
      const { ids, include } = attributes(attrs);
      const wanted = (ids ?? include)?.split(",").map(Number) ?? ctx.attached;
      const pictures = wanted.flatMap((id) => ctx.picture(id) ?? []);
      if (pictures.length < wanted.length || !wanted.length)
        ctx.warn("A gallery here is missing pictures, because the file doesn't have them.");
      return `\n\n${pictures.map((p) => `<figure><img src="${quoted(p.url)}" alt="${quoted(p.alt)}"></figure>`).join("\n\n")}\n\n`;
    })
    .replace(/\[(embed|embedyt|youtube)\b[^\]]*\]\s*(\S+?)\s*\[\/\1\]/g, "\n\n$2\n\n")
    .replace(/\[(audio|video)\b([^\]]*)\](?:\s*\[\/\1\])?/g, (all, kind: string, attrs: string) => {
      const src = Object.values(attributes(attrs)).find((v) => /^https?:\/\//.test(v));
      return src ? `\n\n<${kind} controls src="${quoted(src)}"></${kind}>\n\n` : all;
    });
  // Others belong to plugins. Words in brackets are left alone, so only what's clearly one counts.
  const left = new Set(
    [
      ...text.matchAll(/\[([a-z][\w-]{1,40})\s+[\w-]+=["'\w][^\]]*\]|\[\/([a-z][\w-]{1,40})\]/g),
    ].map((m) => m[1] ?? m[2]),
  );
  for (const name of left)
    ctx.warn(`A plugin's [${name}] code is here as plain text. Take it out or replace it.`);
  return text;
}

/** The address of a video on a line of its own is a player. */
const videos = (text: string) =>
  text.replace(
    /^((?:\s*<(?:p|div|figure)\b[^>]*>)*)[ \t]*(https?:\/\/[^\s<>"]+)[ \t]*(?=$|<\/)/gm,
    (all, before: string, url: string) => {
      const address = url.replaceAll("&amp;", "&").replaceAll("&#038;", "&");
      return videoEmbed(address) ? `${before}<iframe src="${quoted(address)}"></iframe>` : all;
    },
  );

/** Paragraphs from empty lines, and line breaks from the rest, as WordPress's classic editor means them. */
function paragraphs(text: string): string {
  return text
    .split(/(<(?:pre|script|style)\b[\s\S]*?<\/(?:pre|script|style)>)/i)
    .map((part, i) => {
      if (i % 2) return part;
      return part
        .replace(/<[^<>]*>/g, (tag) => tag.replaceAll("\n", " "))
        .replace(/<br\s*\/?>\s*<br\s*\/?>/gi, "\n\n")
        .replace(opens, "\n\n$&")
        .replace(closes, "$&\n\n")
        .split(/\n[ \t\n]*\n/)
        .map((piece) => piece.trim())
        .filter(Boolean)
        .map((piece) => {
          const lines = piece.replace(/(?:<br\s*\/?>)?[ \t]*\n/gi, "<br>");
          return startsBlock.test(piece) ? lines : `<p>${lines}</p>`;
        })
        .join("\n");
    })
    .join("\n");
}
