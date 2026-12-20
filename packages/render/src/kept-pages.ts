import type { Broker } from "@contentflurry/core";
import { mayStore, type RenderResult } from "./result.ts";

interface CacheEntry extends RenderResult {
  key: string;
  /** Roughly how much memory it takes. */
  size: number;
}

/** Pages kept in memory, and how many of them may be for addresses anyone can make up. */
const pageMemory = 64 * 1024 * 1024;
const mostMadeUp = 200;

/** Pages kept in memory until something they read changes. */
export class KeptPages {
  private readonly broker: Broker;
  private readonly clock: () => Date;
  private readonly on: boolean;
  private readonly most: number;
  private readonly onPurge: ((tags: readonly string[]) => void) | undefined;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly byTag = new Map<string, Set<string>>();
  private readonly madeUp = new Set<string>();
  private readonly inflight = new Map<string, Promise<RenderResult>>();
  private size = 0;
  private purges = 0;
  private dataVersion: number | undefined;

  constructor(options: {
    broker: Broker;
    clock: () => Date;
    /** Off, each page is drawn every time. */
    on: boolean;
    /** Most memory for them. */
    most?: number | undefined;
    onPurge?: ((tags: readonly string[]) => void) | undefined;
  }) {
    this.broker = options.broker;
    this.clock = options.clock;
    this.on = options.on;
    this.most = options.most ?? pageMemory;
    this.onPurge = options.onPurge;
    this.broker.onPublicChange((tags) => this.purge(tags));
  }

  /** The page under this key, drawn if it isn't kept. Whoever asks while it's being drawn gets that one. */
  async get(key: string, draw: () => Promise<RenderResult>): Promise<RenderResult> {
    this.checkOutside();
    if (this.on) {
      const hit = this.cache.get(key);
      if (hit) {
        // Put back at the end, so the first one is always the one nobody asked for longest.
        this.cache.delete(key);
        this.cache.set(key, hit);
        return hit;
      }
      const pending = this.inflight.get(key);
      if (pending) return pending;
    }
    const started = this.purges;
    const work = draw().finally(() => {
      if (this.inflight.get(key) === work) this.inflight.delete(key);
    });
    this.inflight.set(key, work);
    const result = await work;
    // Something changed while this was drawn, so it may show what was just made private.
    if (this.on && mayStore(result) && this.purges === started) this.store(key, result);
    return result;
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
    if (!this.on || !mayStore(result) || this.purges !== changes) return 0;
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
    this.size += entry.size;
    if (result.status === 404 || key.includes("?")) this.madeUp.add(key);
    for (const tag of result.tags) {
      const keys = this.byTag.get(tag) ?? new Set<string>();
      keys.add(key);
      this.byTag.set(tag, keys);
    }
    // Those can be made up without end, so they can't push out the pages people really visit.
    if (this.madeUp.size > mostMadeUp) this.drop(this.madeUp.keys().next().value ?? "");
    while (this.size > this.most && this.cache.size > 1)
      this.drop(this.cache.keys().next().value ?? "");
  }

  private drop(key: string): void {
    const entry = this.cache.get(key);
    if (!entry) return;
    this.cache.delete(key);
    this.madeUp.delete(key);
    this.size -= entry.size;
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
    this.size = 0;
  }
}
