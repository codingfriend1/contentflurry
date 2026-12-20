/**
 * A part of a page that's drawn again and again while the page around it stays kept (D-128), such as
 * "Open now". Everyone gets the same one, so it can be kept too, for a few seconds or minutes.
 */
export interface FreshPart {
  /** How long one drawing may be shown. */
  seconds: number;
  draw(): Promise<string>;
}

/** Where a part goes in a kept page. Never reaches a visitor. */
const marker = /<cf-fresh-part n="(\d+)"><\/cf-fresh-part>/g;

/** The most on one page, so it can't be made slow by asking for very many. */
export const mostFresh = 20;
export const freshSeconds = { least: 1, usual: 60, most: 86_400 } as const;

/** One page's fresh parts. `change` counts the site's changes, since any of them can matter to a part. */
export class FreshParts {
  private readonly finish: (html: string) => string;
  private readonly all: {
    part: FreshPart;
    kept?: { html: Promise<string>; until: number; change: number };
  }[] = [];

  /** `finish` is what every part goes through after it's drawn. */
  constructor(finish: (html: string) => string = (html) => html) {
    this.finish = finish;
  }

  get size(): number {
    return this.all.length;
  }

  /** Takes a part, and gives what to put in the page in its place. */
  add(part: FreshPart): string {
    this.all.push({ part });
    return `<cf-fresh-part n="${this.all.length - 1}"></cf-fresh-part>`;
  }

  /** How many more seconds everything drawn last time may be shown. */
  left(now: number): number {
    return Math.floor(Math.min(...this.all.map((x) => (x.kept?.until ?? 0) - now)) / 1000);
  }

  async fill(html: string, now: number, change: number): Promise<string> {
    const drawn = await Promise.all(
      this.all.map((x) => {
        if (!x.kept || x.kept.until <= now || x.kept.change !== change)
          // Kept as it starts, so people who ask at the same moment share one.
          x.kept = {
            html: x.part.draw().then(this.finish),
            until: now + x.part.seconds * 1000,
            change,
          };
        return x.kept.html;
      }),
    );
    return html.replace(marker, (_, n: string) => drawn[Number(n)] ?? "");
  }
}

/** Where a fresh part goes in what plugins draw for a place, by its number in `fresh` (see `SlotFiller`). */
export const freshAt = (n: number): string => `<cf-fresh-here n="${n}"></cf-fresh-here>`;
