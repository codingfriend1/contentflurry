import {
  type Broker,
  type Doc,
  errorFields,
  type Logger,
  resolveThemeOptions,
  themeSettingsFor,
} from "@contentflurry/core";
import { isTimeZone, zoneChanges } from "@contentflurry/time-zones";
import { pageAddress } from "./address.ts";
import { FreshParts, freshSeconds, mostFresh } from "./fresh.ts";
import { focusImages } from "./image-focus.ts";
import { placeParts } from "./interactive.ts";
import type { LiveTheme } from "./live-theme.ts";
import { type NoteFinder, textsOf, withNotes } from "./notes.ts";
import { pageMeta } from "./page-meta.ts";
import { asItem, type PageItem, PageReads } from "./page-reads.ts";
import type { Places } from "./places.ts";
import type { RenderResult } from "./result.ts";
import { type HostCall, runInSandbox, SandboxError, type SandboxLimits } from "./sandbox.ts";
import { headTags, injectHead, ownerHead } from "./seo.ts";
import type { SitePages } from "./site-pages.ts";
import type { LoadedTheme } from "./theme.ts";
import { pageEntry, partEntry } from "./theme-code.ts";
import { type DrawnFor, viewerOf } from "./viewers.ts";

/** Results on a search page, and how many more each "Show more" adds, up to the most. */
const searchStep = 20;
const searchMost = 100;

/** How many pages are drawn at the same time. */
const drawingAtOnce = 2;

const themeStyles = 'href="/_theme/styles.css"';

/** What to draw, and for whom. */
export interface ToDraw {
  /** A path, and what follows the `?` if there is any (see `pageAddress`). */
  address: string;
  locale?: string;
  /** The live one, unless you say so. */
  theme?: LoadedTheme;
  member?: DrawnFor;
  /** A draft that stands in for its published version. */
  preview?: Doc;
  /** Whether that draft is also the page at this address. */
  direct?: boolean;
  /** The search page, for these words. */
  searching?: { query: string; show: number };
  email?: { module: string; ids: readonly string[]; words: object };
}

/** What's at the address: a layout of the theme, and what goes in it. */
interface Shown {
  layout: string;
  status: number;
  doc: PageItem | null;
  source: Doc | null;
  /** What a list of a kind of content is called, such as “Books”. */
  listed: string;
  /** What its `items` are, for a page that lists other content. */
  list: { type: string; query?: object; sort?: object } | null;
  search: {
    query: string;
    results: (ReturnType<typeof asItem> & { snippet: string })[];
    close: boolean;
    more: string | null;
  } | null;
  /** Only members can open it, and this visitor isn't one. */
  closed: boolean;
}

/** Draws pages with the theme, in the sandbox. */
export class Drawing {
  private readonly broker: Broker;
  private readonly pages: SitePages;
  private readonly live: LiveTheme;
  private readonly places: Places;
  private readonly notes: NoteFinder | undefined;
  private readonly limits: Partial<SandboxLimits>;
  private readonly log: Logger | undefined;
  private readonly clock: () => Date;
  private readonly staticSite: boolean;
  /** Pages being drawn now, and those waiting for their turn. */
  private drawing = 0;
  private readonly turns: (() => void)[] = [];

  constructor(options: {
    broker: Broker;
    pages: SitePages;
    live: LiveTheme;
    places: Places;
    notes: NoteFinder | undefined;
    limits: Partial<SandboxLimits>;
    log: Logger | undefined;
    clock: () => Date;
    staticSite: boolean;
  }) {
    this.broker = options.broker;
    this.pages = options.pages;
    this.live = options.live;
    this.places = options.places;
    this.notes = options.notes;
    this.limits = options.limits;
    this.log = options.log;
    this.clock = options.clock;
    this.staticSite = options.staticSite;
  }

