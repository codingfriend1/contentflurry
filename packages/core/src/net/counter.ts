/** The most names kept. A flood of made-up ones pushes out the oldest instead of filling memory. */
const mostNames = 10_000;

/** Counts what each name did lately, to limit it. Kept in memory: a restart only resets the count. */
export class Counter {
  readonly #times = new Map<string, number[]>();
  readonly #max: number;
  readonly #within: number;

  constructor(max: number, withinMs = 60_000) {
    this.#max = max;
    this.#within = withinMs;
  }

  /** Whether `name` has used up what it may do, without counting anything. */
  full(name: string, now = Date.now()): boolean {
    return this.#recent(name, now).length >= this.#max;
  }

  add(name: string, now = Date.now()): void {
    const times = [...this.#recent(name, now), now].slice(-this.#max);
    // Put back at the end, so the first one is always the one that was quiet longest.
    this.#times.delete(name);
    this.#times.set(name, times);
    if (this.#times.size > mostNames) this.#times.delete(this.#times.keys().next().value ?? "");
  }

  #recent(name: string, now: number): number[] {
    return (this.#times.get(name) ?? []).filter((t) => now - t < this.#within);
  }
}
