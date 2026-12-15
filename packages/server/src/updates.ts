import {
  type Broker,
  errorFields,
  type Logger,
  type NewRelease,
  type Principal,
  readNewRelease,
} from "@contentflurry/core";

/** The only address this ever asks. The question is the same for every site and says nothing about it. */
const newest = "https://registry.npmjs.org/contentflurry/latest";
const dayMs = 24 * 60 * 60 * 1000;
const maxBytes = 512 * 1024;

/** How an update from the admin ended. */
export interface UpdateResult {
  version: string;
  from: string;
  at: string;
  ok: boolean;
  /** Why the site went back to the version before, or never left it. */
  problem?: string;
  /** The backup made just before the switch. */
  backup?: string;
}

export interface UpdateStatus {
  doing: { version: string; step: "downloading" | "switching" } | null;
  last: UpdateResult | null;
}

/** Whatever runs the site, when it can swap the version under it (D-099). */
export interface Updater {
  /** Starts in the background; `status` says how it goes. */
  start(p: Principal, version: string): void;
  status(): UpdateStatus;
}

export interface Updates {
  /** The version running now. */
  version: string;
  /** Look now, and remember the answer or why there was none. */
  check(): Promise<void>;
  stop(): void;
}

/** Looks on npm for a newer ContentFlurry once a day, if the owner turned that on (D-098). */
export function startUpdates(options: {
  broker: Broker;
  version: string;
  log: Logger;
  fetch?: typeof fetch;
  /** What else to look up at the same time: the plugins and the theme that came from npm. */
  also?: () => Promise<void>;
}): Updates {
  const { broker, version, log } = options;
  const ask = options.fetch ?? fetch;
  let looking: Promise<void> | null = null;
  // After a stop the database is closed, so an answer that's still on its way is dropped.
  let stopped = false;

  const look = async () => {
    try {
      const found = await latest(ask);
      if (!stopped) broker.keepUpdateCheck(found);
    } catch (err) {
      if (stopped) return;
      log.warn("Couldn't check for a new version", errorFields(err));
      broker.keepUpdateCheck({
        problem:
          err instanceof Answer
            ? err.message
            : "npm couldn't be reached. The server may be offline, or may not be allowed to open registry.npmjs.org",
      });
    }
  };
  const check = () => {
    looking ??= look()
      .then(() => (stopped ? undefined : options.also?.()))
      .finally(() => {
        looking = null;
      });
    return looking;
  };
  const ifDue = () => {
    const last = broker.updateCheckDue();
    if (last !== null && Date.now() - last >= dayMs) void check();
  };
  // A little after the start, so a site that only opens for a moment doesn't ask.
  const first = setTimeout(ifDue, 60_000).unref();
  const timer = setInterval(ifDue, 3_600_000).unref();
  return {
    version,
    check,
    stop: () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
    },
  };
}

/** npm answered, but not with something that can be used. */
class Answer extends Error {}

async function latest(ask: typeof fetch): Promise<NewRelease> {
  const res = await ask(newest, {
    headers: { accept: "application/json", "user-agent": "contentflurry" },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Answer(`npm answered with an error (${res.status})`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Answer("npm's answer was too long");
    chunks.push(chunk);
  }
  let found: NewRelease | null = null;
  try {
    found = readNewRelease(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch {
    // Not JSON, so it isn't a package either.
  }
  if (!found) throw new Answer("npm's answer wasn't about a version of ContentFlurry");
  return found;
}
