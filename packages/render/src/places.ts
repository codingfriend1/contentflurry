import type { FreshPart, FreshParts } from "./fresh.ts";

/** Draws what a plugin shows where someone put it in the text. `widget` says which it was, if any. */
export type PieceFiller = (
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

/** The page whose places are filled. */
interface Filling {
  /** What filling them reads goes here. */
  tags: Set<string>;
  path: string | null;
  page: { id: string; type: string } | null;
  fresh: FreshParts;
  visitor: "guest" | "member" | null;
}

/** Puts what plugins show where the theme, or someone writing a page, left a place for it. */
export class Places {
  private readonly slots: SlotFiller | undefined;
  private readonly pieces: PieceFiller | undefined;
  private readonly staticSite: boolean;

  constructor(options: {
    slots: SlotFiller | undefined;
    pieces: PieceFiller | undefined;
    /** In a static copy nothing can answer, so they stay empty. */
    staticSite: boolean;
  }) {
    this.slots = options.slots;
    this.pieces = options.pieces;
    this.staticSite = options.staticSite;
  }

  /**
   * Swap each `<cf-slot name="…">` for what plugins show there. What the theme put inside stays, and
   * comes first, unless a plugin is made to take its place.
   */
  async fill(drawn: string, filling: Filling): Promise<string> {
    const { tags, path, page, fresh, visitor } = filling;
    const { html, inText } = await this.fillPieces(drawn, filling);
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
    { tags, path, page, fresh, visitor }: Filling,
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
}
