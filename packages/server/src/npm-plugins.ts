import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { ContentFlurryError, type NpmPlugin, releasesIn } from "@contentflurry/core";
import { isPluginSource } from "@contentflurry/plugins";
import { readTar } from "./tar.ts";

/** The only place this ever asks. */
const registry = "https://registry.npmjs.org";
const limits = { manifest: 512 * 1024, download: 2 * 1024 * 1024, unpacked: 10 * 1024 * 1024 };

/** What npm allows as a package's name, with or without a scope. */
const packageName = /^(?:@[a-z0-9][a-z0-9._-]{0,100}\/)?[a-z0-9][a-z0-9._-]{0,150}$/;

/** The package someone means, from its name, its page on npm or the command that installs it. */
export function packageFrom(typed: string): string {
  const name = typed
    .trim()
    .replace(/^(?:npm|pnpm|yarn)\s+(?:i|install|add)\s+/, "")
    .replace(/^(?:https?:\/\/)?(?:www\.)?npmjs\.com\/package\//, "")
    .replace(/[?#].*$/, "")
    .replace(/\/v\/[^/]*$/, "")
    .replace(/(?<=.)@[^/@]*$/, "")
    .replace(/\/$/, "");
  if (!packageName.test(name) || name.includes(".."))
    throw new ContentFlurryError("CF-PLG010", { name: typed.trim().slice(0, 100) || "That" });
  return name;
}

const cant = (name: string, reason: string) =>
  new ContentFlurryError("CF-PLG012", { name, reason });

/**
 * Fetches the newest version of a plugin from npm. Only its source is kept: nothing in the package
 * runs here, none of its dependencies is fetched, and what arrives has to match npm's checksum.
 */
export async function fetchPlugin(name: string, ask: typeof fetch): Promise<NpmPlugin> {
  const at = `${registry}/${name.replace("/", "%2f")}`;
  let manifest: Record<string, unknown> = {};
  try {
    const text = (await get(ask, `${at}/latest`, limits.manifest, name)).toString("utf8");
    manifest = (JSON.parse(text) ?? {}) as typeof manifest;
  } catch (err) {
    if (err instanceof ContentFlurryError) throw err;
  }
  const { version, dist } = manifest as {
    version?: unknown;
    dist?: { integrity?: unknown };
  };
  if (manifest.name !== name)
    throw new ContentFlurryError("CF-PLG011", {
      name,
      reason: "its answer wasn't about that package",
    });
  if (typeof version !== "string" || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version))
    throw cant(name, "its newest version isn't a finished one, like 1.2.0");
  const sha512 = / *sha512-([A-Za-z0-9+/=]{88})/.exec(String(dist?.integrity))?.[1];
  if (!sha512) throw cant(name, "npm gives no checksum to compare it with");

  const file = `${name.split("/").at(-1)}-${version}.tgz`;
  const packed = await get(ask, `${at}/-/${file}`, limits.download, name);
  if (createHash("sha512").update(packed).digest("base64") !== sha512)
    throw cant(name, "what arrived isn't what npm says it should be");

  let all: Map<string, Buffer>;
  try {
    all = readTar(gunzipSync(packed, { maxOutputLength: limits.unpacked }));
  } catch {
    throw cant(name, "its files can't be read");
  }
  const files: Record<string, string> = {};
  for (const [path, bytes] of all) {
    // npm puts everything under one folder, usually called "package".
    const inside = path.replace(/^[^/]+\//, "");
    if (isPluginSource(inside) && !inside.includes("node_modules/"))
      files[inside] = bytes.toString("utf8");
  }
  if (!files["plugin.ts"])
    throw cant(name, "it isn't a ContentFlurry plugin, because it has no plugin.ts");
  return {
    package: name,
    version,
    files,
    about: {
      publisher: short((manifest._npmUser as { name?: unknown } | undefined)?.name, 60),
      license: short(manifest.license, 60),
      repository: webAddress(manifest.repository),
      deprecated: short(manifest.deprecated, 300),
      releases: releasesIn(manifest.releases),
    },
  };
}

const short = (v: unknown, max: number) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

/** A package's `repository` as a page to open, when it's on the web. */
function webAddress(repository: unknown): string | null {
  const raw =
    typeof repository === "string" ? repository : (repository as { url?: unknown } | null)?.url;
  if (typeof raw !== "string" || raw.length > 300) return null;
  const plain = raw
    .replace(/^git\+/, "")
    .replace(/^github:/, "https://github.com/")
    .replace(/\.git$/, "");
  return /^https:\/\/[\w.-]+\/[\w./~-]*$/.test(plain) ? plain : null;
}

async function get(ask: typeof fetch, url: string, max: number, name: string): Promise<Buffer> {
  const no = (reason: string) => new ContentFlurryError("CF-PLG011", { name, reason });
  let res: Response;
  try {
    res = await ask(url, {
      headers: { "user-agent": "contentflurry" },
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw no("it couldn't be reached");
  }
  if (res.status === 404) throw no("there's no such package");
  if (!res.ok) throw no(`it answered with an error (${res.status})`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of res.body ?? []) {
      size += chunk.byteLength;
      if (size > max) throw cant(name, "it's too large for a plugin");
      chunks.push(chunk);
    }
  } catch (err) {
    throw err instanceof ContentFlurryError ? err : no("the download stopped halfway");
  }
  return Buffer.concat(chunks);
}
