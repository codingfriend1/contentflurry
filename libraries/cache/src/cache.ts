/** Says that something can depend on anything, so every change makes it out of date. */
export const anything = "*";

export interface CacheOptions<T> {
  /** Off, everything is made every time. */
  on?: boolean;
  /** Most memory to use, in bytes. The one nobody asked for longest goes first. */
  maxMemory?: number | undefined;
  /** Roughly how much memory one takes, in bytes. */
  size?: (name: string, value: T) => number;
  /** Whether this one may be given again. One that failed may not. */
  keep?: (value: T) => boolean;
  /** For names anyone can make up without end: how many of those are kept. */
  limit?: { most: number; when: (name: string, value: T) => boolean };
  /** A number that's another one when a different program changed something. */
  outside?: () => number;
  clock?: () => number;
}

/** One that was made, and what's known about it. */
export interface Made<T> {
  value: T;
  /** What it was made from. */
  uses: readonly string[];
  /** Whether it's still kept, and so up to date. */
  current(): boolean;
  /** How long it may still be used, in whole seconds, when it was given a time. */
  secondsLeft(): number;
}

type Uses = (...things: string[]) => void;
interface Entry<T> extends Made<T> {
  until: number;
  size: number;
}

/** Keeps what was slow to make, until something it was made from changes. */
export class Cache<T> {
  private readonly options: CacheOptions<T>;
  private readonly entries = new Map<string, Entry<T>>();
  private readonly users = new Map<string, Set<string>>();
  private readonly limited = new Set<string>();
  private readonly making = new Map<string, Promise<Entry<T>>>();
  private readonly listeners = new Set<(things: readonly string[]) => void>();
  private memory = 0;
  private changes = 0;
  private seenOutside: number | undefined;

  constructor(options: CacheOptions<T> = {}) {
    this.options = options;
  }

  /** The one kept under this name. If there's none it's made, and says what it uses. */
  async get(name: string, make: (uses: Uses) => T | Promise<T>, how?: { seconds?: number }) {
    return (await this.made(name, make, how)).value;
  }

  /** The same, with what it uses and whether it's up to date, for whoever keeps a copy of it. */
  async made(
    name: string,
    make: (uses: Uses) => T | Promise<T>,
    { seconds = Number.POSITIVE_INFINITY }: { seconds?: number } = {},
  ): Promise<Made<T>> {
    this.lookOutside();
    if (this.options.on !== false) {
      const kept = this.entries.get(name);
      if (kept && kept.until > this.now()) {
        // Put back at the end, so the first one is always the one nobody asked for longest.
        this.entries.delete(name);
        this.entries.set(name, kept);
        return kept;
      }
      const making = this.making.get(name);
      if (making) return making;
    }
    const work = this.make(name, make, seconds).finally(() => {
      if (this.making.get(name) === work) this.making.delete(name);
    });
    this.making.set(name, work);
    return work;
  }

  private async make(name: string, make: (uses: Uses) => T | Promise<T>, seconds: number) {
    const { on = true, keep = () => true, size = () => 1024 } = this.options;
    const { changes } = this;
    const until = this.now() + seconds * 1000;
    const used = new Set<string>();
    const value = await make((...things) => {
      for (const thing of things) used.add(thing);
    });
    const entry: Entry<T> = {
      value,
      uses: [...used],
      until,
      size: size(name, value),
      current: () => this.entries.get(name) === entry && entry.until > this.now(),
      secondsLeft: () => Math.floor((entry.until - this.now()) / 1000),
    };
    // Something changed while this was made, so it may show what was just made private.
    if (on && keep(value) && this.changes === changes) this.store(name, entry);
    return entry;
  }

  /** These changed, so everything made from them goes. */
  changed(...things: string[]): void {
    for (const listener of this.listeners) listener(things);
    // Nobody who asks from now on may be given one that was started before the change.
    this.changes++;
    this.making.clear();
    if (things.includes(anything)) for (const name of [...this.entries.keys()]) this.drop(name);
    else
      for (const thing of [...things, anything])
        for (const name of [...(this.users.get(thing) ?? [])]) this.drop(name);
  }

  /** Everything goes. */
  clear(): void {
    this.changed(anything);
  }

  /** Be told what changed, such as to tell another cache. */
  onChange(listener: (things: readonly string[]) => void): void {
    this.listeners.add(listener);
  }

  /** Another program can't say what it changed, so everything goes. Every `get` looks too. */
  lookOutside(): void {
    const now = this.options.outside?.();
    if (this.seenOutside !== undefined && this.seenOutside !== now) this.clear();
    this.seenOutside = now;
  }

  private now(): number {
    return this.options.clock?.() ?? Date.now();
  }

  private store(name: string, entry: Entry<T>): void {
    const { maxMemory = 64 * 1024 * 1024, limit } = this.options;
    this.drop(name);
    this.entries.set(name, entry);
    this.memory += entry.size;
    for (const thing of entry.uses) {
      const names = this.users.get(thing) ?? new Set<string>();
      this.users.set(thing, names.add(name));
    }
    // Those can't push out the ones people really ask for.
    if (limit?.when(name, entry.value)) this.limited.add(name);
    if (limit && this.limited.size > limit.most) this.drop(first(this.limited));
    while (this.memory > maxMemory && this.entries.size > 1) this.drop(first(this.entries));
  }

  private drop(name: string): void {
    const entry = this.entries.get(name);
    if (!entry) return;
    this.entries.delete(name);
    this.limited.delete(name);
    this.memory -= entry.size;
    for (const thing of entry.uses) {
      const names = this.users.get(thing);
      names?.delete(name);
      if (!names?.size) this.users.delete(thing);
    }
  }
}

const first = (names: Set<string> | Map<string, unknown>): string =>
  names.keys().next().value ?? "";

export const cache = <T>(options?: CacheOptions<T>): Cache<T> => new Cache<T>(options);
