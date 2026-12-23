import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { createLoginLink } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach } from "vitest";
import { createSite, type SiteOptions } from "../src/index.ts";

const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

/** One entry of a tar archive. */
export function entry(path: string, text: string | Buffer, kind = "0"): Buffer {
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
export const tarOf = (files: Record<string, string | Buffer>) =>
  Buffer.concat([
    ...Object.entries(files).map(([path, text]) => entry(`package/${path}`, text)),
    Buffer.alloc(1024),
  ]);

const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
/** The key that the npm below signs with. */
export const npmKeys = {
  "SHA256:test": publicKey.export({ format: "der", type: "spki" }).toString("base64"),
};
export const signed = (name: string, version: string, integrity: string) => [
  {
    keyid: "SHA256:test",
    sig: sign("sha256", Buffer.from(`${name}@${version}:${integrity}`), privateKey).toString(
      "base64",
    ),
  },
];

export interface Published {
  version: string;
  files: Record<string, string | Buffer>;
  integrity?: string;
  signatures?: unknown;
  manifest?: object;
}

/** A site, and an npm that holds whatever the test publishes. */
export async function openWithNpm(options: SiteOptions = { updates: { version: "0.4.1" } }) {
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
    const integrity =
      it.integrity ?? `sha512-${createHash("sha512").update(packed).digest("base64")}`;
    const signatures = it.signatures ?? signed(name, it.version, integrity);
    return Response.json({
      name,
      version: it.version,
      license: "MIT",
      _npmUser: { name: "ada", email: "ada@example.com" },
      repository: { url: "git+https://github.com/ada/waves.git" },
      // Never asked for: the file comes from npm's own address.
      dist: { integrity, signatures, tarball: "https://evil.example/x.tgz" },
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
    {
      ...options,
      ...(options.updates ? { updates: { ...options.updates, npm: askNpm, npmKeys } } : {}),
    },
  );
  closing.push(() => s.close());
  const link = new URL(createLoginLink(s.secret, "http://localhost"));
  const login = await s.app.request(link.pathname + link.search);
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const page = (path: string) => s.app.request(`http://localhost${path}`, { headers: { cookie } });
  const look = async (path: string) => (await page(path)).text();
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await look("/admin/backups"))?.[1] ?? "";
  const post = (path: string, fields: Record<string, string>) =>
    s.app.request(`http://localhost${path}`, {
      method: "POST",
      headers: { cookie },
      body: new URLSearchParams({ _csrf: csrf, ...fields }),
    });
  const home = async () => (await s.app.request("http://localhost/")).text();
  return { ...s, dir, npm, asked, page, look, post, home };
}
