export const seconds = 1000;
export const minutes = 60 * seconds;
export const hours = 60 * minutes;

/** What an app does by itself, now and then. All of it ends together, when the app closes. */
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
  /** Have `finish` wait for something that was started and isn't waited for. Gives it back. */
  track<T>(work: Promise<T>): Promise<T>;
  /** Aborts when the app is about to close: finish what's under way, and start nothing more. */
  ending: AbortSignal;
  /** Aborts when the app closes. The database is closed from then on, so check it after waiting for anything. */
  closing: AbortSignal;
  /** Start nothing more, and wait for what's under way, for this long at most. `stop` comes after it. */
  finish(limitMs: number): Promise<void>;
  stop(): void;
}

/** `failed` hears about each time something done every so often throws, by the name it was given. */
export function startTimers({ failed }: { failed: (name: string, err: unknown) => void }): Timers {
  const ending = new AbortController();
  const closing = new AbortController();
  const working = new Set<Promise<unknown>>();
  const timers = new Set<NodeJS.Timeout>();
  // unref: a timer alone never keeps the program, or a test, running.
  const keep = (timer: NodeJS.Timeout) => timers.add(timer.unref());
  const track = <T>(work: Promise<T>) => {
    const done = work.then(
      () => void working.delete(done),
      () => void working.delete(done),
    );
    working.add(done);
    return work;
  };
  const end = () => {
    ending.abort();
    for (const timer of timers) clearTimeout(timer);
  };
  return {
    track,
    ending: ending.signal,
    closing: closing.signal,
    every(wait, name, run, { after = wait } = {}) {
      let busy: Promise<void> | undefined;
      const now = () => {
        if (ending.signal.aborted) return Promise.resolve();
        // Started at once, and not in the next turn, so what was due while the app was closed is done first.
        busy ??= track(
          (async () => run())()
            .catch((err: unknown) => failed(name, err))
            .finally(() => {
              busy = undefined;
            }),
        );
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
    async finish(limitMs) {
      end();
      let late: NodeJS.Timeout | undefined;
      const limit = new Promise((done) => {
        late = setTimeout(done, limitMs);
      });
      await Promise.race([Promise.all(working), limit]);
      clearTimeout(late);
    },
    stop() {
      end();
      closing.abort();
    },
  };
}
