import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  type BackupInfo,
  type Env,
  errorFields,
  type Logger,
  type Principal,
  putBackDatabase,
} from "@contentflurry/core";
import {
  createSite,
  type FolderChange,
  type Site,
  type SiteOptions,
  type Updater,
  type UpdateStatus,
} from "@contentflurry/server";
import { InstallError, installVersion } from "./install.ts";
import { installDir, packageIn, readState, writeState } from "./versions.ts";

type Handler = (request: Request, env?: unknown) => Response | Promise<Response>;

/**
 * A site opened by one version of ContentFlurry and kept running by another. Published versions call
 * this across versions, so it can gain things but never lose or change any.
 */
export interface OpenSite {
  fetch: Handler;
  /** The backup an update can go back to. */
  backup(p: Principal): Pick<BackupInfo, "name">;
  /** Starts no more jobs and waits for the ones under way. Versions before 0.17.1 have none. */
  finish?(limitMs: number): Promise<void>;
  /** Themes and plugins that don't work with it. Versions before 0.26.0 don't say. */
  broken?(): { what: string; why: string }[];
  close(): void;
}

/**
 * What an older version's keeper passes to `openSite` when it switches to this one (D-099). These
 * names stay as they are, whatever `SiteOptions` calls them.
 */
interface OpenOptions {
  showErrors?: boolean;
  onFolderChange?: (change: FolderChange) => void;
  updater?: Updater;
  askNpm?: typeof fetch;
}

/** The site's options, from what a keeper passes and this package's version. */
const siteOptionsOf = (
  { updater, askNpm, ...rest }: OpenOptions,
  version: string,
): SiteOptions => ({
  ...rest,
  updates: {
    version,
    ...(updater ? { install: updater } : {}),
    ...(askNpm ? { npm: askNpm } : {}),
  },
});

const openedBy = (site: Site): OpenSite => ({
  fetch: (request, env) => site.app.fetch(request, env as object),
  backup: (p) => site.broker.backups.create(p, "before-update"),
  finish: site.finish,
  broken: site.broken,
  close: site.close,
});

/** How an older version opens a site with this one. `version` is this package's own. */
export const openWith =
  (version: string) =>
  async (siteDir: string, env: Env, log: Logger, options: OpenOptions): Promise<OpenSite> =>
    openedBy(await createSite(siteDir, env, log, siteOptionsOf(options, version)));

export interface KeeperOptions {
  siteDir: string;
  env: Env;
  log: Logger;
  version: string;
  showErrors?: boolean;
  onFolderChange?: SiteOptions["onFolderChange"];
  /** Replaced in tests. */
  install?: (dir: string, version: string) => Promise<void>;
  open?: (dir: string) => Promise<ReturnType<typeof openWith>>;
  askNpm?: typeof fetch;
}

const openInstalled = async (dir: string) =>
  (
    (await import(pathToFileURL(`${packageIn(dir)}/src/index.js`).href)) as {
      openSite: ReturnType<typeof openWith>;
    }
  ).openSite;

/** How long open requests get to finish before a switch, and one page to answer after it. */
const finishMs = 10_000;
const answerMs = 20_000;

export interface KeptSite {
  site: Site;
  fetch: Handler;
  /** Finishes the jobs under way, for this long at most. */
  finish(limitMs: number): Promise<void>;
  /** Closes the site, whichever version runs it now. */
  close(): void;
}

/**
 * Runs a site, and can swap the version of ContentFlurry under it without stopping the web server
 * (D-099). Doing it in one process works on every host: nothing has to be there to start it again.
 */
