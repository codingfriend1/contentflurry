import { Cache } from "@contentflurry/cache";
import type { Broker } from "@contentflurry/core";
import { mayStore, type RenderResult } from "./result.ts";

/** Pages kept in memory, and how many of them may be for addresses anyone can make up. */
const pageMemory = 64 * 1024 * 1024;
const mostMadeUp = 200;

/**
 * Pages kept in memory until something they read changes. What a page read is in its `tags`,
 * gathered while it was drawn; the broker says what each change touched.
 */
export class KeptPages {
  private readonly clock: () => Date;
  private readonly on: boolean;
  private readonly pages: Cache<RenderResult>;
  private purges = 0;

  constructor(options: {
    broker: Broker;
    clock: () => Date;
    /** Off, each page is drawn every time. */
    on: boolean;
    /** Most memory for them. */
    most?: number | undefined;
    onPurge?: ((tags: readonly string[]) => void) | undefined;
  }) {
    const { broker } = options;
    this.clock = options.clock;
    this.on = options.on;
    this.pages = new Cache<RenderResult>({
      on: options.on,
      maxMemory: options.most ?? pageMemory,
      size: (key, page) => 2 * (key.length + (page.html?.length ?? 0)),
      // A page that failed, or lacks a part because a plugin failed, is drawn again next time.
      keep: mayStore,
      // Those can be made up without end, so they can't push out the pages people really visit.
      limit: { most: mostMadeUp, when: (key, page) => page.status === 404 || key.includes("?") },
      // Changes made here purge their own pages; another process can't tell this one which.
      outside: () => broker.dataVersion(),
      clock: () => this.clock().getTime(),
    });
    if (options.onPurge) this.pages.onChange(options.onPurge);
    this.pages.onChange(() => this.purges++);
    broker.onPublicChange((tags) => this.purge(tags));
  }

  /** The page under this key, drawn if it isn't kept. Whoever asks while it's being drawn gets that one. */
  get(key: string, draw: () => Promise<RenderResult>): Promise<RenderResult> {
    return this.pages.get(key, async (uses) => {
      const page = await draw();
      uses(...page.tags);
      return page;
    });
  }

  /** Another process may have changed something, so everything goes if the database says so. */
  checkOutside(): void {
    this.pages.lookOutside();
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
    if (!this.on || !mayStore(result) || this.purges !== changes) return 0;
    const left = result.fresh?.left(this.clock().getTime()) ?? most;
    return Math.max(0, Math.min(most, left));
  }

  /** These changed, so every page that read them goes. "*" means everything, as after a restore. */
  purge(tags: readonly string[]): void {
    this.pages.changed(...tags);
  }
}
