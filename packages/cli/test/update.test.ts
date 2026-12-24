import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, type Env, openDatabase, readEnv } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import { main } from "../src/index.ts";
import { type KeeperOptions, keepSite, type OpenSite, openWith } from "../src/keeper.ts";
import { packageIn, readState, settleVersions, writeState } from "../src/versions.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const onNpm = { name: "contentflurry", version: "0.9.0", releases: [] };

/** A site on 0.3.0 that npm offers 0.9.0, where `change` decides what's different about 0.9.0. */
async function start(
  change: (site: OpenSite, env: Env) => OpenSite = (site) => site,
  install?: KeeperOptions["install"],
) {
  const dataDir = mkdtempSync(join(tmpdir(), "cf-update-"));
  const logs: string[] = [];
  const { site, fetch } = await keepSite({
    siteDir: fixture,
    env: readEnv({ CONTENTFLURRY_DATA_DIR: dataDir }),
    log: createLogger({ sink: (l) => logs.push(l) }),
    version: "0.3.0",
    askNpm: (async () => Response.json(onNpm)) as typeof globalThis.fetch,
    install: install ?? (async (dir) => void mkdirSync(dir, { recursive: true })),
    open: async () => async (siteDir, env, log, options) =>
      change(await openWith("0.9.0")(siteDir, env, log, options), env),
  });
  const link = new URL(createLoginLink(site.secret, "http://localhost"));
  const signin = await fetch(new Request(link));
  const cookie = signin.headers.get("set-cookie")?.split(";")[0] ?? "";
  const get = async (path: string) =>
    (await fetch(new Request(`http://localhost${path}`, { headers: { cookie } }))).text();
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await get("/admin/updates"))?.[1] ?? "";
  const post = (path: string, fields: Record<string, string> = {}) =>
    fetch(
      new Request(`http://localhost${path}`, {
        method: "POST",
        headers: { cookie },
        body: new URLSearchParams({ _csrf: csrf, ...fields }),
      }),
    );
  await post("/admin/updates/now");
  const settled = () =>
    expect.poll(() => readState(dataDir).last, { timeout: 20_000 }).not.toBeNull();
  return { dataDir, fetch, get, post, settled, logs, site };
}

const backupsIn = (dataDir: string) =>
  readdirSync(join(dataDir, "backups")).filter((n) => n.endsWith("-before-update"));

describe("updating ContentFlurry from the admin", () => {
  it("backs up, switches without stopping, and stays signed in", async () => {
    const { dataDir, fetch, get, post, settled } = await start();
    expect(await get("/admin/updates")).toContain("Update to 0.9.0");
    const res = await post("/admin/updates/install", { version: "0.9.0" });
    expect(res.headers.get("location")).toBe("/admin/updates");
    // Visitors get their page whenever they ask.
    const during = await Promise.all(
      Array.from({ length: 20 }, () => fetch(new Request("http://localhost/"))),
    );
    expect(new Set(during.map((r) => r.status))).toEqual(new Set([200]));
    await settled();
    const { active, trying, last } = readState(dataDir);
    expect(active?.version).toBe("0.9.0");
    expect(trying).toBeNull();
    expect(last).toMatchObject({ ok: true, from: "0.3.0", version: "0.9.0" });
    expect(backupsIn(dataDir)).toEqual([last?.backup]);
    await expect
      .poll(() => get("/admin/updates"))
      .toContain("Your site now runs ContentFlurry 0.9.0");
    expect(await get("/admin/backups")).toContain("Taken before an update");
  });

  it("goes back, with the data as it was, when a page that worked doesn't any more", async () => {
    const { dataDir, fetch, get, post, settled } = await start((site, env) => ({
      ...site,
      fetch: (request, bindings) =>
        new URL(request.url).pathname === "/"
          ? new Response("broken", { status: 500 })
          : site.fetch(request, bindings),
      close() {
        site.close();
        // What a newer version did to the database before it turned out not to work.
        const db = openDatabase(join(env.dataDir, "site.db"));
        db.exec("DELETE FROM principals; PRAGMA user_version = 9999");
        db.close();
      },
    }));
    await post("/admin/updates/install", { version: "0.9.0" });
    await settled();
    await expect
      .poll(() => get("/admin/updates"))
      .toContain(
        "With the new version, / didn&#39;t open (error 500). Your site went back to 0.3.0",
      );
    expect((await fetch(new Request("http://localhost/"))).status).toBe(200);
    expect(readState(dataDir)).toMatchObject({ active: null, trying: null, last: { ok: false } });
  });

  it("goes back when a plugin or the theme doesn't work with the new version, and says which", async () => {
    const { dataDir, get, post, settled } = await start((site) => ({
      ...site,
      broken: () => [
        { what: "the plugin “stars”", why: "it needs `insights`." },
        { what: "your theme", why: "it has no layout" },
      ],
    }));
    expect(await get("/admin/updates")).toContain("It may change how your data is stored");
    await post("/admin/updates/install", { version: "0.9.0" });
    await settled();
    await expect
      .poll(() => get("/admin/updates"))
      .toContain(
        "The plugin “stars” doesn&#39;t work with it: it needs `insights`. Your theme doesn&#39;t work with it: it has no layout. Your site went back to 0.3.0",
      );
    expect(readState(dataDir)).toMatchObject({ active: null, last: { ok: false } });
  });

  it("says what stopped the new version when it can't start", async () => {
    const { get, post, settled } = await start(() => {
      throw Object.assign(new Error("Your theme can't be used: no layout."), { code: "CF-THM016" });
    });
    await post("/admin/updates/install", { version: "0.9.0" });
    await settled();
    await expect
      .poll(() => get("/admin/updates"))
      .toContain("Your theme can&#39;t be used: no layout. Your site went back to 0.3.0");
  });

  it("never touches the running site when the download fails", async () => {
    const { dataDir, get, post, settled } = await start(undefined, async () => {
      throw new Error("no such package");
    });
    await post("/admin/updates/install", { version: "0.9.0" });
    await settled();
    await expect.poll(() => get("/admin/updates")).toContain("still runs 0.3.0");
    expect(existsSync(join(dataDir, "backups")) ? backupsIn(dataDir) : []).toEqual([]);
  });

  it("only installs the version npm offered, and only for someone who confirmed it's them", async () => {
    const { dataDir, post, site } = await start();
    for (const version of ["0.8.0", "latest", "../evil", "0.3.0"])
      expect((await post("/admin/updates/install", { version })).status).toBeGreaterThanOrEqual(
        400,
      );
    expect(readState(dataDir).last).toBeNull();
    const owner = site.broker.principal(ownerPrincipal);
    expect(() =>
      site.broker.updates.start({ ...owner, confirmed: false }, "0.9.0", "0.3.0"),
    ).toThrow(expect.objectContaining({ code: "CF-AUTH008" }));
    const claude = {
      id: "agent:claude",
      kind: "agent",
      name: "Claude",
      roles: ["claude"],
    } as const;
    expect(() => site.broker.updates.start(claude, "0.9.0", "0.3.0")).toThrow(
      /Not allowed to update ContentFlurry: only a person can/,
    );
  });
});

