import { randomUUID } from "node:crypto";
import { type Connection, type Find, increment, Query } from "./query.ts";
import { type Columns, type NewRow, number, type Row, type Table, text, time } from "./table.ts";

const minute = 60;
const hour = 60 * minute;
/** Seconds to wait after each failed try: nine tries over about a day. For telling outside services. */
export const forADay = [
  5,
  5 * minute,
  30 * minute,
  hour,
  2 * hour,
  4 * hour,
  6 * hour,
  10 * hour,
] as const;

/** Someone has this long to finish what they took. After that it counts as a failed try. */
const holdSeconds = 2 * minute;

const own = {
  id: text().key(),
  /** When it was added. */
  at: time(),
  tries: number().default(0),
  /** When it's done next, or empty once it's finished or given up on. */
  nextAt: time().optional(),
  doneAt: time().optional(),
  /** Why the last try didn't work. */
  problem: text().optional(),
};
export type Own = typeof own;

/** Work that waits its turn, saved together with the change that caused it, so a restart loses none. */
export interface Waiting<C extends Columns = Columns> extends Table<C> {
  /** Seconds to wait after each failed try. After the last one it's given up on. */
  retry: readonly number[];
  /** How long anything stays in the list. */
  days: number;
  /** Keep what's finished too, to show what happened. Otherwise it's removed. */
  keepDone?: boolean;
}

/** Describe a waiting list like a table, without what every one of them has (see `own`). */
export const queue = <C extends Columns>(
  described: Omit<Waiting<C>, "sql">,
): Waiting<Omit<Own, keyof C> & C> =>
  ({
    ...described,
    columns: { ...own, ...described.columns },
    index: [...(described.index ?? []), "nextAt"],
  }) as unknown as Waiting<Omit<Own, keyof C> & C>;

const later = (now: string, seconds: number) =>
  new Date(Date.parse(now) + seconds * 1000).toISOString();

/** A waiting list: everything a table can do, and taking turns. `now` is the time, as everywhere. */
export class Queue<C extends Columns & Own> extends Query<C> {
  private readonly rules: Waiting<C>;

  constructor(db: Connection, name: string, rules: Waiting<C>) {
    super(db, name, rules.columns);
    this.rules = rules;
  }

  /** Add something to do at `nextAt`, which is now unless you say so. Gives its id. */
  wait(now: string, row: Omit<NewRow<C>, "id" | "at"> & { nextAt?: string | null }): string {
    const id = randomUUID();
    this.add({ nextAt: now, ...row, id, at: now } as unknown as NewRow<C>);
    return id;
  }

  /**
   * Take what's been due longest. Nobody else gets it meanwhile, and if the site stops halfway it
   * comes back by itself. Say how it went with `done` or `failed`.
   */
  take(now: string, where: Find<Row<C>> = {}): Row<C> | null {
    for (;;) {
      const next = this.find(this.own({ ...where, nextAt: { $lte: now } }))
        .oldest("nextAt")
        .first();
      if (!next) return null;
      const { id, nextAt } = next as Row<Own>;
      const tries = next.tries + 1;
      // Another program on the same site may have taken it in between.
      const mine = this.find(this.own({ id, nextAt: nextAt as string }));
      if (mine.set({ tries: increment(1), nextAt: later(now, holdSeconds) } as never))
        return { ...next, tries };
    }
  }

  done(now: string, id: string): void {
    const it = this.find(this.own({ id }));
    if (this.rules.keepDone) it.set({ doneAt: now, nextAt: null, problem: null } as never);
    else it.remove();
  }

  /**
   * It didn't work. Gives when it's tried again, or null when it's given up on: after the last try,
   * with `final`, or when it was stopped meanwhile. `after` is how many seconds the other side asked for.
   */
  failed(
    now: string,
    id: string,
    problem: string,
    { after = 0, final = false } = {},
  ): string | null {
    const row = this.find(this.own({ id })).first();
    if (!row) return null;
    const wait = final || !row.nextAt ? undefined : this.rules.retry[row.tries - 1];
    // A little randomness, so what failed together doesn't all come back together.
    const nextAt =
      wait === undefined
        ? null
        : later(now, Math.max(wait * (1 + Math.random() * 0.1), Math.min(after, 24 * hour)));
    this.find(this.own({ id })).set({ nextAt, problem: problem.slice(0, 500) } as never);
    return nextAt;
  }

  /** Start over with these, whether they're finished, given up on or waiting. */
  again(now: string, where: Find<Row<C>>): number {
    return this.find(where).set({ tries: 0, nextAt: now, doneAt: null, problem: null } as never);
  }
  /** Give up on these, if they're still waiting. */
  stop(where: Find<Row<C>>, problem: string): number {
    return this.find({ ...where, nextAt: { $exists: true } }).set({
      nextAt: null,
      problem,
    } as never);
  }
  /** What was given up on. */
  stuck(where: Find<Row<C>> = {}): Query<C> {
    return this.find(
      this.own({ ...where, nextAt: { $exists: false }, doneAt: { $exists: false } }),
    );
  }
  /** Forget what's older than the list keeps. Says how many went. */
  tidy(now: string): number {
    return this.find(this.own({ at: { $lt: later(now, -this.rules.days * 24 * hour) } })).remove();
  }

  /** The columns every waiting list has, which TypeScript can't see through `C`. */
  private own(where: object): Find<Row<C>> {
    return where as Find<Row<C>>;
  }
}
