import { errorFields, type Logger } from "@contentflurry/core";

export const seconds = 1000;
export const minutes = 60 * seconds;
export const hours = 60 * minutes;

/** What the site does by itself, now and then. All of it ends together, when the site closes. */
export interface Timers {
  /**
   * Do something every so often, the first time after `after`: one wait, unless you say so. It's never
   * done twice at once, and when it fails it's logged and done again next time. What you get back does
   * it now, or joins the one that's under way.
   */
  every(
    wait: number,
    name: string,
    run: () => void | Promise<void>,
    options?: { after?: number },
  ): () => Promise<void>;
  /** Aborts when the site closes. The database is closed from then on, so check it after waiting for anything. */
  closing: AbortSignal;
  stop(): void;
}

export function startTimers(log: Logger): Timers {
  const closing = new AbortController();
  const timers = new Set<NodeJS.Timeout>();
  // unref: a timer alone never keeps the program, or a test, running.
  const keep = (timer: NodeJS.Timeout) => timers.add(timer.unref());
  return {
    closing: closing.signal,
    every(wait, name, run, { after = wait } = {}) {
      let busy: Promise<void> | undefined;
      const now = () => {
        if (closing.signal.aborted) return Promise.resolve();
        // Started at once, and not in the next turn: opening a site publishes what was due meanwhile.
        busy ??= (async () => run())()
          .catch((err: unknown) => log.error(`${name} failed`, errorFields(err)))
          .finally(() => {
            busy = undefined;
          });
        return busy;
      };
      const start = () => {
        void now();
        keep(setInterval(() => void now(), wait));
      };
      if (after === 0) start();
      else keep(setTimeout(start, after));
      return now;
    },
    stop() {
      closing.abort();
      for (const timer of timers) clearTimeout(timer);
    },
  };
}
