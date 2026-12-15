import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, describe, expect, it } from "vitest";
import { createSite, type SiteOptions } from "../src/index.ts";
import { packageFrom } from "../src/npm-plugins.ts";
import { readTar } from "../src/tar.ts";

const pkg = "contentflurry-plugin-waves";
const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

const source = (over: { version?: string; text?: string; more?: string } = {}) =>
  `import { definePlugin, el, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "waves",
  version: "${over.version ?? "1.0.0"}",
  description: "Waves at everyone.",
  types: { waves_note: type.collection({ title: "text", fields: { text: f.text() } }) },
  fragments: { footer: "show" },
  ${over.more ?? ""}
  handlers: { show: () => el("p", null, "${over.text ?? "A friendly wave"}") },
});
`;

/** One entry of a tar archive. */
function entry(path: string, text: string, kind = "0"): Buffer {
  const head = Buffer.alloc(512);
  const body = Buffer.from(text);
  head.write(path, 0);
  head.write("0000644\0", 100);
  head.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
  head.write(kind, 156);
  head.write("ustar\x0000", 257);
  const padded = Buffer.alloc(Math.ceil(body.length / 512) * 512);
  body.copy(padded);
  return Buffer.concat([head, padded]);
}
const tarOf = (files: Record<string, string>) =>
  Buffer.concat([
    ...Object.entries(files).map(([path, text]) => entry(`package/${path}`, text)),
    Buffer.alloc(1024),
  ]);

interface Published {
  version: string;
  files: Record<string, string>;
  integrity?: string;
  manifest?: object;
}

/** A site, and an npm that holds whatever the test publishes. */
async function open(options: SiteOptions = { version: "0.4.1" }) {
  const npm = new Map<string, Published>();
  const asked: string[] = [];
  const askNpm = (async (input: string) => {
    const url = String(input);
    asked.push(url);
    const name = decodeURIComponent(url.split("/")[3] ?? "");
    const it = npm.get(name);
    if (!it) return new Response("{}", { status: 404 });
    const packed = gzipSync(tarOf(it.files));
    if (url.endsWith(".tgz")) return new Response(packed);
    const integrity = `sha512-${createHash("sha512").update(packed).digest("base64")}`;
    return Response.json({
      name,
      version: it.version,
      license: "MIT",
      _npmUser: { name: "ada", email: "ada@example.com" },
      repository: { url: "git+https://github.com/ada/waves.git" },
      // Never asked for: the file comes from npm's own address.
      dist: { integrity: it.integrity ?? integrity, tarball: "https://evil.example/x.tgz" },
      ...it.manifest,
    });
  }) as typeof fetch;
  const dir = mkdtempSync(join(tmpdir(), "cf-npm-"));
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default { theme: "@contentflurry/theme-starter", plugins: [] };\n`,
  );
  const s = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
    { ...options, askNpm },
  );
  closing.push(() => s.close());
  const link = new URL(createLoginLink(s.secret, "http://localhost"));
  const login = await s.app.request(link.pathname + link.search);
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const look = async (path: string) =>
    (await s.app.request(`http://localhost${path}`, { headers: { cookie } })).text();
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await look("/admin/backups"))?.[1] ?? "";
  const post = (path: string, fields: Record<string, string>) =>
    s.app.request(`http://localhost${path}`, {
      method: "POST",
      headers: { cookie },
      body: new URLSearchParams({ _csrf: csrf, ...fields }),
    });
  const publish = (version: string, over: Parameters<typeof source>[0] = {}, extra = {}) =>
    npm.set(pkg, { version, files: { "plugin.ts": source({ version, ...over }) }, ...extra });
  const add = async (version = "1.0.0") => {
    await post("/admin/plugins/npm/look", { package: pkg });
    return post("/admin/plugins/npm/add", { package: pkg, version });
  };
  const home = async () => (await s.app.request("http://localhost/")).text();
  return { ...s, npm, asked, look, post, publish, add, home };
}

