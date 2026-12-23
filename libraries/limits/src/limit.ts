/** The most names kept. A flood of made-up ones pushes out the oldest instead of filling memory. */
const mostNames = 10_000;

/**
 * How often each name may do something, such as ten tries a minute for each visitor. Kept in
 * memory: a restart only resets the count.
 */
export class Limit {
  readonly #times = new Map<string, number[]>();
  readonly #most: number;
  readonly #within: number;

  constructor({ most, minutes = 1 }: { most: number; minutes?: number }) {
    this.#most = most;
    this.#within = minutes * 60_000;
  }

  /** Whether `name` has used up what it may do, without counting anything. */
  full(name: string, now = Date.now()): boolean {
    return this.#recent(name, now).length >= this.#most;
  }

  /** Count one more for `name`. */
  add(name: string, now = Date.now()): void {
    const times = [...this.#recent(name, now), now].slice(-this.#most);
    // Put back at the end, so the first one is always the one that was quiet longest.
    this.#times.delete(name);
    this.#times.set(name, times);
    if (this.#times.size > mostNames) this.#times.delete(this.#times.keys().next().value ?? "");
  }

  #recent(name: string, now: number): number[] {
    return (this.#times.get(name) ?? []).filter((t) => now - t < this.#within);
  }
}
