import { releasesIn, type ThemeRelease } from "../content/design.ts";

/** A version of ContentFlurry on npm, as its package describes itself. */
export interface NewRelease {
  version: string;
  /** What changed in each version, newest first. */
  releases: (ThemeRelease & { security: boolean })[];
  /** The oldest Node.js it runs on, when it says. */
  node: string | null;
}

/** The newest version of a plugin on npm, as the site last saw it. */
export interface NpmPlugin {
  package: string;
  version: string;
  /** Its source, by path. Nothing else in the package is kept. */
  files: Record<string, string>;
  /** What its publisher says about it. */
  about: {
    publisher: string | null;
    license: string | null;
    repository: string | null;
    /** Why people shouldn't use it any more, when its publisher says so. */
    deprecated: string | null;
    releases: NewRelease["releases"];
  };
}

/** A version of a theme on npm, as the site saw it when someone looked. */
export interface NpmTheme extends NpmPlugin {
  /** Its web fonts as base64, by file name. */
  fonts: Record<string, string>;
  about: NpmPlugin["about"] & { description: string | null };
}

/** The npm package a plugin or theme version came from. */
export interface PluginSource {
  package: string;
  version: string;
}

/** What the site knows about newer versions. */
export interface UpdateCheck {
  /** Whether to look once a day. Null until someone has chosen. */
  wanted: boolean | null;
  checkedAt: string | null;
  latest: NewRelease | null;
  /** Why the last look didn't work, or null when it did. */
  problem: string | null;
}

/** Reads a package's description from npm. Null when it isn't one; everything else in it is ignored. */
export function readNewRelease(manifest: unknown): NewRelease | null {
  const m = manifest as {
    name?: unknown;
    version?: unknown;
    releases?: unknown;
    engines?: { node?: unknown };
  } | null;
  if (typeof m !== "object" || m?.name !== "contentflurry") return null;
  // Finished versions only: 0.5.0, never 0.5.0-beta.1.
  if (typeof m.version !== "string" || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(m.version)) return null;
  const node =
    typeof m.engines?.node === "string"
      ? /^>=\s*(\d{1,3}(?:\.\d{1,3}){0,2})$/.exec(m.engines.node)?.[1]
      : null;
  return { version: m.version, releases: releasesIn(m.releases), node: node ?? null };
}
