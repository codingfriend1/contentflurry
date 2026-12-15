import {
  type Broker,
  ContentFlurryError,
  errorFields,
  type Logger,
  olderThemeVersion,
  type Principal,
  parseThemeId,
  parseThemeReleases,
  type ThemeBase,
  type ThemeRelease,
  type ThemeVersion,
} from "@contentflurry/core";
import {
  compileTheme,
  isThemeSource,
  type LoadedTheme,
  originMarker,
  type Renderer,
  type RenderResult,
  readThemeFonts,
  readThemeSources,
  themeSourceLimits,
} from "@contentflurry/render";
import { mergeText } from "./merge.ts";

/**
 * Theme versions: an agent proposes changed theme files, the site checks they compile and render,
 * and the owner previews and switches to them in the admin. The theme folder stays the original,
 * so switching back to it (or to any earlier version) is the rollback.
 */
/** A theme the owner can switch to from the admin: the site's own, or one that ships with ContentFlurry. */
export interface GalleryEntry {
  id: string;
  name: string;
  blurb: string;
  folder: string;
}

/** A newer version of the theme in use, and whether the changes made to it here can come along. */
export interface ThemeUpdate {
  name: string;
  /** The version in use and the new one, when the theme says. */
  from: string | null;
  to: string | null;
  /** What's new since the version in use. */
  releases: ThemeRelease[];
  /** Whether the theme in use was changed here, by Claude. */
  changed: boolean;
  /** Files the new version and the changes made here both touched in the same places. */
  clashes: string[];
}

interface Update extends ThemeUpdate {
  active: ThemeVersion;
  /** The new version as it comes. */
  base: ThemeBase;
  /** The new version with the changes made here; files in `clashes` are left out. */
  merged: Record<string, string>;
}

type Files = Record<string, string>;

export class SiteThemes {
  private readonly broker: Broker;
  private renderer: Renderer | undefined;
  private readonly folder: string;
  private readonly fonts: Record<string, Buffer>;
  private readonly log: Logger;
  private readonly entries: GalleryEntry[];
  private readonly original: { id: string; name: string; blurb: string };

  constructor(options: {
    broker: Broker;
    folder: string;
    log: Logger;
    gallery?: GalleryEntry[];
  }) {
    this.broker = options.broker;
    this.folder = options.folder;
    const gallery = options.gallery ?? [];
    this.entries = gallery.filter((e) => e.folder !== options.folder);
    const same = gallery.find((e) => e.folder === options.folder);
    this.original = same
      ? { id: same.id, name: same.name, blurb: same.blurb }
      : {
          id: "original",
          name: "Your site's own theme",
          blurb: "The theme in your site folder, made for this site.",
        };
    // Fonts come from folders, not versions, so every theme on offer brings its own.
    this.fonts = Object.assign(
      {},
      ...this.entries.map((e) => readThemeFonts(e.folder)),
      readThemeFonts(options.folder),
    );
    this.log = options.log;
  }

  private entry(id: string): GalleryEntry {
    const found = this.entries.find((e) => e.id === id);
    if (!found) throw new ContentFlurryError("CF-THM004", { theme: id });
    return found;
  }

  /**
   * The themes the owner can switch to: the site's original first, then the built-in ones. The one
   * in use is marked; when the site runs a version Claude changed, none is.
   */
  gallery(p: Principal): (Omit<GalleryEntry, "folder"> & { inUse: boolean; settingsId: string })[] {
    this.broker.themeVersions(p);
    const active = this.broker.activeTheme();
    // A theme nobody changed stays "in use" when ContentFlurry brings a newer version of it.
    const unchanged = (id: string, name: string) =>
      active?.base
        ? active.base.theme === id && sameFiles(active.files, active.base.files)
        : active?.note === `Switched to ${name}`;
    return [
      {
        ...this.original,
        id: "original",
        inUse: !active || unchanged(this.original.id, this.original.name),
        settingsId: parseThemeId(readThemeSources(this.folder)["theme.json"]),
      },
      ...this.entries.map(({ id, name, blurb, folder }) => ({
        id,
        name,
        blurb,
        inUse:
          unchanged(id, name) ||
          (active !== null && sameFiles(active.files, readThemeSources(folder))),
        settingsId: parseThemeId(readThemeSources(folder)["theme.json"]),
      })),
    ];
  }

