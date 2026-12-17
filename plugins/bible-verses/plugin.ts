import {
  definePlugin,
  type FoundNotes,
  f,
  type MissingNotes,
  type Note,
  type NotesRequest,
  type PluginContext,
  type,
} from "@contentflurry/plugin-sdk";
import { type Book, books } from "./books.ts";
import { type Reference, referencesIn } from "./references.ts";

// Opens the verse when someone presses a reference such as John 3:16 in the text. It's an example of
// notes: the site gets a chapter the first time a page needs it and keeps it, so visitors' browsers
// never contact another site.

/** Free to share and quote. `code` is what the service calls it, `hub` what Bible Hub does. */
const translations = {
  bsb: { code: "BSB", short: "BSB", hub: "bsb" },
  web: { code: "ENGWEBP", short: "WEB", hub: "web" },
  kjv: { code: "eng_kjv", short: "KJV", hub: "kjv" },
} as const;
type Translation = keyof typeof translations;

/** About as much as is nice to read in a small window. */
const longest = 1200;

const slugOf = (translation: string, book: Book, chapter: number) =>
  `${translation}-${book.code.toLowerCase()}-${chapter}`;

/** The text of each verse, by its number. */
type Verses = Record<string, string>;

function read({ spans }: Reference, chapterOf: (chapter: number) => Verses | null): string | null {
  let complete = true;
  const said: { verse: string; text: string }[] = [];
  for (const { chapter, verse, toChapter, toVerse } of spans)
    for (let at = chapter; at <= toChapter; at++) {
      const verses = chapterOf(at);
      if (!verses) {
        // The rest is looked up all the same, so what's missing is fetched in one go.
        complete = false;
        continue;
      }
      const from = at === chapter ? verse : 1;
      const to = at === toChapter ? (toVerse ?? 999) : 999;
      for (const [n, text] of Object.entries(verses))
        if (Number(n) >= from && Number(n) <= to)
          said.push({ verse: at === spans[0]?.chapter ? n : `${at}:${n}`, text });
    }
  if (!complete || !said.length) return null;
  if (said.length === 1) return said[0]?.text ?? null;
  let text = "";
  for (const it of said) {
    const next = `${text && "\n"}${it.verse} ${it.text}`;
    if (text && text.length + next.length > longest) return `${text}\n…`;
    text += next;
  }
  return text;
}

/** The words of one verse, without footnotes and the line above a psalm. */
function wordsOf(content: unknown): string {
  const parts = Array.isArray(content) ? content : [];
  return parts
    .map((it) => (typeof it === "string" ? it : it?.descriptive ? "" : (it?.text ?? "")))
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/ (?=[,.;:!?’”])/g, "")
    .trim();
}

const hubName = ({ code, name }: Book) =>
  code === "SNG" ? "songs" : code === "PSA" ? "psalms" : name.toLowerCase().replace(/ /g, "_");

export default definePlugin({
  name: "bible-verses",
  version: "1.0.0",
  description:
    "Opens the verse when someone presses a reference such as John 3:16 in your text. Your site keeps the chapters it needs, so your visitors' browsers never contact another site.",
  permissions: ["content:read:*"],
  settings: {
    translation: f.choice(
      {
        bsb: "Berean Standard Bible",
        web: "World English Bible",
        kjv: "King James Version",
      },
      {
        label: "Translation",
        help: "These three are free for anyone to use.",
        default: "bsb",
      },
    ),
    more: f.boolean({
      label: "Link to the whole chapter on Bible Hub",
      help: "Nothing is loaded from there until someone follows the link.",
      default: true,
    }),
  },
  types: {
    bible_verses_chapter: type.collection({
      title: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ from: "title", unique: true, required: true }),
        verses: f.json({ required: true }),
      },
    }),
  },
  services: {
    bible: { host: "bible.helloao.org", why: "get the chapters your pages refer to" },
  },
  notes: { run: "find", prepare: "load" },
  handlers: {
    find: ({ texts }: NotesRequest, ctx): FoundNotes => {
      const translation = ctx.settings.translation as Translation;
      const { short, hub } = translations[translation];
      const missing = new Set<string>();
      const known = new Map<string, Verses | null>();
      const chapterOf = (book: Book, chapter: number): Verses | null => {
        const slug = slugOf(translation, book, chapter);
        if (!known.has(slug)) {
          const kept = ctx.bySlug("bible_verses_chapter", slug);
          known.set(slug, (kept?.data.verses as Verses | undefined) ?? null);
          if (!kept) missing.add(slug);
        }
        return known.get(slug) ?? null;
      };
      const notes = new Map<string, Note>();
      for (const it of texts.flatMap(referencesIn)) {
        const text = read(it, (chapter) => chapterOf(it.book, chapter));
        if (!text) continue;
        const chapter = it.spans[0]?.chapter ?? 1;
        const where = it.words.slice(it.words.search(/\d[\d\s:,;–—a-c-]*$/));
        notes.set(it.words, {
          find: it.words,
          title: `${it.book.name} ${where} (${short})`,
          text,
          ...(ctx.settings.more
            ? {
                link: {
                  href: `https://biblehub.com/${hub}/${hubName(it.book)}/${chapter}.htm`,
                  text: `Read ${it.book.name} ${chapter} on Bible Hub`,
                },
              }
            : {}),
        });
      }
      return { notes: [...notes.values()], missing: [...missing] };
    },

    load: async ({ missing }: MissingNotes, ctx) => {
      const got = await Promise.allSettled(missing.map((slug) => load(slug, ctx)));
      // An error makes the site try again. What was kept meanwhile isn't asked for twice.
      const problem = got.find((it) => it.status === "rejected");
      if (problem) throw problem.reason;
    },
  },
});

async function load(
  slug: string,
  ctx: Pick<PluginContext, "bySlug" | "create" | "fetch" | "publish">,
) {
  if (ctx.bySlug("bible_verses_chapter", slug)) return;
  const [translation = "", code, chapter] = slug.split("-");
  const book = books.find((b) => b.code.toLowerCase() === code);
  if (!Object.hasOwn(translations, translation) || !book) return;
  const { code: name, short } = translations[translation as Translation];
  const answer = await ctx.fetch("bible", `/api/${name}/${book.code}/${chapter}.json`);
  if (!answer.ok) throw new Error(`The Bible service answered ${answer.status}.`);
  const content = answer.json()?.chapter?.content;
  const verses: Verses = {};
  for (const it of Array.isArray(content) ? content : [])
    if (it?.type === "verse" && Number.isInteger(it.number))
      verses[it.number] = wordsOf(it.content);
  if (!Object.keys(verses).length) throw new Error("The Bible service sent something unexpected.");
  const title = `${book.name} ${chapter} (${short})`;
  ctx.publish(ctx.create("bible_verses_chapter", { title, slug, verses }).id);
}
