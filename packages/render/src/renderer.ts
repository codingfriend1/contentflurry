import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import {
  all,
  answerScript,
  type Broker,
  blockHtml,
  ContentService,
  cleanHtml,
  countScript,
  type Doc,
  errorFields,
  htmlToText,
  InsightsService,
  isContentFlurryError,
  isTimeZone,
  type Logger,
  moreScript,
  newReference,
  type Principal,
  pageScript,
  parseThemeBlocks,
  parseThemeId,
  parseThemeOptions,
  parseThemeRecommends,
  playScript,
  resolveThemeOptions,
  sizedName,
  type ThemeBlock,
  type ThemeOption,
  type ThemePlace,
  type ThemeRecommendations,
  themePlaces,
  themeSettingsFor,
  zoneChanges,
} from "@contentflurry/core";
import { routeParams } from "@contentflurry/schema";
import { pageAddress } from "./address.ts";
import { compileModule } from "./compile.ts";
import { type FreshPart, FreshParts, freshSeconds, mostFresh } from "./fresh.ts";
import { focusCss, focusImages } from "./image-focus.ts";
import {
  type InteractiveFile,
  type InteractiveParts,
  interactiveFiles,
  interactiveFrame,
  placeParts,
} from "./interactive.ts";
import { type NoteFinder, noteCss, textsOf, withNotes } from "./notes.ts";
import { runInSandbox, SandboxError, type SandboxLimits } from "./sandbox.ts";
import {
  type FeedItem,
  feedUrl,
  headTags,
  injectHead,
  ownerHead,
  type PageMeta,
  plainText,
} from "./seo.ts";

/** Shared renders read published content only and carry no user (invariant 4). */
export const renderPrincipal: Principal = {
  id: "system:render",
  kind: "system",
  name: "Page renderer",
  permissions: [
    { can: ["see"], tables: [all], fields: ["all"], whose: "any", if: { published: true } },
    { can: ["see"], tables: ["images"], fields: ["all"], whose: "any", if: true },
  ],
};

/**
 * The same for a signed-in member, who also sees pages only members can open. It says only that
 * someone is a member, never which one, so members share these pages like everyone shares the others.
 */
const memberPrincipal: Principal = {
  id: "system:render-member",
  kind: "system",
  name: "Page renderer for members",
  permissions: [
    { can: ["see"], tables: [all], fields: ["all"], whose: "any", if: { published: true } },
    { can: ["see"], tables: ["images"], fields: ["all"], whose: "any", if: true },
  ],
  member: true,
};

/**
 * Who a page is drawn for: false for everyone, or a signed-in member with the groups they are in, such
 * as `["donations:supporters"]`. `true` is a member in no group.
 */
export type DrawnFor = boolean | readonly string[];

/** Members in the same groups share their pages. */
const viewerOf = (member: DrawnFor): Principal =>
  !member
    ? renderPrincipal
    : member === true || !member.length
      ? memberPrincipal
      : { ...memberPrincipal, groups: member };

const keyOf = (member: DrawnFor): string =>
  !member ? "guest" : member === true ? "member" : `member:${[...member].sort().join(",")}`;

/** Previews show drafts, so they are never cached and are only reachable with a signed link. */
export const previewPrincipal: Principal = {
  id: "system:preview",
  kind: "system",
  name: "Preview renderer",
  permissions: [{ can: ["see"], tables: [all], fields: ["all"], whose: "any", if: true }],
};

/** Draws what a plugin shows where someone put it in the text. `widget` says which it was, if any. */
type PieceFiller = (
  plugin: string,
  slot: string | null,
  path: string | null,
  page: { id: string; type: string } | null,
  visitor: "guest" | "member" | null,
) => Promise<{ html: string; tags: string[]; widget: string | null; fresh?: FreshPart }>;

/** Most different widgets in the text of one page. */
const mostPieces = 20;

export type SlotFiller = (
  slot: string,
  path: string | null,
  /** The item whose page it is, if it's one. */
  page: { id: string; type: string } | null,
  /** Widgets already shown in the text, as `plugin/name`. */
  inText: ReadonlySet<string>,
  /** Who the page is for. Null on a site without members. */
  visitor: "guest" | "member" | null,
) => Promise<{
  html: string;
  tags: string[];
  /** A plugin shows this in place of what the theme put there itself. */
  instead?: boolean;
  /** Parts drawn again while the page is kept. Each goes where `html` has `freshAt` with its number. */
  fresh?: FreshPart[];
}>;

/** How a piece that answers starts (see the plugin host). */
const answeringPiece = ' data-answers="/_p/';

/** How the SDK's `ShowMore` marks its link. */
const moreLink = ' data-more="';

/** How a video waiting to be played marks its link, the SDK's `Video` or a theme's own. */
const playLink = " data-play=";

/** See `fresh` in `SlotFiller`. */
export const freshAt = (n: number): string => `<cf-fresh-here n="${n}"></cf-fresh-here>`;

export interface LoadedTheme {
  modules: Record<string, string>;
  css: string;
  /** Settings the theme offers the owner, from its theme.json. */
  options: Record<string, ThemeOption>;
  /** The theme's own name for keeping its settings apart (theme.json `id`, else "site"). */
  id: string;
  /** Content types and plugins the theme suggests to the owner (theme.json `recommends`). */
  recommends: ThemeRecommendations;
  /** Blocks of its own that people can put in the text of a page. */
  blocks: ThemeBlock[];
  /** Where plugins can show in it. */
  places: ThemePlace[];
  /** Whether it shows comments, so the owner hears about it when it doesn't. */
  comments: boolean;
  mostRead: boolean;
  /** Web fonts the theme ships in its `fonts/` folder, by file name. */
  fonts: Record<string, Buffer>;
  /** What the browser loads for its interactive parts, by file name, and the file of each part. */
  interactive: InteractiveParts;
}

/** The largest web font a theme can bring. */
export const maxFontBytes = 512 * 1024;

/** A new page, as an email about it says it. */
export interface NewsItem {
  id: string;
  title: string;
  url: string;
  description: string;
  image: { url: string; alt: string } | null;
}

/** A tag for a page that lacks something because a plugin failed, so it's drawn again next time. */
export const unfinished = "unfinished";
const mayStore = (result: RenderResult) => result.status < 500 && !result.tags.includes(unfinished);

export interface RenderResult {
  status: number;
  html?: string;
  location?: string;
  /** Only members can open this page, and it was asked for as someone who isn't one. */
  private?: true;
  tags: string[];
  /** Why a render failed, for whoever is checking a theme (not shown to visitors). */
  error?: string;
  /** The error itself, for the developer's error page. Never sent to a visitor. */
  failure?: unknown;
  /** Parts still to be filled in, which happens each time the page is asked for. */
  fresh?: FreshParts;
}

const require = createRequire(import.meta.url);

/** Limits on theme source an agent can propose; a real theme is far smaller. */
export const themeSourceLimits = { files: 200, bytes: 1024 * 1024 } as const;

/** A folder's text files that `allowed` says yes to, by relative path. */
export function readSources(
  dir: string,
  allowed: (path: string) => boolean,
): Record<string, string> {
  const sources: Record<string, string> = {};
  const walk = (d: string) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(full);
        continue;
      }
      const rel = relative(dir, full).split(sep).join("/");
      if (allowed(rel)) sources[rel] = readFileSync(full, "utf8");
    }
  };
  walk(dir);
  return sources;
}

/** The editable text files of a theme folder (code and styles, not fonts or tests). */
export const readThemeSources = (dir: string) => readSources(dir, isThemeSource);

/** Whether a path may be part of a theme's source. Anything else is ignored or refused. */
export function isThemeSource(path: string): boolean {
  return (
    /^(?:[\w-]+\/)*[\w.-]+\.(?:tsx?|jsx?|css|json)$/.test(path) &&
    !path.split("/").includes("..") &&
    !/\.test\./.test(path) &&
    (!path.endsWith(".css") || path === "styles.css") &&
    (!path.endsWith(".json") || path === "theme.json")
  );
}