  /** Switch the site to a theme from the gallery. Kept as a version, so switching back is one click. */
  async switchTo(p: Principal, id: string): Promise<void> {
    if (id === "original") {
      this.broker.useTheme(p, null);
      return;
    }
    const e = this.entry(id);
    this.broker.confirmBefore(p, ["theme:activate"], "switch the site's theme");
    const files = readThemeSources(e.folder);
    const version = await this.store(p, files, `Switched to ${e.name}`, {
      base: { theme: e.id, files },
    });
    this.broker.useTheme(p, version.id);
  }

  /** The name and current files of a theme that came from a folder, by the id versions keep. */
  private source(theme: string): { name: string; files: Files } | null {
    if (theme === this.original.id)
      return { name: this.original.name, files: readThemeSources(this.folder) };
    const e = this.entries.find((x) => x.id === theme);
    return e ? { name: e.name, files: readThemeSources(e.folder) } : null;
  }

  /**
   * What a version was made from. Versions from before that was kept can still tell: one switched to
   * from the gallery is its own start, and later ones started from the last of those.
   */
  private baseOf(p: Principal, version: ThemeVersion): ThemeBase | null {
    if (version.base) return version.base;
    const id = parseThemeId(version.files["theme.json"]);
    for (const v of this.broker.themeVersions(p)) {
      if (v.id > version.id) continue;
      const e = this.entries.find((x) => v.note === `Switched to ${x.name}`);
      if (!e) continue;
      if (v.id !== version.id && e.id !== id) return null;
      return { theme: e.id, files: this.broker.themeVersion(p, v.id).files };
    }
    return null;
  }

  /** The newer version of the theme in use, or null when there's nothing to update. */
  update(p: Principal): ThemeUpdate | null {
    const found = this.findUpdate(p);
    if (!found) return null;
    const { name, from, to, releases, changed, clashes } = found;
    return { name, from, to, releases, changed, clashes };
  }

  private findUpdate(p: Principal): Update | null {
    this.broker.themeVersions(p);
    const active = this.broker.activeTheme();
    // Without a version the site uses the folder itself, which is always the newest.
    if (!active) return null;
    const old = this.baseOf(p, active);
    const id = parseThemeId(active.files["theme.json"]);
    const theme =
      old?.theme ??
      [this.original.id, ...this.entries.map((e) => e.id)].find(
        (t) => parseThemeId(this.source(t)?.files["theme.json"]) === id,
      );
    const now = theme ? this.source(theme) : null;
    if (!theme || !now || sameFiles(active.files, now.files)) return null;
    const before = parseThemeReleases((old?.files ?? active.files)["theme.json"]).version;
    const { version: to, releases } = parseThemeReleases(now.files["theme.json"]);
    // Without the files it started from, only a version number can say whether there's something new.
    if (old ? sameFiles(old.files, now.files) : !olderThemeVersion(before, to)) return null;
    if (olderThemeVersion(to, before)) return null;
    const { merged, clashes } = combine(old?.files ?? null, active.files, now.files);
    return {
      name: now.name,
      from: before,
      to,
      releases: releases.filter((r) => olderThemeVersion(before, r.version)),
      changed: !old || !sameFiles(active.files, old.files),
      clashes,
      active,
      base: { theme, files: now.files },
      merged,
    };
  }

  private needUpdate(p: Principal): Update {
    const found = this.findUpdate(p);
    if (!found) throw new ContentFlurryError("CF-THM006", {});
    return found;
  }

