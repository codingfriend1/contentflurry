import {
  answerScript,
  type Broker,
  countScript,
  type Doc,
  errorFields,
  isContentFlurryError,
  type Logger,
  moreScript,
  newReference,
  pageScript,
  playScript,
} from "@contentflurry/core";
import { pageAddress } from "./address.ts";
import { Drawing, type ToDraw } from "./drawing.ts";
import { Emails } from "./emails.ts";
import { Feeds } from "./feeds.ts";
import { interactiveFrame } from "./interactive.ts";
import { KeptPages } from "./kept-pages.ts";
import { LiveTheme } from "./live-theme.ts";
import type { NoteFinder } from "./notes.ts";
import { type PieceFiller, Places, type SlotFiller } from "./places.ts";
import type { RenderResult } from "./result.ts";
import { SandboxError, type SandboxLimits } from "./sandbox.ts";
import { SiteAbout } from "./site-about.ts";
import { SitePages } from "./site-pages.ts";
import type { LoadedTheme } from "./theme.ts";
import { type DrawnFor, keyOf, previewPrincipal } from "./viewers.ts";

/** How a piece that answers starts (see the plugin host). */
const answeringPiece = ' data-answers="/_p/';

/** How the SDK's `ShowMore` marks its link. */
const moreLink = ' data-more="';

/** How a video waiting to be played marks its link, the SDK's `Video` or a theme's own. */
const playLink = " data-play=";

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

/** Turns an address into a page. What else it knows about the site's pages is grouped by subject. */
export class Renderer {
  /** The live theme: its styles, files and settings. */
  readonly theme: LiveTheme;
  /** What's at each address. */
  readonly pages: SitePages;
  /** What the site says about itself. */
  readonly site: SiteAbout;
  readonly feeds: Feeds;
  readonly emails: Emails;
  /** Pages in memory, and when they go. */
  readonly kept: KeptPages;
  private readonly drawing: Drawing;
  private readonly broker: Broker;
  private readonly log: Logger | undefined;
  private readonly clock: () => Date;
  private readonly staticSite: boolean;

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
    const { broker, log, clock = () => new Date(), staticSite = false } = options;
    this.broker = broker;
    this.log = log;
    this.clock = clock;
    this.staticSite = staticSite;
    this.theme = new LiveTheme(options.theme);
    this.pages = new SitePages(broker);
    this.site = new SiteAbout(broker);
    this.feeds = new Feeds(broker, this.pages, this.site);
    this.kept = new KeptPages({
      broker,
      clock,
      on: options.cache ?? true,
      most: options.cacheBytes,
      onPurge: options.onPurge,
    });
    this.drawing = new Drawing({
      broker,
      pages: this.pages,
      live: this.theme,
      places: new Places({ slots: options.slots, pieces: options.pieces, staticSite }),
      notes: options.notes,
      limits: options.limits ?? {},
      log,
      clock,
      staticSite,
    });
    this.emails = new Emails(broker, this.pages, this.site, this.drawing);
  }

  /** Switch to another version of the theme. Every kept page was made by the old one, so all go. */
  useTheme(theme: LoadedTheme): void {
    this.theme.use(theme);
    this.kept.purge(["*"]);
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
    const { key, path } = pageAddress(address);
    try {
      const result = await this.kept.get(`${locale}|${keyOf(member)}|${key}`, () =>
        this.drawing.page({ address, locale, member }),
      );
      return this.counted(await this.complete(result));
    } catch (err) {
      // The log leaves out what followed the `?`, which can say something about a visitor.
      // No stale fallback: a purged page may have been unpublished, and serving it would leak it.
      return this.failed("Theme render failed", err, { path });
    }
  }

  /** The search page for some words. Never kept: every search is different. */
  async renderSearch(
    query: string,
    show = 0,
    locale = this.broker.defaultLocale,
    member: DrawnFor = false,
  ): Promise<RenderResult> {
    try {
      return await this.draw({ address: "/search", locale, member, searching: { query, show } });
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
      const at = path ?? this.pages.urlOf(doc) ?? "/";
      // A draft that was never published has no address to find it by: show it directly there.
      const direct =
        pageAddress(at).path === this.pages.urlOf(doc) || (!path && !this.pages.urlOf(doc));
      return await this.draw({ address: at, locale: doc.locale, preview: doc, direct });
    } catch (err) {
      return this.failed("Preview render failed", err, { documentId });
    }
  }

  /**
   * A live page that only the team can open, for someone who works here. The rest of the page is what a
   * visitor gets, so nothing else that's private can show on it. `search` is the address from its
   * `?`. Never kept.
   */
  async renderForTeam(doc: Doc, search = ""): Promise<RenderResult> {
    try {
      const address = `${this.pages.urlOf(doc) ?? "/"}${search}`;
      return await this.draw({ address, locale: doc.locale, preview: doc });
    } catch (err) {
      return this.failed("Theme render failed", err, { documentId: doc.id });
    }
  }

  /** A page with a theme that isn't live yet, so the owner can look before switching. Never kept. */
  async renderWithTheme(theme: LoadedTheme, address: string): Promise<RenderResult> {
    this.theme.keepParts(theme);
    return this.tried({ address, theme });
  }

  /** A page with design settings that aren't saved, for the admin's live preview. Never kept. */
  async renderWithDesign(address: string, data: Record<string, unknown>): Promise<RenderResult> {
    const locale = this.broker.defaultLocale;
    const preview = { id: "preview:design", type: "design", locale, data } as unknown as Doc;
    return this.tried({ address, preview });
  }

  /** For someone checking a theme, who hears what went wrong. */
  private async tried(what: ToDraw): Promise<RenderResult> {
    try {
      return await this.draw(what);
    } catch (err) {
      return { status: 500, html: errorPage, tags: [], error: themeProblem(err), failure: err };
    }
  }

  /** A page that isn't kept, with everything in it. */
  private async draw(what: ToDraw): Promise<RenderResult> {
    return this.complete(await this.drawing.page(what));
  }

  /** The page as a visitor gets it: its fresh parts filled in, and our script if it needs one. */
  private async complete(result: RenderResult): Promise<RenderResult> {
    if (result.html === undefined) return result;
    let html = result.fresh
      ? await result.fresh.fill(result.html, this.clock().getTime(), this.kept.changes)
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
    if (html.includes("/_theme/fonts/")) html = this.theme.fontsVersioned(html);
    return html === result.html ? result : { ...result, html };
  }

  /** With the script that counts readers, for a page visitors open, while the owner wants that (D-176). */
  private counted(result: RenderResult): RenderResult {
    if (result.status !== 200 || !result.html || this.staticSite || !this.broker.views.since())
      return result;
    const html = result.html.replace(/<\/head>/i, () => `<script>${countScript}</script></head>`);
    return { ...result, html };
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
}
