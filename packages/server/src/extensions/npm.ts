import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import {
  ContentFlurryError,
  type ExtensionKind,
  type NpmPackage,
  releasesIn,
} from "@contentflurry/core";
import { isPluginSource, pluginStart } from "@contentflurry/plugins";
import { isThemeSource, maxFontBytes } from "@contentflurry/render";
import type { Files } from "./merge.ts";
import { type NpmKeys, npmSigned } from "./npm-signature.ts";
import { readTar } from "./tar.ts";

/** The only place this ever asks. */
const registry = "https://registry.npmjs.org";
const maxManifest = 512 * 1024;

/** What npm allows as a package's name, with or without a scope. */
const packageName = /^(?:@[a-z0-9][a-z0-9._-]{0,100}\/)?[a-z0-9][a-z0-9._-]{0,150}$/;

/** The largest download, and the largest it may be once it's unpacked. Themes bring fonts and pictures. */
const limits: Record<ExtensionKind, { download: number; unpacked: number }> = {
  plugin: { download: 2 * 1024 * 1024, unpacked: 10 * 1024 * 1024 },
  theme: { download: 8 * 1024 * 1024, unpacked: 20 * 1024 * 1024 },
};
const maxFonts = 12;

/** The package someone means, from its name, its page on npm or the command that installs it. */
export function packageFrom(typed: string, kind: ExtensionKind): string {
  const name = typed
    .trim()
    .replace(/^(?:npm|pnpm|yarn)\s+(?:i|install|add)\s+/, "")
    .replace(/^(?:https?:\/\/)?(?:www\.)?npmjs\.com\/package\//, "")
    .replace(/[?#].*$/, "")
    .replace(/\/v\/[^/]*$/, "")
    .replace(/(?<=.)@[^/@]*$/, "")
    .replace(/\/$/, "");
  if (!packageName.test(name) || name.includes(".."))
    throw new ContentFlurryError("CF-EXT001", {
      name: typed.trim().slice(0, 100) || "That",
      what: kind,
    });
  return name;
}

/**
 * Fetches the newest version of a theme or plugin from npm, into memory. Nothing in it runs here,
 * none of its dependencies is fetched, and what arrives has to match the checksum that npm signed.
 * Only its source is kept, and a theme's fonts.
 */
export async function fetchPackage(
  kind: ExtensionKind,
  name: string,
  ask: typeof fetch,
  keys?: NpmKeys,
): Promise<NpmPackage> {
  const cant = (reason: string) =>
    new ContentFlurryError("CF-EXT003", { name, reason, what: kind });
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
    dist?: { integrity?: unknown; signatures?: unknown };
  };
  if (manifest.name !== name)
    throw new ContentFlurryError("CF-EXT002", {
      name,
      reason: "its answer wasn't about that package",
    });
  if (typeof version !== "string" || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version))
    throw cant("its newest version isn't a finished one, like 1.2.0");
  const integrity = String(dist?.integrity);
  const sha512 = /^sha512-([A-Za-z0-9+/=]{88})$/.exec(integrity)?.[1];
  if (!sha512) throw cant("npm gives no checksum to compare it with");
  const signed = npmSigned({ name, version, integrity, signatures: dist?.signatures }, keys);
  if (signed === "no")
    throw cant("npm's signature on it is missing or wrong, so someone may have changed it");
  if (signed === "new key")
    throw cant(
      "it's signed with a key this version of ContentFlurry doesn't know. If npm has a new key, a newer ContentFlurry knows it",
    );

  const file = `${name.split("/").at(-1)}-${version}.tgz`;
  const packed = await get(`${at}/-/${file}`, limits[kind].download);
  if (createHash("sha512").update(packed).digest("base64") !== sha512)
    throw cant("what arrived isn't what npm says it should be");

  const inside = new Map<string, Buffer>();
  try {
    const all = readTar(gunzipSync(packed, { maxOutputLength: limits[kind].unpacked }));
    // npm puts everything under one folder, usually called "package".
    for (const [path, bytes] of all) inside.set(path.replace(/^[^/]+\//, ""), bytes);
  } catch {
    throw cant("its files can't be read");
  }
  return {
    package: name,
    version,
    ...(kind === "theme" ? themeIn(inside, cant) : { files: pluginIn(inside, cant), fonts: {} }),
    about: {
      description: short(manifest.description, 300),
      publisher: short((manifest._npmUser as { name?: unknown } | undefined)?.name, 60),
      license: short(manifest.license, 60),
      repository: webAddress(manifest.repository),
      deprecated: short(manifest.deprecated, 300),
      releases: releasesIn(manifest.releases),
    },
  };
}

type Cant = (reason: string) => ContentFlurryError;

const sourceIn = (inside: Map<string, Buffer>, isSource: (path: string) => boolean): Files =>
  Object.fromEntries(
    [...inside]
      .filter(([path]) => isSource(path) && !path.includes("node_modules/"))
      .map(([path, bytes]) => [path, bytes.toString("utf8")]),
  );

function pluginIn(inside: Map<string, Buffer>, cant: Cant): Files {
  const files = sourceIn(inside, isPluginSource);
  if (!pluginStart(files))
    throw cant("it isn't a ContentFlurry plugin, because it has no plugin.ts or plugin.tsx");
  return files;
}

function themeIn(inside: Map<string, Buffer>, cant: Cant): { files: Files; fonts: Files } {
  const files = sourceIn(inside, isThemeSource);
  const fonts: Files = {};
  for (const [path, bytes] of inside) {
    const font = /^fonts\/([\w.-]+\.woff2)$/.exec(path)?.[1];
    if (!font) continue;
    if (bytes.toString("latin1", 0, 4) !== "wOF2") throw cant(`its font ${font} isn't a font`);
    if (bytes.byteLength > maxFontBytes) throw cant(`its font ${font} is larger than 512 KB`);
    fonts[font] = bytes.toString("base64");
  }
  if (Object.keys(fonts).length > maxFonts) throw cant(`it has more than ${maxFonts} fonts`);
  for (const path of ["index.tsx", "theme.json"])
    if (!files[path]) throw cant(`it isn't a ContentFlurry theme, because it has no ${path}`);
  return { files, fonts };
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
  kind: ExtensionKind,
): Promise<Buffer> {
  const no = (reason: string) => new ContentFlurryError("CF-EXT002", { name, reason });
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
        throw new ContentFlurryError("CF-EXT003", {
          name,
          reason: `it's too large for a ${kind}`,
          what: kind,
        });
      chunks.push(chunk);
    }
  } catch (err) {
    throw err instanceof ContentFlurryError ? err : no("the download stopped halfway");
  }
  return Buffer.concat(chunks);
}