  /** The files an update would put live: with the changes made here, or (`plain`) as it comes. */
  private updated(p: Principal, plain: boolean): { update: Update; files: Files } {
    const update = this.needUpdate(p);
    if (plain) return { update, files: update.base.files };
    if (update.clashes.length)
      throw new ContentFlurryError("CF-THM005", { files: update.clashes.join(", ") });
    return { update, files: update.merged };
  }

  async previewUpdate(p: Principal, plain: boolean, path: string): Promise<RenderResult> {
    const { files } = this.updated(p, plain);
    return this.draw(files, path);
  }

  updateCss(p: Principal, plain: boolean): string {
    return this.updated(p, plain).files["styles.css"] ?? "";
  }

  /** Put the newer version live. The version in use until now is kept, so this can be undone. */
  async applyUpdate(p: Principal, plain: boolean): Promise<void> {
    const { update, files } = this.updated(p, plain);
    this.broker.confirmBefore(p, ["theme:activate"], "update the site's theme");
    const kept = update.changed ? `, ${plain ? "without" : "with"} Claude's changes` : "";
    const version = await this.store(
      p,
      files,
      `Updated ${update.name}${update.to ? ` to ${update.to}` : ""}${kept}`,
      { base: update.base, replaces: update.active.id },
    );
    this.broker.useTheme(p, version.id);
  }

  /** The new version's source as it comes, for Claude to combine with the changes made here. */
  newSources(p: Principal): Files {
    return this.needUpdate(p).base.files;
  }

  /** A page rendered with a gallery theme, before switching to it. */
  async previewEntry(p: Principal, id: string, path: string): Promise<RenderResult> {
    this.broker.themeVersions(p);
    const files =
      id === "original" ? readThemeSources(this.folder) : readThemeSources(this.entry(id).folder);
    return this.draw(files, path);
  }

  private async draw(files: Files, path: string): Promise<RenderResult> {
    const result = await this.attached.renderWithTheme(this.compile(files), path);
    return result.html ? { ...result, html: result.html.replaceAll(originMarker, "") } : result;
  }

  entryCss(p: Principal, id: string): string {
    this.broker.themeVersions(p);
    const folder = id === "original" ? this.folder : this.entry(id).folder;
    return readThemeSources(folder)["styles.css"] ?? "";
  }

  /** Connect the site's renderer, made with `live()`, so switching versions reaches it. */
  attach(renderer: Renderer): void {
    this.renderer = renderer;
    this.broker.onThemeChange(() => renderer.useTheme(this.live()));
  }

  private get attached(): Renderer {
    if (!this.renderer) throw new Error("SiteThemes used before attach()");
    return this.renderer;
  }

  /** The theme the site should serve: the owner's chosen version, or the folder if it can't be used. */
  live(): LoadedTheme {
    const version = this.broker.activeTheme();
    if (version) {
      try {
        return compileTheme(this.named(version), this.fonts);
      } catch (err) {
        this.log.error("Theme version could not be used; serving the original theme", {
          version: version.id,
          ...errorFields(err),
        });
      }
    }
    return compileTheme(readThemeSources(this.folder), this.fonts);
  }

  /**
   * A version's files, with its theme.json naming the gallery theme it came from when it doesn't
   * name itself (versions saved before themes had ids), so its settings stay its own.
   */
  private named(version: { files: Record<string, string>; note: string }): Record<string, string> {
    const json = version.files["theme.json"];
    if (!json || parseThemeId(json) !== "site") return version.files;
    const from = this.entries.find((e) => version.note === `Switched to ${e.name}`);
    if (!from) return version.files;
    try {
      const parsed = JSON.parse(json) as Record<string, unknown>;
      return { ...version.files, "theme.json": JSON.stringify({ id: from.id, ...parsed }) };
    } catch {
      return version.files;
    }
  }