describe("starting after an update", () => {
  const withState = () => {
    const dataDir = mkdtempSync(join(tmpdir(), "cf-versions-"));
    const dir = "99.0.0-abcd";
    mkdirSync(join(packageIn(join(dataDir, "versions", dir)), "src"), { recursive: true });
    writeState(dataDir, { active: { version: "99.0.0", dir }, trying: null, last: null });
    return { dataDir, dir, entry: join(packageIn(join(dataDir, "versions", dir)), "src/index.js") };
  };

  it("passes commands on to the version installed from the admin", async () => {
    const { dataDir, entry } = withState();
    writeFileSync(
      join(packageIn(join(dataDir, "versions", "99.0.0-abcd")), "package.json"),
      '{"type":"module"}',
    );
    writeFileSync(
      entry,
      "export const main = async (argv, e, n, out, ask, passedOn) => (out([99, argv[0], passedOn].join(' ')), 7);",
    );
    const lines: string[] = [];
    const run = (...argv: string[]) =>
      main(argv, { CONTENTFLURRY_DATA_DIR: dataDir }, "v24.23.0", (l) => lines.push(l));
    expect(await run("start", fixture)).toBe(7);
    expect(await run("setup-link", fixture)).toBe(7);
    expect(lines).toEqual(["99 start true", "99 setup-link true"]);
  });

  it("says what to do when that version is missing", async () => {
    const { dataDir } = withState();
    const lines: string[] = [];
    expect(
      await main(["doctor", fixture], { CONTENTFLURRY_DATA_DIR: dataDir }, "v24.23.0", (l) =>
        lines.push(l),
      ),
    ).toBe(1);
    expect(lines.join("\n")).toContain("CF-UPD002");
  });

  it("lets the site's folder take over once it's as new, and clears up", async () => {
    const { dataDir, dir } = withState();
    expect((await settleVersions(dataDir, "98.0.0")).active?.dir).toBe(dir);
    expect((await settleVersions(dataDir, "99.0.0")).active).toBeNull();
    expect(readdirSync(join(dataDir, "versions"))).toEqual(["state.json"]);
  });

  it("undoes a switch that stopped the whole site", async () => {
    const { dataDir, site } = await start();
    const { name } = site.broker.backups.create(
      site.broker.principal(ownerPrincipal),
      "before-update",
    );
    site.close();
    const db = openDatabase(join(dataDir, "site.db"));
    db.exec("PRAGMA user_version = 9999");
    db.close();
    expect(() => openDatabase(join(dataDir, "site.db"))).toThrow(
      expect.objectContaining({ code: "CF-UPD001" }),
    );
    writeState(dataDir, {
      active: null,
      trying: { version: "0.9.0", from: "0.3.0", backup: name, pid: process.pid },
      last: null,
    });
    expect(await settleVersions(dataDir, "0.3.0")).toMatchObject({
      trying: null,
      last: { ok: false, problem: "The new version stopped unexpectedly" },
    });
    openDatabase(join(dataDir, "site.db")).close();
  });
});
