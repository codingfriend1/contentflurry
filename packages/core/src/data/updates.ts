import { releasesIn, type ThemeRelease } from "../content/design.ts";

/** A version of ContentFlurry on npm, as its package describes itself. */
export interface NewRelease {
  version: string;
  /** What changed in each version, newest first. */
  releases: (ThemeRelease & { security: boolean })[];
  /** The oldest Node.js it runs on, when it says. */
  node: string | null;
}

/** A version of a package on npm. */
export interface PackageVersion {
  package: string;
  version: string;
}

/** A theme or plugin on npm, as the site saw it when someone looked. */
export interface NpmPackage extends PackageVersion {
  /** Its source, by path. Nothing else in the package is kept, except a theme's fonts. */
  files: Record<string, string>;
  /** A theme's web fonts as base64, by file name. */
  fonts: Record<string, string>;
  /** What its publisher says about it. */
  about: {
    description: string | null;
    publisher: string | null;
    license: string | null;
    repository: string | null;
    /** Why people shouldn't use it any more, when its publisher says so. */
    deprecated: string | null;
    releases: NewRelease["releases"];
  };
}

/** A newer version of the theme or a plugin in use, and whether the changes made to it here can come along. */
export interface ExtensionUpdate {
  label: string;
  /** The version in use and the new one, when it says. */
  from: string | null;
  to: string | null;
  /** What's new since the version in use. */
  releases: ThemeRelease[];
  /** Whether the one in use was changed here, by Claude. */
  changed: boolean;
  /** Files the new version and the changes made here both touched in the same places. */
  clashes: string[];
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