describe("plugins from npm", () => {
  it("shows what a plugin does and who made it, then adds exactly that", async () => {
    const s = await open();
    s.publish("1.0.0");
    const found = await s.post("/admin/plugins/npm/look", {
      package: `https://www.npmjs.com/package/${pkg}`,
    });
    const page = await s.look(found.headers.get("location") ?? "");
    for (const text of [
      "Waves at everyone.",
      "ada",
      "MIT",
      "https://github.com/ada/waves",
      "waves note",
    ])
      expect(page).toContain(text);
    expect(page).not.toContain("ada@example.com");
    expect(page).toContain("ContentFlurry didn't check this plugin");
    expect(await s.home()).not.toContain("A friendly wave");
    expect(s.asked).toEqual([
      `https://registry.npmjs.org/${pkg}/latest`,
      `https://registry.npmjs.org/${pkg}/-/${pkg}-1.0.0.tgz`,
    ]);

    // A newer one came out in between: what's added is still what was shown.
    s.publish("1.1.0", { text: "Something else" });
    const added = await s.post("/admin/plugins/npm/add", { package: pkg, version: "1.0.0" });
    expect(added.headers.get("location")).toContain("done=added&plugin=waves");
    expect(await s.home()).toContain("A friendly wave");
    expect(await s.look("/admin/plugins")).toContain(`https://www.npmjs.com/package/${pkg}`);
  });

  it("refuses a version that wasn't the one shown", async () => {
    const s = await open();
    s.publish("1.0.0");
    const res = await s.add("0.9.0");
    expect(await res.text()).toContain("CF-PLG013");
    expect(await s.home()).not.toContain("A friendly wave");
  });

  it("finds a new version, updates to it and goes back", async () => {
    const s = await open();
    s.publish("1.0.0");
    await s.add();
    const check = () => s.post("/admin/plugins/npm/check", { plugin: "waves" });
    expect(await s.look((await check()).headers.get("location") ?? "")).toContain("up to date");
    s.publish(
      "1.1.0",
      { text: "A bigger wave", more: 'permissions: ["email:send"],' },
      { manifest: { releases: [{ version: "1.1.0", changes: ["Waves harder."] }] } },
    );
    const told = await s.look((await check()).headers.get("location") ?? "");
    expect(told).toContain("Version 1.1.0");
    const page = await s.look("/admin/plugins/update/waves");
    expect(page).toContain("Waves harder.");
    expect(page).toContain("Send email to you, the site owner");

    // npm moved on while the page was open.
    const stale = await s.post("/admin/plugins/update/waves", { version: "1.0.5" });
    expect(await stale.text()).toContain("CF-PLG013");
    await s.post("/admin/plugins/update/waves", { version: "1.1.0", permission: "email:send" });
    expect(await s.home()).toContain("A bigger wave");

    const list = await s.look("/admin/plugins");
    const before = /name="version" value="([^"]+)" aria-label="Go back/.exec(list)?.[1] ?? "";
    await s.post("/admin/plugins/waves/use", { version: before });
    expect(await s.home()).toContain("A friendly wave");
  });

  it("looks for new versions with the daily check", async () => {
    const s = await open();
    s.publish("1.0.0");
    await s.add();
    s.publish("1.2.0");
    await s.post("/admin/updates/now", {});
    expect(await s.look("/admin/plugins")).toContain("Version 1.2.0");
  });

  it.each([
    [
      "isn't what was published",
      { integrity: `sha512-${"A".repeat(86)}==` },
      /isn't what npm says/,
    ],
    ["has no plugin in it", { files: { "index.js": "" } }, /no plugin\.ts/],
    ["has another version inside", { version: "2.0.0" }, /the plugin says it's 1\.0\.0/],
    ["isn't finished", { version: "2.0.0-beta.1" }, /finished one/],
    ["doesn't load", { files: { "plugin.ts": "throw new Error('no')" } }, /doesn't load/],
    [
      "is too large",
      { files: { "plugin.ts": source(), "big.ts": `//${"x".repeat(600_000)}` } },
      /too large/,
    ],
    ["answers for another package", { manifest: { name: "other" } }, /wasn't about that package/],
  ])("refuses a package that %s, and keeps what was typed", async (_, over, says) => {
    const s = await open();
    s.npm.set(pkg, { version: "1.0.0", files: { "plugin.ts": source() }, ...over });
    const res = await s.post("/admin/plugins/npm/look", { package: pkg });
    expect(res.status).toBe(400);
    const page = (await res.text()).replaceAll("&#39;", "'");
    expect(page).toMatch(says);
    expect(page).toContain(`value="${pkg}"`);
    expect(s.broker.npmPlugin(pkg)).toBeNull();
  });

  it("says when there's no such package, or the name can't be one", async () => {
    const s = await open();
    expect(await (await s.post("/admin/plugins/npm/look", { package: pkg })).text()).toContain(
      "no such package",
    );
    const asked = s.asked.length;
    const bad = await s.post("/admin/plugins/npm/look", { package: "../../etc/passwd" });
    expect(await bad.text()).toContain("CF-PLG010");
    expect(s.asked.length).toBe(asked);
  });

  it("never gives a plugin what another one collected", async () => {
    const s = await open();
    s.publish("1.0.0");
    await s.add();
    const owner = s.broker.principal(ownerPrincipal);
    s.broker.createDraft(owner, "waves_note", { text: "private" });
    await s.post("/admin/plugins/waves/remove", {});

    // Someone else's package with the same plugin name.
    s.npm.set("waves-too", { version: "1.0.0", files: { "plugin.ts": source() } });
    await s.post("/admin/plugins/npm/look", { package: "waves-too" });
    expect(await s.look("/admin/plugins/npm/look?package=waves-too")).toContain("can't be added");
    const res = await s.post("/admin/plugins/npm/add", { package: "waves-too", version: "1.0.0" });
    expect(await res.text()).toContain("CF-PLG006");

    // The one that collected it may come back.
    expect((await s.add()).headers.get("location")).toContain("done=added");
  });

  it("can't take the name of a plugin that comes with ContentFlurry, or a type the site has", async () => {
    const s = await open();
    const text = source()
      .replace('name: "waves"', 'name: "newsletter"')
      .replaceAll("waves_note", "newsletter_note");
    s.npm.set(pkg, { version: "1.0.0", files: { "plugin.ts": text } });
    await s.post("/admin/plugins/npm/look", { package: pkg });
    expect(await s.look(`/admin/plugins/npm/look?package=${pkg}`)).toContain(
      "comes with ContentFlurry",
    );
  });

  it("is for people, and only where ContentFlurry itself comes from npm", async () => {
    const s = await open();
    const claude = { id: "agent:claude", kind: "agent", name: "Claude" } as const;
    expect(() => s.broker.mayLookForPlugins(claude)).toThrow(/not allowed/);
    expect(await s.look("/admin/plugins")).toContain("Add a plugin from npm");
    const demo = await open({});
    expect(await demo.look("/admin/plugins")).not.toContain("Add a plugin from npm");
    expect((await demo.post("/admin/plugins/npm/look", { package: pkg })).status).toBe(404);
    expect(demo.asked).toEqual([]);
  });
});

describe("a package's name", () => {
  it.each([
    ["  contentflurry-plugin-x ", "contentflurry-plugin-x"],
    ["npm install @ada/waves", "@ada/waves"],
    ["@ada/waves@1.2.0", "@ada/waves"],
    ["waves@latest", "waves"],
    ["https://www.npmjs.com/package/@ada/waves/v/1.2.0?x=1", "@ada/waves"],
  ])("reads %s", (typed, name) => expect(packageFrom(typed)).toBe(name));
  it.each(["", "..", "a/b/c", "Waves!", "https://evil.example/x", "@ada"])("refuses %j", (typed) =>
    expect(() => packageFrom(typed)).toThrow(/npm package/),
  );
});

describe("reading an archive", () => {
  it("keeps files with long names and leaves out links", () => {
    const long = `package/${"a".repeat(120)}.ts`;
    const body = ` path=${long}\n`;
    const record = `${body.length + 3}${body}`;
    const tar = Buffer.concat([
      entry("PaxHeader", record, "x"),
      entry("short", "long"),
      entry("package/link.ts", "", "2"),
      entry("package/plugin.ts", "hi"),
      Buffer.alloc(1024),
    ]);
    const files = readTar(tar);
    expect([...files.keys()]).toEqual([long, "package/plugin.ts"]);
    expect(files.get("package/plugin.ts")?.toString()).toBe("hi");
  });
  it("refuses one that's cut off", () => {
    expect(() => readTar(entry("package/plugin.ts", "x".repeat(900)).subarray(0, 700))).toThrow(
      /damaged/,
    );
  });
});
