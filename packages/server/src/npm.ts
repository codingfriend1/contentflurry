import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import {
  ContentFlurryError,
  type ErrorCode,
  type NpmPlugin,
  releasesIn,
} from "@contentflurry/core";
import { readTar } from "./tar.ts";

/** The only place this ever asks. */
const registry = "https://registry.npmjs.org";
const maxManifest = 512 * 1024;

/** What npm allows as a package's name, with or without a scope. */
const packageName = /^(?:@[a-z0-9][a-z0-9._-]{0,100}\/)?[a-z0-9][a-z0-9._-]{0,150}$/;

/** What's being fetched: its limits, and the errors that talk about it. */
export interface PackageKind {
  what: "plugin" | "theme";
  download: number;
  unpacked: number;
  badName: ErrorCode;
  noAnswer: ErrorCode;
  unusable: ErrorCode;
}

export const pluginPackage: PackageKind = {
  what: "plugin",
  download: 2 * 1024 * 1024,
  unpacked: 10 * 1024 * 1024,
  badName: "CF-PLG010",
  noAnswer: "CF-PLG011",
  unusable: "CF-PLG012",
};

export const themePackage: PackageKind = {
  what: "theme",
  // Themes bring fonts and often pictures of themselves.
  download: 8 * 1024 * 1024,
  unpacked: 20 * 1024 * 1024,
  badName: "CF-THM007",
  noAnswer: "CF-THM008",
  unusable: "CF-THM009",
};

/** The package someone means, from its name, its page on npm or the command that installs it. */
export function packageFrom(typed: string, kind: PackageKind = pluginPackage): string {
  const name = typed
    .trim()
    .replace(/^(?:npm|pnpm|yarn)\s+(?:i|install|add)\s+/, "")
    .replace(/^(?:https?:\/\/)?(?:www\.)?npmjs\.com\/package\//, "")
    .replace(/[?#].*$/, "")
    .replace(/\/v\/[^/]*$/, "")
    .replace(/(?<=.)@[^/@]*$/, "")
    .replace(/\/$/, "");
  if (!packageName.test(name) || name.includes(".."))
    throw new ContentFlurryError(kind.badName, { name: typed.trim().slice(0, 100) || "That" });
  return name;
}

export interface NpmPackage {
  version: string;
  /** Every plain file in it, by path inside the package. */
  files: Map<string, Buffer>;
  about: NpmPlugin["about"];
  description: string | null;
}

/**
 * Fetches the newest version of a package from npm, into memory. Nothing in it runs here, none of
 * its dependencies is fetched, and what arrives has to match npm's checksum.
 */
export async function fetchPackage(
  name: string,
  ask: typeof fetch,
  kind: PackageKind,
): Promise<NpmPackage> {
  const cant = (reason: string) => new ContentFlurryError(kind.unusable, { name, reason });
  const get = (url: string, max: number) => download(ask, url, max, name, kind);
  const at = `${registry}/${name.replace("/", "%2f")}`;
  let manifest: Record<string, unknown> = {};
  try {
    const text = (await get(`${at}/latest`, maxManifest)).toString("utf8");
    manifest = (JSON.parse(text) ?? {}) as typeof manifest;
  } catch (err) {
    if (err instanceof ContentFlurryError) throw err;
  }
  const { version, dist } = manifest as {
    version?: unknown;
    dist?: { integrity?: unknown };
  };
  if (manifest.name !== name)
    throw new ContentFlurryError(kind.noAnswer, {
      name,
      reason: "its answer wasn't about that package",
    });
  if (typeof version !== "string" || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version))
    throw cant("its newest version isn't a finished one, like 1.2.0");
  const sha512 = / *sha512-([A-Za-z0-9+/=]{88})/.exec(String(dist?.integrity))?.[1];
  if (!sha512) throw cant("npm gives no checksum to compare it with");

  const file = `${name.split("/").at(-1)}-${version}.tgz`;
  const packed = await get(`${at}/-/${file}`, kind.download);
  if (createHash("sha512").update(packed).digest("base64") !== sha512)
    throw cant("what arrived isn't what npm says it should be");

  const files = new Map<string, Buffer>();
  try {
    const all = readTar(gunzipSync(packed, { maxOutputLength: kind.unpacked }));
    // npm puts everything under one folder, usually called "package".
    for (const [path, bytes] of all) files.set(path.replace(/^[^/]+\//, ""), bytes);
  } catch {
    throw cant("its files can't be read");
  }
  return {
    version,
    files,
    description: short(manifest.description, 300),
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

async function download(
  ask: typeof fetch,
  url: string,
  max: number,
  name: string,
  kind: PackageKind,
): Promise<Buffer> {
  const no = (reason: string) => new ContentFlurryError(kind.noAnswer, { name, reason });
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
      if (size > max)
        throw new ContentFlurryError(kind.unusable, {
          name,
          reason: `it's too large for a ${kind.what}`,
        });
      chunks.push(chunk);
    }
  } catch (err) {
    throw err instanceof ContentFlurryError ? err : no("the download stopped halfway");
  }
  return Buffer.concat(chunks);
}