  /** The source of the theme in use, by path. */
  sources(): Record<string, string> {
    return this.broker.activeTheme()?.files ?? readThemeSources(this.folder);
  }

  /**
   * Store changed files (null deletes one) as a new version, on top of the theme in use. Refuses a
   * theme that doesn't compile or can't render the home page, so the owner only reviews working ones.
   * With `update`, the changes go on top of the newer version combined with what was changed here,
   * and have to settle every file that clashes.
   */
  async propose(
    p: Principal,
    changes: Record<string, string | null>,
    note: string,
    update = false,
  ): Promise<{ id: string }> {
    const next = update ? this.needUpdate(p) : null;
    const open = next?.clashes.filter((path) => !Object.hasOwn(changes, path)) ?? [];
    if (open.length) throw new ContentFlurryError("CF-THM005", { files: open.join(", ") });
    const files = { ...(next?.merged ?? this.sources()) };
    for (const [path, text] of Object.entries(changes)) {
      if (!isThemeSource(path)) throw new ContentFlurryError("CF-THM001", { path });
      if (text === null) delete files[path];
      else files[path] = text;
    }
    const active = this.broker.activeTheme();
    const base = next
      ? next.base
      : active
        ? this.baseOf(p, active)
        : { theme: this.original.id, files: readThemeSources(this.folder) };
    return this.store(p, files, note, {
      base: base ?? undefined,
      replaces: next?.active.id,
    });
  }

  private compile(files: Files): LoadedTheme {
    try {
      return compileTheme(files, this.fonts);
    } catch (err) {
      throw new ContentFlurryError("CF-THM003", {
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async store(
    p: Principal,
    files: Record<string, string>,
    note: string,
    from: { base?: ThemeBase | undefined; replaces?: string | undefined } = {},
  ): Promise<{ id: string }> {
    const bytes = Object.values(files).reduce((n, t) => n + Buffer.byteLength(t), 0);
    const count = Object.keys(files).length;
    if (count > themeSourceLimits.files || bytes > themeSourceLimits.bytes) {
      throw new ContentFlurryError("CF-THM002", {
        detail: `${count} files, ${bytes} bytes`,
        ...themeSourceLimits,
      });
    }
    const theme = this.compile(files);
    const check = await this.attached.renderWithTheme(theme, "/");
    if (check.status >= 500) {
      throw new ContentFlurryError("CF-THM003", {
        reason: check.error ?? "the home page failed to render",
      });
    }
    return { id: this.broker.proposeTheme(p, files, note, from).id };
  }

  /** A page rendered with a version that may not be live, for the owner to look at before switching. */
  async preview(p: Principal, id: string, path: string): Promise<RenderResult> {
    return this.draw(this.broker.themeVersion(p, id).files, path);
  }

  css(p: Principal, id: string): string {
    return this.broker.themeVersion(p, id).files["styles.css"] ?? "";
  }
}

const sameFiles = (a: Files, b: Files) =>
  JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

/** The new files with the changes made here. Without `old`, any file that differs is a clash. */
function combine(
  old: Files | null,
  mine: Files,
  theirs: Files,
): { merged: Files; clashes: string[] } {
  const merged: Files = {};
  const clashes: string[] = [];
  for (const path of [...new Set([...Object.keys(mine), ...Object.keys(theirs)])].sort()) {
    const [was, ours, next] = [old?.[path], mine[path], theirs[path]];
    let text: string | null | undefined;
    if (ours === next) text = ours;
    else if (!old) text = ours === undefined ? next : next === undefined ? ours : null;
    else if (next === was) text = ours;
    else if (ours === was) text = next;
    else if (was === undefined || ours === undefined || next === undefined) text = null;
    else text = mergeText(was, ours, next);
    if (text && path.endsWith(".json") && !isJson(text)) text = null;
    if (text === null) clashes.push(path);
    else if (text !== undefined) merged[path] = text;
  }
  return { merged, clashes };
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

const sortKeys = (o: Record<string, string>) =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