/** The web fonts in a theme folder's `fonts/`. Fonts aren't editable by agents; they come from the folder. */
export function readThemeFonts(dir: string): Record<string, Buffer> {
  const fonts: Record<string, Buffer> = {};
  const fontDir = join(dir, "fonts");
  if (!existsSync(fontDir)) return fonts;
  for (const name of readdirSync(fontDir)) {
    if (!/^[\w.-]+\.woff2$/.test(name)) continue;
    const bytes = readFileSync(join(fontDir, name));
    if (bytes.byteLength <= maxFontBytes) fonts[name] = bytes;
  }
  return fonts;
}

/** Compile theme source. Runs in trusted core code; the result is handed to the sandbox. */
export function compileTheme(
  sources: Record<string, string>,
  fonts: Record<string, Buffer> = {},
): LoadedTheme {
  const modules: Record<string, string> = {};
  let css = "";
  const options = parseThemeOptions(sources["theme.json"]);
  const id = parseThemeId(sources["theme.json"]);
  const recommends = parseThemeRecommends(sources["theme.json"]);
  for (const [rel, text] of Object.entries(sources)) {
    if (!isThemeSource(rel)) continue;
    if (rel === "theme.json") continue;
    if (rel === "styles.css") css = text;
    else modules[`theme:${rel}`] = compileModule(text, rel);
  }
  if (!modules["theme:index.tsx"]) throw new Error("The theme has no index.tsx");
  const shared = (name: string, files: string[]) => {
    const folder = join(dirname(require.resolve(`${name}/package.json`)), "src");
    const file = files.find((f) => existsSync(join(folder, f))) as string;
    return compileModule(readFileSync(join(folder, file), "utf8"), file);
  };
  modules["@contentflurry/theme-sdk"] = shared("@contentflurry/theme-sdk", ["index.tsx"]);
  // The package on npm has this one compiled already.
  modules["@contentflurry/schema/video"] = shared("@contentflurry/schema", [
    "video.ts",
    "video.js",
  ]);
  modules["@contentflurry/schema/content"] = shared("@contentflurry/schema", [
    "content.ts",
    "content.js",
  ]);
  modules["@contentflurry/schema/insights"] = shared("@contentflurry/schema", [
    "insights.ts",
    "insights.js",
  ]);
  modules["@contentflurry/schema/money"] = shared("@contentflurry/schema", [
    "money.ts",
    "money.js",
  ]);
  const says = (what: RegExp) =>
    Object.entries(sources).some(([file, text]) => /\.[jt]sx?$/.test(file) && what.test(text));
  return {
    modules,
    css: css + addedCss,
    fonts,
    options,
    id,
    recommends,
    blocks: parseThemeBlocks(sources["theme.json"]),
    places: themePlaces(sources),
    comments: says(/<Comments\b|\bcommentsOf\(|\.comments\b|\bcomments:\s*true/),
    mostRead: says(/\binsights\.(?:reads|views)["']\s*:\s*-1/),
    interactive: interactiveFiles("theme", modules, css),
  };
}

/** Read and compile a theme folder. */
export function loadTheme(dir: string): LoadedTheme {
  return compileTheme(readThemeSources(dir), readThemeFonts(dir));
}

/**
 * What every piece of theme code gets, and how it's drawn. A component can be `async`: until its answer
 * is there it draws nothing, and then everything is drawn again, with what each component gave kept. So
 * each runs once, and a page where nothing waits is drawn once.
 */
const start = `
import { Fragment, h, options as preact } from "preact";
import { renderToString } from "preact-render-to-string";
import { contentFor, itemsFor } from "@contentflurry/schema/content";
import { insightsFor } from "@contentflurry/schema/insights";
const input = JSON.parse(globalThis.__cf_input);
globalThis.__cf_dates = input.dates;
// What's live can't change during one drawing, and themes ask for the same things often, such as each
// post's picture. Each read still gets its own copy, so a theme that changes one changes nothing else.
const answers = new Map();
const call = (name, args) => {
  const asked = JSON.stringify(args ?? null);
  const key = name + asked;
  const text = answers.get(key) ?? globalThis.__cf_call(name, asked);
  // A list is seldom asked for twice, and can be long.
  if (args?.verb !== "find") answers.set(key, text);
  const r = JSON.parse(text);
  if ("error" in r) throw new Error(r.error);
  return r.value;
};
const read = (type, verb, ask) => call("content", { type, verb, ask });
const item = itemsFor(read);
const content = contentFor(read);
const options = Object.freeze(input.options ?? {});
const ctx = Object.freeze({
  content, options,
  settings: Object.freeze({ site: Object.freeze(input.site), theme: options }),
  media: Object.freeze({ get: (id) => (id ? call("media", { id: String(id) }) : null) }),
  user: Object.freeze({ isSignedIn: input.signedIn }),
  insights: Object.freeze({ get: insightsFor((_, { id }) => call("insights", { id })).get }),
  path: input.path, locale: input.locale, now: input.now, today: input.today,
  search: input.search && { ...input.search, results: item(input.search.results) },
  static: input.static === true, view: input.view, more: Object.freeze(input.more),
});
// For what the SDK draws itself, such as <Comments>.
globalThis.__cf_page = { ctx, call };
const asyncs = new WeakMap();
const given = new WeakMap();
let waiting = [];
const waits = (type) => {
  if (asyncs.has(type)) return asyncs.get(type);
  const drawn = function (props, context) {
    let kept = given.get(props);
    if (!kept) {
      const value = type.call(this, props, context);
      kept = { value };
      given.set(props, kept);
      if (typeof value?.then === "function") {
        kept.value = null;
        waiting.push(value.then((v) => { kept.value = v; }, (error) => { kept.failed = { error }; }));
      }
    }
    if (kept.failed) throw kept.failed.error;
    return kept.value;
  };
  asyncs.set(type, drawn);
  asyncs.set(drawn, drawn);
  return drawn;
};
const before = preact.vnode;
preact.vnode = (node) => {
  const { type } = node;
  if (typeof type === "function" && type !== Fragment && !type.prototype?.render) node.type = waits(type);
  before?.(node);
};
const draw = async (node) => {
  for (;;) {
    waiting = [];
    const html = renderToString(node);
    if (!waiting.length) return html;
    await Promise.all(waiting);
  }
};
`;

const entry = `${start}
import theme from "theme:index.tsx";
const layout = theme.layouts[input.layout] ?? (input.doc ? (input.like.map((name) => theme.layouts[name]).find(Boolean) ?? theme.layouts.default) : undefined);
const doc = layout && input.doc ? item(input.doc) : null;
if (doc && input.list) {
  const { type, ...which } = input.list;
  const { related } = doc;
  doc.related = (to, options) => (to === "items" ? content[type].find({ ...which, ...options }).then((all) => all) : related(to, options));
}
const body = await (layout ?? theme.layouts.notFound)({ ...ctx, doc });
const title = theme.title ? await theme.title({ ...ctx, doc }) : String(input.site.title ?? "");
globalThis.__cf_result = JSON.stringify({
  found: Boolean(layout),
  html: "<!doctype html>" + (await draw(h(theme.Document, { ...ctx, doc, title }, body))),
});
`;

/** Draws one part of the theme by itself, such as a fresh part or an email. `module` is a name of ours, checked against the theme's files. */
const freshEntry = (module: string) => `${start}
import Part from ${JSON.stringify(module)};
const posts = input.posts ? { posts: item(input.posts) } : {};
globalThis.__cf_result = await draw(h(Part, { ...input.props, ...posts, ...ctx }));
`;

// Rendered by core, not the theme, so it works even when the theme is broken.
const errorPage =
  '<!doctype html><html lang="en"><meta charset="utf-8"><title>Something went wrong</title>' +
  '<body style="font-family:system-ui;max-width:40rem;margin:4rem auto;padding:0 1rem">' +
  "<h1>This page could not be shown</h1><p>The site's theme had a problem. Please try again in a moment.</p>";

/** What to tell someone checking a theme: the theme's own error, but never the server's. */
const themeProblem = (err: unknown) =>
  err instanceof SandboxError || isContentFlurryError(err)
    ? err.message
    : "the server had a problem drawing it";

interface CacheEntry extends RenderResult {
  key: string;
  /** Roughly how much memory it takes. */
  size: number;
}

/** Pages kept in memory, and how many of them may be for addresses anyone can make up. */
const pageMemory = 64 * 1024 * 1024;
const mostMadeUp = 200;

/** Results on a search page, and how many more each "Show more" adds, up to the most. */
const searchStep = 20;
const searchMost = 100;

/** What core adds to every theme's styles. */
export const addedCss = focusCss + noteCss;

/** How many pages are drawn at the same time. */
const drawingAtOnce = 2;

const themeStyles = 'href="/_theme/styles.css"';

export class Renderer {
  private readonly broker: Broker;
  private theme: LoadedTheme;
  private readonly limits: Partial<SandboxLimits>;
  private readonly cacheEnabled: boolean;
  private readonly log: Logger | undefined;
  private readonly clock: () => Date;
  private readonly slots: SlotFiller | undefined;
  private readonly pieces: PieceFiller | undefined;
  private readonly notes: NoteFinder | undefined;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly byTag = new Map<string, Set<string>>();
  private readonly madeUp = new Set<string>();
  private readonly cacheBytes: number;
  private cacheSize = 0;
  private otherParts: ReadonlyMap<string, InteractiveFile>[] = [];
  private readonly inflight = new Map<string, Promise<RenderResult>>();

  /** Pages being drawn now, and those waiting for their turn. */
  private drawing = 0;
  private readonly turns: (() => void)[] = [];

  /** Counts changes, to notice one that happens while a page is being drawn. */
  private purges = 0;

  private readonly staticSite: boolean;
  private readonly onPurge: ((tags: readonly string[]) => void) | undefined;
  private dataVersion: number | undefined;

  constructor(options: {
    broker: Broker;
    theme: LoadedTheme;
    limits?: Partial<SandboxLimits>;
    cache?: boolean;
    /** Most memory for kept pages. */
    cacheBytes?: number;
    log?: Logger;
    clock?: () => Date;
    /** Fills `<cf-slot>` markers a theme leaves (plugin fragments). Output is already safe HTML. */
    slots?: SlotFiller;
    /** The same for the `<cf-piece>` markers `RichText` leaves. */
    pieces?: PieceFiller;
    /** Finds words in the text of a page that open a note. */
    notes?: NoteFinder;
    /**
     * The site is being exported as plain files: there is no server behind it, so themes are told
     * (`ctx.static`) to leave out search and forms, and plugin slots stay empty.
     */
    staticSite?: boolean;
    /** Told which pages are out of date, by their tags. "*" is all of them. */
    onPurge?: (tags: readonly string[]) => void;
  }) {
    this.staticSite = options.staticSite ?? false;
    this.slots = options.slots;
    this.pieces = options.pieces;
    this.notes = options.notes;
    this.broker = options.broker;
    this.theme = options.theme;
    this.limits = options.limits ?? {};
    this.cacheEnabled = options.cache ?? true;
    this.cacheBytes = options.cacheBytes ?? pageMemory;
    this.log = options.log;
    this.clock = options.clock ?? (() => new Date());
    this.broker.onPublicChange((tags) => this.purge(tags));
    this.onPurge = options.onPurge;
  }

  /** Switch to another version of the theme. Every cached page was made by the old one, so all go. */
  useTheme(theme: LoadedTheme): void {
    // A page that's open now may still ask for the old one's parts.
    this.keepParts(this.theme);
    this.theme = theme;
    this.purge(["*"]);
  }

  /** Render a page with a theme that isn't live yet, so the owner can look before switching. Never cached. */
  async renderWithTheme(theme: LoadedTheme, path: string): Promise<RenderResult> {
    this.keepParts(theme);
    try {
      return await this.drawWhole(path, this.broker.defaultLocale, undefined, theme);
    } catch (err) {
      return {
        status: 500,
        html: errorPage,
        tags: [],
        error: themeProblem(err),
        failure: err,
      };
    }
  }

  get css(): string {
    return this.fontsVersioned(this.theme.css);
  }

  /**
   * A short fingerprint of the live theme's styles. Pages name the stylesheet with it, so browsers
   * and the network in front can keep it for a year and still get a new one when the theme changes.
   */
  get cssVersion(): string {
    let known = this.cssHashes.get(this.theme);
    if (!known) {
      known = createHash("sha256").update(this.css).digest("base64url").slice(0, 12);
      this.cssHashes.set(this.theme, known);
    }
    return known;
  }
  private cssHashes = new WeakMap<LoadedTheme, string>();

  /**
   * A short fingerprint of a theme font, which its address carries so a browser can keep it for a
   * year and still get a new one the moment it changes.
   */
  fontVersion(name: string): string | undefined {
    const font = this.font(name);
    if (!font) return undefined;
    let known = this.fontHashes.get(font);
    if (!known) {
      known = createHash("sha256").update(font).digest("base64url").slice(0, 12);
      this.fontHashes.set(font, known);
    }
    return known;
  }
  private fontHashes = new WeakMap<Buffer, string>();

  private fontsVersioned(text: string): string {
    return text.replace(/\/_theme\/fonts\/([\w.-]+)(?![\w.?-])/g, (url, name: string) => {
      const v = this.fontVersion(name);
      return v ? `${url}?v=${v}` : url;
    });
  }

  /** Which theme is live, for keeping its settings apart from other themes'. */
  get themeId(): string {
    return this.theme.id;
  }

  /** The settings the live theme offers the owner. */
  get options(): Record<string, ThemeOption> {
    return this.theme.options;
  }

  /** Whether the live theme shows comments. */
  get showsComments(): boolean {
    return this.theme.comments;
  }

  /** Whether the live theme has a list of what's read most. */
  get showsMostRead(): boolean {
    return this.theme.mostRead;
  }

  /** Where plugins can show in the live theme. */
  get places(): ThemePlace[] {
    return this.theme.places;
  }

  /** The live theme's own blocks, for the editor. */
  get blocks(): ThemeBlock[] {
    return this.theme.blocks;
  }

  /** What the live theme suggests the owner add. */
  get recommends(): ThemeRecommendations {
    return this.theme.recommends;
  }

  /** A page with design settings that aren't saved, for the admin's live preview. Never cached. */
  async renderWithDesign(path: string, data: Record<string, unknown>): Promise<RenderResult> {
    const stand = {
      id: "preview:design",
      type: "design",
      locale: this.broker.defaultLocale,
      data,
    } as unknown as Doc;
    try {
      return await this.drawWhole(path, this.broker.defaultLocale, stand, this.theme);
    } catch (err) {
      return {
        status: 500,
        html: errorPage,
        tags: [],
        error: themeProblem(err),
        failure: err,
      };
    }
  }

  /** A file an interactive part needs, from the live theme or one shown lately. */
  interactiveFile(name: string): InteractiveFile | undefined {
    for (const files of [this.theme.interactive.files, ...this.otherParts]) {
      const file = files.get(name);
      if (file) return file;
    }
    return undefined;
  }

  private keepParts(theme: LoadedTheme): void {
    if (theme.interactive.files.size)
      this.otherParts = [theme.interactive.files, ...this.otherParts].slice(0, 10);
  }

  font(name: string): Buffer | undefined {
    return Object.hasOwn(this.theme.fonts, name) ? this.theme.fonts[name] : undefined;
  }

  /**
   * The page at an address, with what follows the `?` if there is any (see `pageAddress`). `member`
   * draws it for a signed-in member. Those are kept apart from everyone else's.
   */
  async render(
    address: string,
    locale = this.broker.defaultLocale,
    member: DrawnFor = false,
  ): Promise<RenderResult> {
    const key = `${locale}|${keyOf(member)}|${pageAddress(address).key}`;
    this.checkOutside();
    if (this.cacheEnabled) {
      const hit = this.cache.get(key);
      if (hit) {
        // Put back at the end, so the first one is always the one nobody asked for longest.
        this.cache.delete(key);
        this.cache.set(key, hit);
        return this.counted(await this.complete(hit));
      }
      const pending = this.inflight.get(key);
      if (pending) return this.counted(await this.complete(await pending));
    }
    // Coalesce: concurrent requests for one key share a single render.
    const started = this.purges;
    const work = this.renderUncached(
      address,
      locale,
      undefined,
      this.theme,
      undefined,
      true,
      member,
    ).finally(() => {
      if (this.inflight.get(key) === work) this.inflight.delete(key);
    });
    this.inflight.set(key, work);
    try {
      const result = await work;
      // Something changed while this was drawn, so it may show what was just made private.
      if (this.cacheEnabled && mayStore(result) && this.purges === started) this.store(key, result);
      return this.counted(await this.complete(result));
    } catch (err) {
      // The log leaves out what followed the `?`, which can say something about a visitor.
      // No stale fallback: a purged page may have been unpublished, and serving it would leak it.
      return this.failed("Theme render failed", err, { path: pageAddress(address).path });
    }
  }

  /** The item a visitor finds at an address, for a plugin's piece there. */
  pageAt(path: string, member: DrawnFor = false): { id: string; type: string } | null {
    const viewer = viewerOf(member);
    const locale = this.broker.defaultLocale;
    const match = path === "/" ? null : this.broker.resolvePath(viewer, path, locale);
    const doc =
      path === "/" ? this.homePage(viewer, locale) : match?.kind === "document" ? match.doc : null;
    return doc ? { id: doc.id, type: doc.type } : null;
  }

  /** The search page for some words. Never cached: every search is different. */
  async renderSearch(
    query: string,
    show = searchStep,
    locale = this.broker.defaultLocale,
    member: DrawnFor = false,
  ): Promise<RenderResult> {
    try {
      return await this.drawWhole(
        "/search",
        locale,
        undefined,
        this.theme,
        { query, show },
        true,
        member,
      );
    } catch (err) {
      return this.failed("Search render failed", err);
    }
  }

  /**
   * Render a page with a draft in place of its published version. With `path`, any page of the
   * site can be browsed that way (a draft menu shows on every page); without it, the draft's own
   * page, or the home page for a document that has none.
   */
  async renderPreview(documentId: string, path?: string): Promise<RenderResult> {
    try {
      const doc = this.broker.get(previewPrincipal, documentId, { drafts: true });
      const at = path ?? this.urlOf(doc) ?? "/";
      // A draft that was never published has no address to find it by: show it directly there.
      const direct = pageAddress(at).path === this.urlOf(doc) || (!path && !this.urlOf(doc));
      return await this.drawWhole(at, doc.locale, doc, this.theme, undefined, direct);
    } catch (err) {
      return this.failed("Preview render failed", err, { documentId });
    }
  }

  /**
   * A live page that only the team can open, for someone who works here. The rest of the page is what a
   * visitor gets, so nothing else that's private can show on it. `search` is the address from its
   * `?`. Never cached.
   */
  async renderForTeam(doc: Doc, search = ""): Promise<RenderResult> {
    try {
      return await this.drawWhole(`${this.urlOf(doc) ?? "/"}${search}`, doc.locale, doc);
    } catch (err) {
      return this.failed("Theme render failed", err, { documentId: doc.id });
    }
  }

  /**
   * Draw in the sandbox, a few at a time. Each takes a thread and its memory, and one CPU is no faster
   * with more. Pages that are kept go out at once meanwhile (D-170).
   */
  private async inTurn(run: Parameters<typeof runInSandbox>[0]): Promise<string> {
    if (this.drawing >= drawingAtOnce) await new Promise<void>((go) => this.turns.push(go));
    else this.drawing++;
    try {
      return await runInSandbox(run);
    } finally {
      const next = this.turns.shift();
      if (next) next();
      else this.drawing--;
    }
  }

  /** Log a render that failed, and answer with only the reference it was logged under. */
  private failed(what: string, err: unknown, fields: Record<string, unknown> = {}): RenderResult {
    const reference = newReference();
    this.log?.error(what, { event: "render.error", reference, ...fields, ...errorFields(err) });
    return {
      status: 500,
      html: `${errorPage}<p><small>Reference ${reference}</small></p>`,
      tags: [],
      failure: err,
    };
  }

  /**
   * Swap each `<cf-slot name="…">` for what plugins show there. What the theme put inside stays, and
   * comes first, unless a plugin is made to take its place.
   */
  private async fillSlots(
    drawn: string,
    tags: Set<string>,
    path: string | null,
    page: { id: string; type: string } | null,
    fresh: FreshParts,
    visitor: "guest" | "member" | null,
  ): Promise<string> {
    const { html, inText } = await this.fillPieces(drawn, tags, path, page, fresh, visitor);
    const marker = /<cf-slot name="([a-z][a-z0-9.-]*)">([\s\S]*?)<\/cf-slot>/g;
    const names = new Set([...html.matchAll(marker)].map((m) => m[1] as string));
    if (!names.size) return html;
    if (this.staticSite) return html.replace(marker, (_, _name, own: string) => own);
    const filled = new Map<string, { html: string; instead?: boolean }>();
    for (const name of names) {
      const result = this.slots
        ? await this.slots(name, path, page, inText, visitor)
        : { html: "", tags: [] };
      for (const t of result.tags) tags.add(t);
      // A theme can have a place twice. Its parts are the same ones, so they're taken once.
      const parts = (result.fresh ?? []).map((part) => fresh.add(part));
      const html = result.html.replace(
        /<cf-fresh-here n="(\d+)"><\/cf-fresh-here>/g,
        (_, n: string) => parts[Number(n)] ?? "",
      );
      filled.set(name, { ...result, html });
    }
    return html.replace(marker, (_, name: string, own: string) => {
      const { html, instead } = filled.get(name) ?? { html: "" };
      return instead ? html : own + html;
    });
  }

  /**
   * Swap each `<cf-piece name="plugin/name">` for what the plugin shows. Only the first of the same
   * piece is drawn: two forms with the same ids would confuse browsers and screen readers.
   */
  private async fillPieces(
    html: string,
    tags: Set<string>,
    path: string | null,
    page: { id: string; type: string } | null,
    fresh: FreshParts,
    visitor: "guest" | "member" | null,
  ): Promise<{ html: string; inText: Set<string> }> {
    const marker = /<cf-piece name="([a-z][a-z0-9-]*)(?:\/([a-z][a-z0-9.-]*))?"><\/cf-piece>/g;
    const inText = new Set<string>();
    const filled = new Map<string, string>();
    if (!this.staticSite && this.pieces)
      for (const [, plugin = "", slot] of html.matchAll(marker)) {
        const key = `${plugin}/${slot ?? ""}`;
        // A page can't be made slow by asking for very many.
        if (filled.has(key) || filled.size >= mostPieces) continue;
        const result = await this.pieces(plugin, slot ?? null, path, page, visitor);
        for (const t of result.tags) tags.add(t);
        const again = result.widget === null || inText.has(result.widget);
        const drawn = result.fresh ? fresh.add(result.fresh) : result.html;
        filled.set(key, again ? "" : `<div class="cf-piece">${drawn}</div>`);
        if (result.widget !== null) inText.add(result.widget);
      }
    return {
      html: html.replace(marker, (_, plugin: string, slot?: string) => {
        const key = `${plugin}/${slot ?? ""}`;
        const piece = filled.get(key) ?? "";
        filled.delete(key);
        return piece;
      }),
      inText,
    };
  }

  /** Changes made here purge their own pages; another process can't tell this one which. */
  checkOutside(): void {
    const version = this.broker.dataVersion();
    if (this.dataVersion !== undefined && this.dataVersion !== version) this.purge(["*"]);
    this.dataVersion = version;
  }

  /** Changes with everything that can change a page. Ask before drawing one, for `mayKeep`. */
  get changes(): number {
    return this.purges;
  }

  /**
   * How many seconds something else may keep a page drawn since `changes`. None if the site changed
   * meanwhile, since whoever keeps it was told about that before it had the page.
   */
  mayKeep(result: RenderResult, changes: number, most: number): number {
    if (!this.cacheEnabled || !mayStore(result) || this.purges !== changes) return 0;
    const left = result.fresh?.left(this.clock().getTime()) ?? most;
    return Math.max(0, Math.min(most, left));
  }

  purge(tags: readonly string[]): void {
    this.onPurge?.(tags);
    // Nobody who asks from now on may be given a page that was started before the change.
    this.purges++;
    this.inflight.clear();
    // "*" means everything changed at once, e.g. after a backup is restored.
    if (tags.includes("*")) {
      this.forgetAll();
      return;
    }
    for (const tag of tags) {
      for (const key of this.byTag.get(tag) ?? []) this.drop(key);
    }
  }

  private store(key: string, result: RenderResult): void {
    this.drop(key);
    const entry: CacheEntry = {
      ...result,
      key,
      size: 2 * (key.length + (result.html?.length ?? 0)),
    };
    this.cache.set(key, entry);
    this.cacheSize += entry.size;
    if (result.status === 404 || key.includes("?")) this.madeUp.add(key);
    for (const tag of result.tags) {
      const keys = this.byTag.get(tag) ?? new Set<string>();
      keys.add(key);
      this.byTag.set(tag, keys);
    }
    // Those can be made up without end, so they can't push out the pages people really visit.
    if (this.madeUp.size > mostMadeUp) this.drop(this.madeUp.keys().next().value ?? "");
    while (this.cacheSize > this.cacheBytes && this.cache.size > 1)
      this.drop(this.cache.keys().next().value ?? "");
  }

  private drop(key: string): void {
    const entry = this.cache.get(key);
    if (!entry) return;
    this.cache.delete(key);
    this.madeUp.delete(key);
    this.cacheSize -= entry.size;
    for (const tag of entry.tags) {
      const keys = this.byTag.get(tag);
      keys?.delete(key);
      if (!keys?.size) this.byTag.delete(tag);
    }
  }

  private forgetAll(): void {
    this.cache.clear();
    this.madeUp.clear();
    this.byTag.clear();
    this.cacheSize = 0;
  }

  /** A page that isn't kept, with everything in it. */
  private async drawWhole(...args: Parameters<Renderer["renderUncached"]>): Promise<RenderResult> {
    return this.complete(await this.renderUncached(...args));
  }

  /** The page as a visitor gets it: its fresh parts filled in, and our script if it needs one. */
  private async complete(result: RenderResult): Promise<RenderResult> {
    if (result.html === undefined) return result;
    let html = result.fresh
      ? await result.fresh.fill(result.html, this.clock().getTime(), this.purges)
      : result.html;
    // Only a page with an interactive part carries this, or one whose piece can show one later.
    if (html.includes(interactiveFrame) || html.includes(answeringPiece))
      html = html.replace(/<\/head>/i, () => `<script>${pageScript}</script></head>`);
    if (html.includes(answeringPiece))
      html = html.replace(/<\/head>/i, () => `<script>${answerScript}</script></head>`);
    if (html.includes(moreLink))
      html = html.replace(/<\/head>/i, () => `<script>${moreScript}</script></head>`);
    if (html.includes(playLink))
      html = html.replace(/<\/head>/i, () => `<script>${playScript}</script></head>`);
    // A theme's preload link has to name the same address as its styles, or the font comes twice.
    if (html.includes("/_theme/fonts/")) html = this.fontsVersioned(html);
    return html === result.html ? result : { ...result, html };
  }

  /** With the script that counts readers, for a page visitors open, while the owner wants that (D-176). */
  private counted(result: RenderResult): RenderResult {
    if (result.status !== 200 || !result.html || this.staticSite || !this.broker.views.since())
      return result;
    const html = result.html.replace(/<\/head>/i, () => `<script>${countScript}</script></head>`);
    return { ...result, html };
  }

  /**
   * A page as the theme draws it, its stylesheet named with its fingerprint. That's done before the
   * page is kept, and switching themes forgets every kept page.
   */
  private async renderUncached(...args: Parameters<Renderer["drawPage"]>): Promise<RenderResult> {
    const result = await this.drawPage(...args);
    if (!result.html?.includes(themeStyles)) return result;
    const theme = args[3] ?? this.theme;
    if (theme !== this.theme) return result;
    return {
      ...result,
      html: result.html.replaceAll(
        themeStyles,
        () => `href="/_theme/styles.css?v=${this.cssVersion}"`,
      ),
    };
  }

  private async drawPage(
    address: string,
    locale: string,
    preview?: Doc,
    theme = this.theme,
    searchFor?: { query: string; show: number },
    previewHere = true,
    member: DrawnFor = false,
    email?: { module: string; ids: readonly string[]; words: object },
  ): Promise<RenderResult> {
    const { path, view, more } = pageAddress(address);
    const viewer = viewerOf(member);
    // `routes` changes when addresses move for a whole type, or with a redirect. `paths`, when one comes or goes.
    const tags = new Set<string>(["routes", "paths", "type:site", "members"]);
    let closed = false;
    const toData = (doc: Doc) => {
      tags.add(`doc:${doc.id}`);
      return {
        id: doc.id,
        type: doc.type,
        slug: doc.slug,
        url: this.urlOf(doc),
        editedAt: doc.editedAt,
        data: this.sized(this.broker.withoutSensitive(doc.type, doc.data), tags) as Doc["data"],
      };
    };
    /** As a theme gets it: its fields on it, beside what the site says about it. */
    const asItem = ({ data, ...own }: ReturnType<typeof toData>) => ({
      ...data,
      ...own,
      status: "published",
    });

    let layout = "notFound";
    let status = 404;
    let doc: ReturnType<typeof toData> | null = null;
    let source: Doc | null = null;
    /** What a list of a kind of content is called, such as “Books”. */
    let listed = "";
    /** What its `items` are, for a page that lists other content. */
    let list: { type: string; query?: object; sort?: object } | null = null;
    let search: {
      query: string;
      results: (ReturnType<typeof asItem> & { snippet: string })[];
      close: boolean;
      more: string | null;
    } | null = null;
    if (searchFor !== undefined) {
      // Results depend on the words, not just the path, so search pages are never cached.
      const query = searchFor.query.trim().slice(0, 200);
      const show = Math.min(
        Math.max(Math.trunc(searchFor.show) || searchStep, searchStep),
        searchMost,
      );
      const found = query ? this.broker.search(viewer, query, { locale, limit: show + 1 }) : [];
      search = {
        query,
        results: found
          .slice(0, show)
          .map((r) => ({ ...asItem(toData(r.doc)), snippet: r.snippet })),
        close: found.some((r) => r.close),
        more:
          found.length > show && show < searchMost
            ? `/search?q=${encodeURIComponent(query)}&show=${show + searchStep}#result-${show + 1}`
            : null,
      };
      layout = "search";
      status = 200;
    } else if (preview && previewHere && this.urlOf(preview)) {
      source = preview;
      doc = toData(preview);
      layout = preview.type;
      status = 200;
    } else if (preview && previewHere && path === "/") {
      // Menus, site settings and other documents without a page of their own: show the home
      // page, with the draft swapped in wherever the theme reads it.
      layout = "home";
      status = 200;
    } else if (path === "/") {
      status = 200;
      const front = this.homePage(viewer, locale);
      if (front) {
        source = front;
        doc = { ...toData(front), url: "/" };
        layout = front.type;
      } else layout = "home";
    } else {
      const match = this.broker.resolvePath(viewer, path, locale);
      // One address for the page that's shown first. Not for good: the owner can choose another.
      if (
        match.kind === "document" &&
        match.doc.id === this.homePage(viewer, locale)?.id &&
        !preview
      )
        return { status: 302, location: "/", tags: [...tags] };
      if (match.kind === "redirect")
        return { status: match.status, location: match.to, tags: [...tags] };
      if (match.kind === "private") {
        closed = true;
      } else if (match.kind === "document") {
        // Its own changes say when its address changes, and no other item can take it (D-194).
        tags.delete("paths");
        const found = preview && match.doc.id === preview.id ? preview : match.doc;
        source = found;
        doc = toData(found);
        layout = found.type;
        status = 200;
      } else if (path.length > 1 && path.endsWith("/")) {
        // Old sites often used a trailing slash; send it to the address without one.
        const bare = path.replace(/\/+$/, "");
        if (
          this.broker.resolvePath(viewer, bare, locale).kind !== "none" ||
          bare === this.postsPath(viewer, locale) ||
          this.listAt(viewer, bare, locale)
        ) {
          return { status: 301, location: bare, tags: [...tags] };
        }
      } else {
        // And the other way: WordPress addresses were saved with the slash, but people type them without.
        const slashed = this.broker.resolvePath(viewer, `${path}/`, locale);
        if (slashed.kind === "redirect")
          return { status: slashed.status, location: slashed.to, tags: [...tags] };
        if (path === this.postsPath(viewer, locale)) {
          layout = "home";
          status = 200;
        } else {
          const all = this.listAt(viewer, path, locale);
          if (all) {
            tags.add(`type:${all.type}`);
            doc = all.doc;
            list = all.list;
            listed = all.title;
            layout = "list";
            status = 200;
          }
        }
      }
    }
    // What posts link to, such as a genre, lists them, as a category does.
    const sorts =
      doc && source && this.broker.kinds.isMade(layout) ? this.postsBy(layout) : undefined;
    if (doc && sorts)
      list = { type: "posts", query: { [sorts]: doc.id }, sort: { publishedAt: -1 } };
    if (doc && source && this.notes) {
      const page = { id: source.id, type: source.type };
      const found = await this.notes(page, textsOf(doc.data), source === preview);
      for (const tag of found.tags) tags.add(tag);
      doc = { ...doc, data: withNotes(doc.data, found.notes) as Doc["data"] };
    }
    // In a preview, the draft stands in for its published version in every read.
    const draft = (d: Doc) => (preview && d.id === preview.id ? preview : d);
    const published = this.broker.find(viewer, "site", { limit: 1, locale })[0];
    const site = preview?.type === "site" ? preview : published && draft(published);
    tags.add("type:design");
    const design =
      preview?.type === "design" ? preview : this.broker.find(viewer, "design", { limit: 1 })[0];
    const options = resolveThemeOptions(theme.options, themeSettingsFor(design?.data, theme.id));
    const insights = new InsightsService(this.broker, viewer, {
      onRead: (tag) => tags.add(tag),
      page: true,
      all: true,
    });
    const content = new ContentService(this.broker, viewer, {
      locale,
      insights,
      onRead: (tag) => tags.add(tag),
      live: true,
      preview,
      fields: (doc, wanted) => {
        // A preview brings what's being written, which the broker hasn't looked at.
        const data = this.broker.withoutSensitive(doc.type, doc.data);
        return this.sized(
          wanted
            ? Object.fromEntries(
                wanted.filter((f) => Object.hasOwn(data, f)).map((f) => [f, data[f]]),
              )
            : data,
          tags,
        ) as Doc["data"];
      },
    });
    const host = (name: string, args: unknown): unknown => {
      const a = (args ?? {}) as {
        type?: string;
        id?: string;
        name?: string;
      };
      switch (name) {
        case "content": {
          const { verb, ask } = args as { verb?: unknown; ask?: unknown };
          if (!["get", "find", "related", "count", "authors"].includes(String(verb)))
            throw new SandboxError("error", "A theme can only read content.");
          return content.call(String(a.type), String(verb), (ask ?? {}) as Record<string, unknown>);
        }
        case "media": {
          tags.add(`media:${a.id}`);
          try {
            const m = this.broker.images.get(viewer, String(a.id));
            return {
              id: m.id,
              url: m.url,
              alt: m.alt,
              width: m.width,
              height: m.height,
              mime: m.mime,
              srcset: m.srcset,
            };
          } catch {
            return null;
          }
        }
        case "comments": {
          const id = String(a.id);
          tags.add("comments");
          tags.add(`comments:${id}`);
          try {
            this.broker.get(viewer, id); // Only for a page this visitor can open.
          } catch {
            tags.add(`doc:${id}`);
            return null;
          }
          const comments = this.broker.comments.forPage(id);
          return comments && { ...comments, open: comments.open && !this.staticSite && !preview };
        }
        case "insights": {
          const id = String(a.id);
          try {
            this.broker.get(viewer, id); // Only for a page this visitor can open.
          } catch {
            tags.add(`doc:${id}`);
            return null;
          }
          return insights.of([id]).get(id) ?? null;
        }
        default:
          throw new SandboxError("error", `Unknown host function ${name}`);
      }
    };
    /** Whether they're signed in, and never who they are. Null on a site without members. */
    const visitor =
      this.staticSite || !this.broker.members.settings() ? null : member ? "member" : "guest";
    const input = {
      path,
      view,
      more,
      locale,
      site: site ? toData(site).data : {},
      options,
      signedIn: visitor && visitor === "member",
      static: this.staticSite,
    };
    const time = () => ({
      now: this.clock().toISOString(),
      today: this.broker.today(),
      dates: {
        style: site?.data.dateStyle,
        changes: isTimeZone(site?.data.timezone)
          ? zoneChanges(site.data.timezone, this.clock().getTime())
          : [],
      },
    });
    if (email) {
      const posts = email.ids.flatMap((id) => {
        try {
          return asItem(toData(this.broker.get(viewer, id)));
        } catch {
          return []; // It went offline since.
        }
      });
      const html = await this.inTurn({
        entry: freshEntry(email.module),
        modules: theme.modules,
        host,
        limits: this.limits,
        input: { ...input, ...time(), props: email.words, posts },
      });
      return { status: 200, html, tags: [...tags] };
    }
    const out = await this.inTurn({
      entry,
      modules: theme.modules,
      host,
      limits: this.limits,
      // A type made in the admin has what a post has, so it looks like one until the theme knows it.
      input: {
        ...input,
        ...time(),
        layout,
        like:
          layout === "list"
            ? ["pages"]
            : this.broker.kinds.isMade(layout)
              ? [...(sorts ? ["list"] : []), "posts"]
              : [],
        doc: doc && asItem(doc),
        list,
        search,
      },
    });
    const parsed = JSON.parse(out) as { found: boolean; html: string };
    const found = parsed.found;
    const focused = (text: string) =>
      focusImages(text, (id) => {
        // Also for a picture in old HTML, which nothing asked the broker for.
        tags.add(`media:${id}`);
        try {
          const { focus } = this.broker.images.get(viewer, id);
          return focus.x === 50 && focus.y === 50 ? null : focus;
        } catch {
          return null;
        }
      });
    const fresh = new FreshParts(focused);
    const drawFresh = async (module: string, props: unknown, instead: string): Promise<string> => {
      try {
        const html = await this.inTurn({
          entry: freshEntry(module),
          modules: theme.modules,
          host,
          limits: { ...this.limits, timeoutMs: Math.min(this.limits.timeoutMs ?? 500, 500) },
          input: { ...input, ...time(), props },
        });
        return placeParts(html, theme.interactive.parts);
      } catch (err) {
        // Someone checking a theme that isn't live yet has to hear about it.
        if (theme !== this.theme) throw err;
        // The page is fine without it, so what the theme put there for this shows.
        this.log?.error("Part of a page failed", { part: module, path, ...errorFields(err) });
        return instead;
      }
    };
    let html = await this.fillSlots(
      this.takeFresh(placeParts(parsed.html, theme.interactive.parts), theme, fresh, drawFresh),
      tags,
      found && status === 200 ? path : null,
      found && source ? { id: source.id, type: source.type } : null,
      fresh,
      visitor,
    );
    html = focused(html);
    if (found && status === 200) {
      const meta = this.pageMeta(source, path, site, tags, listed);
      html = ownerHead(injectHead(html, headTags(meta)), meta);
    }
    // A document whose type the theme can't show is a 404, not an empty 200.
    return {
      status: found ? status : 404,
      html,
      tags: [...tags],
      ...(closed ? { private: true } : {}),
      ...(fresh.size ? { fresh } : {}),
    };
  }

  /** Takes out each `<cf-fresh>` the theme drew, to be filled in whenever the page is asked for. */
  private takeFresh(
    html: string,
    theme: LoadedTheme,
    fresh: FreshParts,
    draw: (module: string, props: unknown, instead: string) => Promise<string>,
  ): string {
    return html.replace(
      /<cf-fresh part="([\w-]+)" seconds="(\d+)" data="([^"]*)">([\s\S]*?)<\/cf-fresh>/g,
      (_, name: string, seconds: string, data: string, instead: string) => {
        const module = [`theme:fresh/${name}.tsx`, `theme:fresh/${name}.jsx`].find((m) =>
          Object.hasOwn(theme.modules, m),
        );
        if (!module)
          throw new SandboxError(
            "error",
            `The theme shows a fresh part called "${name}", but it has no fresh/${name}.tsx`,
          );
        // Files on their own can't change, so what's there for that shows.
        if (this.staticSite || fresh.size >= mostFresh) return instead;
        const props: unknown = JSON.parse(decodeURIComponent(data));
        return fresh.add({
          seconds: Math.min(Math.max(Number(seconds), freshSeconds.least), freshSeconds.most),
          draw: () => draw(module, props, instead),
        });
      },
    );
  }

  private pageMeta(
    doc: Doc | null,
    path: string,
    site: Doc | undefined,
    tags: Set<string>,
    listed = "",
  ): PageMeta {
    const s = site?.data ?? {};
    const siteTitle = String(s.title ?? "");
    const picture = (id: unknown): NonNullable<PageMeta["image"]> | null => {
      if (typeof id !== "string") return null;
      tags.add(`media:${id}`);
      try {
        const m = this.broker.images.get(renderPrincipal, id);
        return { url: m.url, alt: m.alt, width: m.width, height: m.height };
      } catch {
        return null;
      }
    };
    const home = path === "/";
    const feed = { title: siteTitle, url: "/feed.xml" };
    const feeds = this.broker.types.posts ? [feed] : [];
    const homeTitle = home ? String(s.homeTitle ?? "") : "";
    const homeDescription = home ? String(s.homeDescription ?? "") : "";
    const icon = picture(s.icon)?.url ?? null;
    if (!doc) {
      return {
        title: listed || homeTitle || siteTitle,
        siteTitle,
        url: path,
        description: listed
          ? `${listed} on ${siteTitle}.`
          : homeDescription || String(s.tagline ?? ""),
        image: picture(s.shareImage),
        home,
        ownTitle: homeTitle,
        icon,
        feeds,
        hidden: s.hideFromSearch === true,
      };
    }
    const d = doc.data;
    const ownTitle = homeTitle || String(d.searchTitle ?? "");
    const title = ownTitle || String(d.title ?? d.name ?? siteTitle);
    const own = this.postsBy(doc.type) ? this.urlOf(doc) : null;
    // What the owner wrote for search engines stays whole. Anything else is cut where search
    // results cut it, at a word.
    const description =
      homeDescription ||
      (typeof d.searchDescription === "string" && d.searchDescription.trim()) ||
      plainText(d.excerpt || d.description || d.body || "", 155) ||
      (own ? `Everything about ${title} on ${siteTitle}.` : "");
    const image = picture(d.cover) ?? picture(s.shareImage);
    tags.add("names");
    // A role isn't a person's name, so search engines only hear a name someone chose.
    const author = () => {
      try {
        this.broker.get(renderPrincipal, doc.id);
        return this.broker.staff.publicName(doc.createdBy) || null;
      } catch {
        return null; // For members only, so search engines don't read it.
      }
    };
    const isArticle = "publishedAt" in (this.broker.types[doc.type]?.fields ?? {});
    return {
      title,
      siteTitle,
      url: home ? path : (this.urlOf(doc) ?? path),
      description,
      image,
      ownTitle,
      icon,
      // Its own feed comes first, since some readers take only that one.
      feeds: own ? [{ title: `${title} · ${siteTitle}`, url: feedUrl(own) }, ...feeds] : feeds,
      hidden: s.hideFromSearch === true || d.hideFromSearch === true,
      home,
      trail: home ? [] : [{ title: siteTitle, url: "/" }, ...this.filedUnder(doc, tags)],
      article: isArticle
        ? {
            publishedAt: (d.publishedAt as string | undefined) ?? null,
            updatedAt: doc.editedAt,
            author: author(),
          }
        : null,
    };
  }

  /**
   * Adds the smaller copies of library images (`srcset`) and their size to rich text image nodes,
   * so themes can send phones a small file and reserve the image's space. HTML blocks are cleaned
   * here, on the way to the theme, so a theme never sees the HTML as it was saved.
   */
  private sized(value: unknown, tags: Set<string>): unknown {
    if (Array.isArray(value)) return value.map((v) => this.sized(v, tags));
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    const attrs = node.attrs as Record<string, unknown> | undefined;
    if (node.type === "legacyHtml") {
      const html = cleanHtml(blockHtml(node));
      return { type: "legacyHtml", attrs: { html, text: htmlToText(html) } };
    }
    if (node.type === "image" && typeof attrs?.mediaId === "string") {
      tags.add(`media:${attrs.mediaId}`);
      try {
        const m = this.broker.images.get(renderPrincipal, attrs.mediaId);
        return {
          ...node,
          attrs: {
            ...attrs,
            ...(m.srcset ? { srcset: m.srcset } : {}),
            width: attrs.width ?? m.width,
            height: attrs.height ?? m.height,
          },
        };
      } catch {
        return node;
      }
    }
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, this.sized(v, tags)]));
  }

  /** The page the owner chose to show first, if this viewer can open it. */
  private homePage(viewer: Principal, locale?: string): Doc | null {
    const site = this.broker.find(viewer, "site", { limit: 1, ...(locale ? { locale } : {}) })[0];
    if (typeof site?.data.homePage !== "string") return null;
    try {
      const page = this.broker.get(viewer, site.data.homePage);
      return page.publishedVersionId ? page : null;
    } catch {
      return null;
    }
  }

  /** Where posts are listed when the home page is one of the owner's own pages, such as `/blog`. */
  private postsPath(viewer: Principal, locale?: string): string | null {
    const under = this.broker.types.posts?.route?.replace(/\/:slug$/, "");
    return under && !under.includes(":") && this.homePage(viewer, locale) ? under : null;
  }

  /** Where everything of a kind is listed, such as `/books`. Posts have a place of their own. */
  private listPath(type: string): string | null {
    const route = this.broker.types[type]?.route ?? "";
    // Categories and tags have no list of their own: each one's page is a list itself.
    const sorts = this.postsBy(type) && !this.broker.kinds.isMade(type);
    if (type === "posts" || sorts || !route.endsWith("/:slug")) return null;
    return route.slice(0, -"/:slug".length) || null;
  }

  /**
   * The list at this address, as a page. A theme without a `list` layout shows it like any page, so
   * its text has the links.
   */
  private listAt(viewer: Principal, path: string, locale?: string) {
    const type = Object.keys(this.broker.types).find((t) => this.listPath(t) === path);
    if (!type) return null;
    const dated = "publishedAt" in (this.broker.types[type]?.fields ?? {});
    const items = this.broker.find(viewer, type, {
      limit: 500,
      ...(locale ? { locale } : {}),
      ...(dated ? { sort: { publishedAt: -1 } } : {}),
    });
    if (!items.length) return null;
    const title = this.broker.kinds.called(type).many;
    const line = (doc: Doc) => ({
      type: "listItem",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: String(doc.data.title ?? doc.data.name ?? "Untitled"),
              marks: [{ type: "link", attrs: { href: this.urlOf(doc) } }],
            },
          ],
        },
      ],
    });
    const body = { type: "doc", content: [{ type: "bulletList", content: items.map(line) }] };
    const data = { title, body, listOf: type };
    // It changes when one of them does.
    const editedAt =
      items
        .map((d) => d.editedAt)
        .sort()
        .at(-1) ?? "";
    const sort = dated ? { sort: { publishedAt: -1 } } : {};
    return {
      type,
      title,
      list: { type, ...sort },
      doc: { id: `list:${type}`, type: "pages", slug: null, url: path, editedAt, data },
    };
  }

  /** Every published page with an address, for the sitemap. */
  sitemapEntries(): { url: string; updatedAt: string }[] {
    const site = this.broker.find(renderPrincipal, "site", { limit: 1 })[0];
    if (site?.data.hideFromSearch === true) return [];
    const entries = [{ url: "/", updatedAt: new Date().toISOString() }];
    const front = this.homePage(renderPrincipal);
    const posts = this.postsPath(renderPrincipal);
    if (posts && this.broker.resolvePath(renderPrincipal, posts).kind === "none")
      entries.push({ url: posts, updatedAt: new Date().toISOString() });
    for (const [type, def] of Object.entries(this.broker.types)) {
      if (!def.route) continue;
      const list = this.listPath(type);
      if (
        list &&
        this.broker.resolvePath(renderPrincipal, list).kind === "none" &&
        this.listAt(renderPrincipal, list)
      )
        entries.push({ url: list, updatedAt: new Date().toISOString() });
      // shortcut: 500 per type is plenty for most sites. One with more needs a sitemap index.
      for (const doc of this.broker.find(renderPrincipal, type, { limit: 500 })) {
        const url = this.urlOf(doc);
        if (doc.id === front?.id || doc.data.hideFromSearch === true) continue;
        if (url) entries.push({ url, updatedAt: doc.updatedAt });
      }
    }
    return entries;
  }

  /** What the site has, for AI tools, or null when the owner doesn't want it found by searching. */
  guideForAgents():
    | { title: string; links: { title: string; url: string; about: string }[] }[]
    | null {
    const site = this.broker.find(renderPrincipal, "site", { limit: 1 })[0];
    if (site?.data.hideFromSearch === true) return null;
    const front = this.homePage(renderPrincipal);
    // Pages say what the site is about, so they come first.
    const types = Object.entries(this.broker.types).sort(
      ([a], [b]) => Number(b === "pages") - Number(a === "pages"),
    );
    return types.flatMap(([type, def]) => {
      if (!def.route) return [];
      const newest = "publishedAt" in def.fields;
      const docs = this.broker.find(renderPrincipal, type, {
        limit: 100,
        ...(newest ? { sort: { publishedAt: -1 } } : {}),
      });
      const links = docs.flatMap((doc) => {
        const url = doc.id === front?.id ? "/" : this.urlOf(doc);
        const d = doc.data;
        if (!url || d.hideFromSearch === true) return [];
        const about = plainText(d.searchDescription || d.excerpt || d.description || d.body, 160);
        return [{ title: String(d.title ?? d.name ?? url), url, about }];
      });
      return [{ title: this.broker.kinds.called(type).many, links }];
    });
  }

  /** Which field of a post points to this type, such as `categories`. */
  /** The first thing an item is filed under that has a page, such as its first category, for a trail. */
  private filedUnder(doc: Doc, tags: Set<string>): { title: string; url: string }[] {
    for (const [name, field] of Object.entries(this.broker.types[doc.type]?.fields ?? {})) {
      if (field.kind !== "reference" || !field.to || !this.postsBy(field.to)) continue;
      const value = doc.data[name];
      const id = Array.isArray(value) ? value[0] : value;
      if (typeof id !== "string") continue;
      tags.add(`doc:${id}`);
      try {
        const up = this.broker.get(renderPrincipal, id);
        const url = this.urlOf(up);
        if (url) return [{ title: String(up.data.title ?? up.data.name ?? ""), url }];
      } catch {
        // Not published: no step for it.
      }
    }
    return [];
  }

  private postsBy(type: string): string | undefined {
    const fields = Object.entries(this.broker.types.posts?.fields ?? {});
    return fields.find(([, f]) => f.kind === "reference" && f.to === type)?.[0];
  }

  /** The feed of a page that lists posts, such as a category's. Also at an address it had before. */
  feedAt(
    path: string,
  ): { title: string; description: string; url: string; items: FeedItem[] } | null {
    let at: string;
    try {
      at = decodeURI(path);
    } catch {
      return null;
    }
    let match = this.broker.resolvePath(renderPrincipal, at);
    if (match.kind === "none") match = this.broker.resolvePath(renderPrincipal, `${at}/`);
    if (match.kind === "redirect") match = this.broker.resolvePath(renderPrincipal, match.to);
    if (match.kind !== "document") return null;
    const { doc } = match;
    const field = this.postsBy(doc.type);
    const url = this.urlOf(doc);
    if (!field || !url) return null;
    return {
      title: `${String(doc.data.name ?? doc.data.title ?? "")} · ${this.siteInfo().title}`,
      description: plainText(doc.data.description ?? "", 300),
      url,
      items: this.feedItems(20, { [field]: doc.id }),
    };
  }

  /** The newest posts, for the RSS feed. */
  feedItems(limit = 20, query?: Record<string, string>): FeedItem[] {
    if (!this.broker.types.posts) return [];
    return this.broker
      .find(renderPrincipal, "posts", {
        sort: { publishedAt: -1 },
        limit,
        ...(query ? { query } : {}),
      })
      .flatMap((doc) => {
        const url = this.urlOf(doc);
        return url
          ? [
              {
                title: String(doc.data.title ?? ""),
                url,
                description: plainText(doc.data.excerpt || doc.data.body || "", 300),
                publishedAt: String(doc.data.publishedAt ?? doc.createdAt),
              },
            ]
          : [];
      });
  }

  /** What an email about a new page says. Null when it's not on the site. */
  newsAbout(id: string): NewsItem | null {
    let doc: Doc;
    try {
      doc = this.broker.get(renderPrincipal, id);
    } catch {
      return null;
    }
    const url = this.urlOf(doc);
    const d = doc.data;
    return url
      ? {
          id,
          title: String(d.title ?? d.name ?? ""),
          url,
          description: plainText(d.excerpt || d.description || d.body || "", 300),
          image: this.picture(d.cover),
        }
      : null;
  }

  /** The newest pages of these types, by id. */
  newest(types: readonly string[], limit: number): string[] {
    return types
      .flatMap((type) =>
        this.broker.find(renderPrincipal, type, { sort: { publishedAt: -1 }, limit }),
      )
      .map((doc) => ({ id: doc.id, at: String(doc.data.publishedAt ?? doc.createdAt) }))
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, limit)
      .map((doc) => doc.id);
  }

  /** The site's logo, for an email. */
  logo(): { url: string; alt: string } | null {
    return this.picture(this.broker.find(renderPrincipal, "site", { limit: 1 })[0]?.data.logo);
  }

  /** A picture small enough for an email. */
  private picture(id: unknown): { url: string; alt: string } | null {
    if (typeof id !== "string") return null;
    try {
      const m = this.broker.images.get(renderPrincipal, id);
      const width = m.widths.find((w) => w >= 900);
      return { url: width ? `/media/${m.id}/${sizedName(width)}` : m.url, alt: m.alt };
    } catch {
      return null;
    }
  }

  /** The theme's main color with the owner's design, for what it doesn't draw itself. */
  accent(design: string): string {
    const said = (css: string) => /--cf-color-accent:\s*(#[0-9a-f]{6})\b/i.exec(css)?.[1];
    return (said(design) ?? said(this.theme.css) ?? "#2f6f5e").toLowerCase();
  }

  /**
   * An email about new pages, drawn by the theme's `email.tsx`. Null if it has none. It's the same for
   * everyone, like a page, so a theme never learns who is on the list.
   */
  async email(
    ids: readonly string[],
    words: { opening: string; footer: string; stopUrl: string },
  ): Promise<string | null> {
    const module = "theme:email.tsx";
    if (!this.theme.modules[module]) return null;
    const { html } = await this.renderUncached(
      "/",
      this.broker.defaultLocale,
      undefined,
      this.theme,
      undefined,
      false,
      false,
      { module, ids, words },
    );
    return html ?? null;
  }

  /** The site's title and tagline, for feeds. */
  siteInfo(): { title: string; description: string } {
    const site = this.broker.find(renderPrincipal, "site", { limit: 1 })[0];
    return { title: String(site?.data.title ?? ""), description: String(site?.data.tagline ?? "") };
  }

  /** The owner's browser icon, or null. */
  siteIcon(): string | null {
    const site = this.broker.find(renderPrincipal, "site", { limit: 1 })[0];
    return this.picture(site?.data.icon)?.url ?? null;
  }

  private urlOf(doc: Doc): string | null {
    const pattern = this.broker.types[doc.type]?.route;
    if (!pattern) return null;
    let url = pattern;
    for (const param of routeParams(pattern)) {
      url = url.replace(`:${param}`, encodeURIComponent(String(doc.data[param] ?? "")));
    }
    return url;
  }
}