  /**
   * A page as the theme draws it, its stylesheet named with its fingerprint. That's done before the
   * page is kept, and switching themes forgets every kept page.
   */
  async page(what: ToDraw): Promise<RenderResult> {
    const result = await this.whole(what);
    if (!result.html?.includes(themeStyles)) return result;
    if (what.theme && what.theme !== this.live.get()) return result;
    return {
      ...result,
      html: result.html.replaceAll(
        themeStyles,
        () => `href="/_theme/styles.css?v=${this.live.cssVersion}"`,
      ),
    };
  }

  /** An email about some pages, drawn by a file of the theme. Null if it has none. */
  async email(module: string, ids: readonly string[], words: object): Promise<string | null> {
    if (!this.live.get().modules[module]) return null;
    const { html } = await this.page({ address: "/", email: { module, ids, words } });
    return html ?? null;
  }

  private async whole(what: ToDraw): Promise<RenderResult> {
    const { address, preview, member = false, email } = what;
    const { locale = this.broker.defaultLocale, theme = this.live.get() } = what;
    const { path, view, more } = pageAddress(address);
    const viewer = viewerOf(member);
    // `routes` changes when addresses move for a whole type, or with a redirect. `paths`, when one comes or goes.
    const tags = new Set<string>(["routes", "paths", "type:branding", "members"]);
    const { broker, pages, staticSite } = this;
    const reads = new PageReads({ broker, pages, viewer, locale, preview, staticSite, tags });
    const host: HostCall = (name, args) => reads.answer(name, args);
    const shown = this.at(what, path, locale, reads);
    if ("location" in shown) return { ...shown, tags: [...tags] };
    const { layout, status, source, listed, search, closed } = shown;
    let { doc, list } = shown;
    // What posts link to, such as a genre, lists them, as a category does.
    const sorts =
      doc && source && this.broker.kinds.isMade(layout) ? this.pages.postsBy(layout) : undefined;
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
    const published = this.broker.find(viewer, "branding", { limit: 1, locale })[0];
    const site = preview?.type === "branding" ? preview : published && draft(published);
    tags.add("type:design");
    const design =
      preview?.type === "design" ? preview : this.broker.find(viewer, "design", { limit: 1 })[0];
    const options = resolveThemeOptions(theme.options, themeSettingsFor(design?.data, theme.id));
    /** Whether they're signed in, and never who they are. Null on a site without members. */
    const visitor =
      this.staticSite || !this.broker.members.settings() ? null : member ? "member" : "guest";
    const input = {
      path: layout === "notFound" ? null : path,
      view,
      more,
      locale,
      branding: site ? reads.item(site).data : {},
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
          return asItem(reads.item(this.broker.get(viewer, id)));
        } catch {
          return []; // It went offline since.
        }
      });
      const html = await this.part(theme, email.module, host, {
        ...input,
        ...time(),
        props: email.words,
        posts,
      });
      return { status: 200, html, tags: [...tags] };
    }
    const out = await this.inTurn({
      entry: pageEntry,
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
        const focus = this.broker.images.get(viewer, id)?.focus;
        return !focus || (focus.x === 50 && focus.y === 50) ? null : focus;
      });
    const fresh = new FreshParts(focused);
    const drawFresh = async (module: string, props: unknown, instead: string): Promise<string> => {
      try {
        const timeoutMs = Math.min(this.limits.timeoutMs ?? 500, 500);
        const given = { ...input, ...time(), props };
        const html = await this.part(theme, module, host, given, { timeoutMs });
        return placeParts(html, theme.interactive.parts);
      } catch (err) {
        // Someone checking a theme that isn't live yet has to hear about it.
        if (theme !== this.live.get()) throw err;
        // The page is fine without it, so what the theme put there for this shows.
        this.log?.error("Part of a page failed", { part: module, path, ...errorFields(err) });
        return instead;
      }
    };
    let html = await this.places.fill(
      this.takeFresh(placeParts(parsed.html, theme.interactive.parts), theme, fresh, drawFresh),
      {
        tags,
        path: found && status === 200 ? path : null,
        page: found && source ? { id: source.id, type: source.type } : null,
        fresh,
        visitor,
      },
    );
    html = focused(html);
    if (found && status === 200) {
      const meta = pageMeta(
        { broker: this.broker, pages: this.pages },
        source,
        path,
        site,
        tags,
        listed,
      );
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

  /** What's at an address for this viewer, or where it moved. */
  private at(
    { searching, preview, direct = true }: ToDraw,
    path: string,
    locale: string,
    reads: PageReads,
  ): Shown | { status: number; location: string } {
    const { viewer, tags } = reads;
    let closed = false;
    let layout = "notFound";
    let status = 404;
    let doc: PageItem | null = null;
    let source: Doc | null = null;
    let listed = "";
    let list: Shown["list"] = null;
    let search: Shown["search"] = null;
    if (searching !== undefined) {
      // Results depend on the words, not just the path, so search pages are never cached.
      const query = searching.query.trim().slice(0, 200);
      const show = Math.min(
        Math.max(Math.trunc(searching.show) || searchStep, searchStep),
        searchMost,
      );
      const found = query
        ? this.broker.search.find(viewer, query, { locale, limit: show + 1 })
        : [];
      search = {
        query,
        results: found
          .slice(0, show)
          .map((r) => ({ ...asItem(reads.item(r.doc)), snippet: r.snippet })),
        close: found.some((r) => r.close),
        more:
          found.length > show && show < searchMost
            ? `/search?q=${encodeURIComponent(query)}&show=${show + searchStep}#result-${show + 1}`
            : null,
      };
      layout = "search";
      status = 200;
    } else if (preview && direct && this.pages.urlOf(preview)) {
      source = preview;
      doc = reads.item(preview);
      layout = preview.type;
      status = 200;
    } else if (preview && direct && path === "/") {
      // Menus, site settings and other documents without a page of their own: show the home
      // page, with the draft swapped in wherever the theme reads it.
      layout = "home";
      status = 200;
    } else if (path === "/") {
      status = 200;
      const front = this.pages.home(viewer, locale);
      if (front) {
        source = front;
        doc = { ...reads.item(front), url: "/" };
        layout = front.type;
      } else layout = "home";
    } else {
      const match = this.broker.paths.resolve(viewer, path, locale);
      // One address for the page that's shown first. Not for good: the owner can choose another.
      if (
        match.kind === "document" &&
        match.doc.id === this.pages.home(viewer, locale)?.id &&
        !preview
      )
        return { status: 302, location: "/" };
      if (match.kind === "redirect") return { status: match.status, location: match.to };
      if (match.kind === "private") {
        closed = true;
      } else if (match.kind === "document") {
        // Its own changes say when its address changes, and no other item can take it (D-194).
        tags.delete("paths");
        const found = preview && match.doc.id === preview.id ? preview : match.doc;
        source = found;
        doc = reads.item(found);
        layout = found.type;
        status = 200;
      } else if (path.length > 1 && path.endsWith("/")) {
        // Old sites often used a trailing slash; send it to the address without one.
        const bare = path.replace(/\/+$/, "");
        if (
          this.broker.paths.resolve(viewer, bare, locale).kind !== "none" ||
          bare === this.pages.postsPath(viewer, locale) ||
          this.pages.listAt(viewer, bare, locale)
        ) {
          return { status: 301, location: bare };
        }
      } else {
        // And the other way: WordPress addresses were saved with the slash, but people type them without.
        const slashed = this.broker.paths.resolve(viewer, `${path}/`, locale);
        if (slashed.kind === "redirect") return { status: slashed.status, location: slashed.to };
        if (path === this.pages.postsPath(viewer, locale)) {
          layout = "home";
          status = 200;
        } else {
          const all = this.pages.listAt(viewer, path, locale);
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
    return { layout, status, doc, source, listed, list, search, closed };
  }

  /** One part of the theme by itself, such as a fresh part or an email. */
  private part(
    theme: LoadedTheme,
    module: string,
    host: HostCall,
    input: object,
    limits: Partial<SandboxLimits> = {},
  ): Promise<string> {
    return this.inTurn({
      entry: partEntry(module),
      modules: theme.modules,
      host,
      limits: { ...this.limits, ...limits },
      input,
    });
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
}