export async function keepSite(options: KeeperOptions): Promise<KeptSite> {
  const { siteDir, env, log } = options;
  const dataDir = resolve(siteDir, env.dataDir);
  let running = options.version;
  let doing: UpdateStatus["doing"] = null;
  let open = 0;
  /** While this is set, new requests wait for it. */
  let gate: Promise<void> | null = null;

  const updater: Updater = {
    status: () => ({ doing, last: readState(dataDir).last }),
    start(p, version) {
      if (doing) return;
      doing = { version, step: "downloading" };
      void update(p, version).finally(() => {
        doing = null;
      });
    },
  };
  const siteOptions: OpenOptions = {
    updater,
    ...(options.showErrors ? { showErrors: true } : {}),
    ...(options.onFolderChange ? { onFolderChange: options.onFolderChange } : {}),
    ...(options.askNpm ? { askNpm: options.askNpm } : {}),
  };
  const site = await createSite(siteDir, env, log, siteOptionsOf(siteOptions, options.version));
  let current = openedBy(site);
  let reopen = () => openWith(options.version)(siteDir, env, log, siteOptions);

  const update = async (p: Principal, version: string) => {
    const from = running;
    const failed = (err: unknown, backup?: string) => {
      log.error(`Updating to ContentFlurry ${version} didn't work`, {
        ...errorFields(err),
        ...(err instanceof InstallError && err.output ? { npm: err.output } : {}),
      });
      const problem =
        err instanceof InstallError || err instanceof CheckError
          ? err.message
          : (saidBy(err) ?? "Something went wrong on the server. Errors has the details");
      writeState(dataDir, {
        ...readState(dataDir),
        trying: null,
        last: {
          version,
          from,
          at: new Date().toISOString(),
          ok: false,
          problem,
          ...(backup ? { backup } : {}),
        },
      });
    };
    // A name of its own each time: Node.js never loads the same file twice, even after it changed.
    const name = `${version}-${randomBytes(4).toString("hex")}`;
    const dir = installDir(dataDir, name);
    try {
      let openNew: ReturnType<typeof openWith>;
      try {
        await (options.install ?? installVersion)(dir, version);
        openNew = await (options.open ?? openInstalled)(dir);
      } catch (err) {
        rmSync(dir, { recursive: true, force: true });
        failed(err);
        return;
      }

      // From here until the gate opens, visitors wait a moment instead of seeing an error, and nothing
      // can be saved that going back would lose.
      doing = { version, step: "switching" };
      let letThrough = () => {};
      gate = new Promise((done) => {
        letThrough = done;
      });
      try {
        const until = Date.now() + finishMs;
        // Before the backup, so what they did is in it.
        const jobs = current.finish?.(finishMs);
        while (open > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
        await jobs;
        const before = await lookAround(current.fetch, env.publicUrl);
        const brokenBefore = new Set(current.broken?.().map(({ what }) => what));
        const backup = current.backup(p).name;
        writeState(dataDir, {
          ...readState(dataDir),
          trying: { version, from, backup, pid: process.pid },
        });
        current.close();
        let next: OpenSite | undefined;
        const openNext = () => openNew(siteDir, env, log, siteOptions);
        try {
          next = await openNext();
          await stillThere(next.fetch, before, env.publicUrl);
          // After its pages were drawn, so a widget that fails on them counts too.
          const broken = next.broken?.().filter(({ what }) => !brokenBefore.has(what)) ?? [];
          if (broken.length)
            throw new CheckError(
              broken
                .map(({ what, why }) => `${start(what)} doesn't work with it: ${bare(why)}`)
                .join(". "),
            );
          writeState(dataDir, {
            active: { version, dir: name },
            trying: null,
            last: { version, from, at: new Date().toISOString(), ok: true, backup },
          });
          current = next;
          reopen = openNext;
          running = version;
          log.info("Updated ContentFlurry", { from, to: version });
        } catch (err) {
          next?.close();
          await putBackDatabase(dataDir, backup);
          failed(err, backup);
          current = await reopen();
          rmSync(dir, { recursive: true, force: true });
        }
      } finally {
        gate = null;
        letThrough();
      }
    } catch (err) {
      // The old version didn't come back either. A fresh start is the only way left, and it finishes
      // putting the database back if that's where this stopped.
      log.error("The site couldn't go on after an update, so it stops", errorFields(err));
      process.exit(1);
    }
  };

  return {
    site,
    async fetch(request, bindings) {
      if (gate) await gate;
      open++;
      try {
        return await current.fetch(request, bindings);
      } finally {
        open--;
      }
    },
    finish: async (limitMs) => current.finish?.(limitMs),
    close() {
      // In the middle of an update, the next start finishes it or goes back.
      if (!gate) current.close();
    },
  };
}

class CheckError extends Error {}

const start = (text: string) => `${text[0]?.toUpperCase()}${text.slice(1)}`;
const bare = (text: string) => text.replace(/\.$/, "");

/** What the new version says stopped it. Its errors are its own classes, so only their code tells. */
const saidBy = (err: unknown): string | null =>
  err instanceof Error && /^CF-/.test(String((err as { code?: unknown }).code))
    ? bare(err.message)
    : null;

const ask = async (fetch: Handler, path: string, publicUrl: string | undefined) =>
  Promise.race([
    Promise.resolve(fetch(new Request(new URL(path, publicUrl ?? "http://localhost")))),
    new Promise<never>((_, late) =>
      setTimeout(() => late(new CheckError(`${path} didn't answer`)), answerMs).unref(),
    ),
  ]);

/** Which of a few pages open: the home page, the admin's sign-in, and some from the sitemap. */
async function lookAround(
  fetch: Handler,
  publicUrl: string | undefined,
): Promise<Map<string, number>> {
  const paths = ["/", "/admin", "/sitemap.xml"];
  const map = await (await ask(fetch, "/sitemap.xml", publicUrl)).text();
  const pages = [...map.matchAll(/<loc>([^<]+)<\/loc>/g)].flatMap((m) =>
    URL.canParse(m[1] as string) ? [new URL(m[1] as string).pathname] : [],
  );
  for (const path of [...pages.slice(0, 3), ...pages.slice(-3)])
    if (!paths.includes(path)) paths.push(path);
  const found = new Map<string, number>();
  for (const path of paths) found.set(path, (await ask(fetch, path, publicUrl)).status);
  return found;
}

/** Every page that worked before has to work now. One that was already broken doesn't stop an update. */
async function stillThere(
  fetch: Handler,
  before: Map<string, number>,
  publicUrl: string | undefined,
): Promise<void> {
  for (const [path, was] of before) {
    const res = await ask(fetch, path, publicUrl);
    await res.arrayBuffer();
    const now = res.status;
    if (now !== was && now >= 400 && was < 500)
      throw new CheckError(`With the new version, ${path} didn't open (error ${now})`);
  }
}
