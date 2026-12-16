import {
  type Broker,
  ContentFlurryError,
  errorFields,
  isContentFlurryError,
  type Logger,
  type NpmTheme,
  olderVersion,
  type PluginSource,
  type Principal,
  parseThemeAbout,
  parseThemeId,
  parseThemeReleases,
  type ThemeBase,
  type ThemeRelease,
  type ThemeVersion,
} from "@contentflurry/core";
import {
  compileTheme,
  focusCss,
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
import { packageFrom, themePackage } from "./npm.ts";
import { fetchTheme } from "./npm-themes.ts";

/** A theme on npm as the site last saw it, for the owner to look at before using it. */
export interface NpmThemeOffer {
  package: string;
  version: string;
  name: string;
  description: string;
  about: NpmTheme["about"];
  /** It's the theme the site uses now, in this version or another. */
  inUse: boolean;
  /** Why this site can't use it, if it can't. */
  problem: string | null;
}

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
  source: PluginSource | undefined;
  /** The new version as it comes. */
  base: ThemeBase;
  /** The new version with the changes made here; files in `clashes` are left out. */
  merged: Record<string, string>;
}

type Files = Record<string, string>;

/** A theme on offer, whether it comes from a folder or from npm. */
interface Offered {
  id: string;
  name: string;
  blurb: string;
  files: () => Files;
  source?: PluginSource;
}

const nameOf = (t: { package: string; files: Files }) =>
  parseThemeAbout(t.files["theme.json"]).name ?? t.package;

const fromNpm = (t: NpmTheme): Offered => ({
  id: parseThemeId(t.files["theme.json"]),
  name: nameOf(t),
  blurb: parseThemeAbout(t.files["theme.json"]).description ?? t.about.description ?? "",
  files: () => t.files,
  source: { package: t.package, version: t.version },
});

export class SiteThemes {
  private readonly broker: Broker;
  private renderer: Renderer | undefined;
  private readonly folder: string;
  private readonly fonts: Record<string, Buffer>;
  private readonly log: Logger;
  private readonly builtIn: Offered[];
  private readonly npm: typeof fetch | null;
  private readonly original: { id: string; name: string; blurb: string };

  constructor(options: {
    broker: Broker;
    folder: string;
    log: Logger;
    gallery?: GalleryEntry[];
    /** How to reach npm. Without it, looking for themes there isn't offered. */
    npm?: typeof fetch;
  }) {
    this.broker = options.broker;
    this.folder = options.folder;
    const gallery = options.gallery ?? [];
    this.npm = options.npm ?? null;
    const others = gallery.filter((e) => e.folder !== options.folder);
    this.builtIn = others.map(({ folder, ...e }) => ({
      ...e,
      files: () => readThemeSources(folder),
    }));
    const same = gallery.find((e) => e.folder === options.folder);
    this.original = same
      ? { id: same.id, name: same.name, blurb: same.blurb }
      : {
          id: "original",
          name: "Your site's own theme",
          blurb: "The theme in your site folder, made for this site.",
        };
    // These fonts come from folders, not versions, so every built-in theme brings its own.
    this.fonts = Object.assign(
      {},
      ...others.map((e) => readThemeFonts(e.folder)),
      readThemeFonts(options.folder),
    );
    this.log = options.log;
  }

  /** The themes that come with ContentFlurry, then the ones this site has from npm. */
  private get entries(): Offered[] {
    return [...this.builtIn, ...this.broker.npmThemes().map(fromNpm)];
  }

  /** A theme's own fonts: the package's for one from npm, else the folders'. */
  private fontsOf(source: PluginSource | null | undefined): Record<string, Buffer> {
    if (!source) return this.fonts;
    const fonts = this.broker.npmTheme(source.package, source.version)?.fonts ?? {};
    return Object.fromEntries(
      Object.entries(fonts).map(([name, text]) => [name, Buffer.from(text, "base64")]),
    );
  }

  private entry(id: string): Offered {
    const found = this.entries.find((e) => e.id === id);
    if (!found) throw new ContentFlurryError("CF-THM004", { theme: id });
    return found;
  }

  /**
   * The themes the owner can switch to: the site's original first, then the built-in ones. The one
   * in use is marked; when the site runs a version Claude changed, none is.
   */
  gallery(p: Principal): (Omit<GalleryEntry, "folder"> & {
    inUse: boolean;
    settingsId: string;
    npm?: PluginSource;
  })[] {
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
      ...this.entries.map(({ id, name, blurb, files, source }) => ({
        id,
        name,
        blurb,
        inUse: unchanged(id, name) || (active !== null && sameFiles(active.files, files())),
        settingsId: parseThemeId(files()["theme.json"]),
        ...(source ? { npm: source } : {}),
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
    await this.use(p, e);
  }

  private async use(p: Principal, e: Offered): Promise<void> {
    this.broker.confirmBefore(p, ["theme:activate"], "switch the site's theme");
    if (e.source) this.broker.mayUseNpmTheme(p, e.source);
    const files = e.files();
    const version = await this.store(p, files, `Switched to ${e.name}`, {
      base: { theme: e.id, files },
      source: e.source,
    });
    this.broker.useTheme(p, version.id);
  }

  /** Whether this site can look for themes on npm. */
  get offersNpm(): boolean {
    return this.npm !== null;
  }

  /** Ask npm for a theme by its package's name, and keep the answer. */
  async look(p: Principal, typed: string): Promise<PluginSource> {
    this.broker.mayLookForThemes(p);
    return this.fetch(packageFrom(typed, themePackage));
  }

  private async fetch(name: string): Promise<PluginSource> {
    if (!this.npm) throw new ContentFlurryError("CF-THM004", { theme: name });
    const found = await fetchTheme(name, this.npm);
    await this.check(found);
    this.broker.keepNpmTheme(found);
    return { package: found.package, version: found.version };
  }

  /** Refuse a theme that couldn't be used, in words for someone who didn't write it. */
  private async check(found: NpmTheme): Promise<void> {
    const cant = (reason: string) =>
      new ContentFlurryError("CF-THM009", { name: found.package, reason });
    const json = found.files["theme.json"];
    const id = parseThemeId(json);
    if (id === "site") throw cant("its theme.json doesn't give it an id of its own");
    // Its settings are kept under its id, so a new one would lose what the owner chose.
    const had = this.broker.npmThemes().find((t) => t.package === found.package);
    const hadId = had && parseThemeId(had.files["theme.json"]);
    if (hadId && hadId !== id)
      throw cant(
        `its id changed from “${hadId}” to “${id}”, so your settings for it would be lost`,
      );
    const { version } = parseThemeReleases(json);
    if (version !== found.version)
      throw cant(
        `npm calls it version ${found.version}, but the theme ${version ? `says it's ${version}` : "doesn't say which version it is"}`,
      );
    if (tooLarge(found.files)) throw cant("it's too large for a theme");
    let problem: string | undefined;
    try {
      const result = await this.attached.renderWithTheme(compileTheme(found.files), "/");
      if (result.status >= 500) problem = result.error ?? "the home page failed to render";
    } catch (err) {
      problem = isContentFlurryError(err) || err instanceof Error ? err.message : String(err);
    }
    if (problem) throw cant(`it can't show your home page. ${problem.replace(/\.$/, "")}`);
  }

  private fromNpm(name: string, version: string): NpmTheme {
    const found = this.broker.npmTheme(name, version);
    if (!found) throw new ContentFlurryError("CF-THM010", { name });
    return found;
  }

  /** A theme someone looked up. Null when nobody did, or a while ago. */
  npmOffer(p: Principal, name: string, version: string): NpmThemeOffer | null {
    this.broker.mayLookForThemes(p);
    const found = this.broker.npmTheme(name, version);
    if (!found) return null;
    const { id, name: called, blurb } = fromNpm(found);
    const taken =
      id === "original" || id === parseThemeId(readThemeSources(this.folder)["theme.json"])
        ? this.original.name
        : this.entries.find((e) => e.id === id && e.source?.package !== name)?.name;
    return {
      package: found.package,
      version: found.version,
      name: called,
      description: blurb,
      about: found.about,
      inUse: this.broker.activeTheme()?.source?.package === name,
      problem: taken ? `it has the same id, “${id}”, as ${taken}, which your site has` : null,
    };
  }

  /** Switch to the theme that was shown. It stays on the Theme page afterwards. */
  async useFromNpm(p: Principal, name: string, version: string): Promise<void> {
    const offer = this.npmOffer(p, name, version);
    if (!offer) throw new ContentFlurryError("CF-THM010", { name });
    if (offer.problem)
      throw new ContentFlurryError("CF-THM009", { name: offer.name, reason: offer.problem });
    await this.use(p, fromNpm(this.fromNpm(name, version)));
  }

  async previewNpm(
    p: Principal,
    name: string,
    version: string,
    path: string,
  ): Promise<RenderResult> {
    this.broker.mayLookForThemes(p);
    const { files } = this.fromNpm(name, version);
    return this.draw(files, path, { package: name, version });
  }

  npmCss(p: Principal, name: string, version: string): string {
    this.broker.mayLookForThemes(p);
    const { files } = this.fromNpm(name, version);
    return previewCss(files["styles.css"] ?? "", { package: name, version });
  }

  removeNpm(p: Principal, name: string): void {
    this.broker.removeNpmTheme(p, name);
  }

  /** Ask npm for a newer version of the theme in use now. */
  async checkNpm(p: Principal): Promise<void> {
    this.broker.mayLookForThemes(p);
    const source = this.broker.activeTheme()?.source;
    if (source) await this.fetch(source.package);
  }

  /** The same, for the daily look the owner turned on (D-098). */
  async checkNpmDaily(): Promise<void> {
    const source = this.broker.activeTheme()?.source;
    if (!this.npm || !source) return;
    try {
      await this.fetch(source.package);
    } catch (err) {
      this.log.warn("Couldn't check the theme for a new version", {
        package: source.package,
        ...errorFields(err),
      });
    }
  }

  /** A font for a preview: the theme on show may not be the one whose fonts visitors get. */
  previewFont(p: Principal, from: string, name: string): Buffer | undefined {
    this.broker.themeVersions(p);
    const at = from.lastIndexOf("@");
    const fonts = this.fontsOf(
      at > 0 ? { package: from.slice(0, at), version: from.slice(at + 1) } : null,
    );
    return Object.hasOwn(fonts, name) ? fonts[name] : undefined;
  }

  /** The name and current files of a theme that came from a folder, by the id versions keep. */
  private source(theme: string): { name: string; files: Files } | null {
    if (theme === this.original.id)
      return { name: this.original.name, files: readThemeSources(this.folder) };
    const e = this.entries.find((x) => x.id === theme);
    return e ? { name: e.name, files: e.files() } : null;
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
    // One from npm is compared with what npm had when someone last looked.
    const latest = active.source ? this.broker.npmTheme(active.source.package) : null;
    const now = active.source
      ? latest && { name: nameOf(latest), files: latest.files }
      : theme
        ? this.source(theme)
        : null;
    if (!theme || !now || sameFiles(active.files, now.files)) return null;
    const before = parseThemeReleases((old?.files ?? active.files)["theme.json"]).version;
    const { version: to, releases } = parseThemeReleases(now.files["theme.json"]);
    // Without the files it started from, only a version number can say whether there's something new.
    if (old ? sameFiles(old.files, now.files) : !olderVersion(before, to)) return null;
    if (olderVersion(to, before)) return null;
    const { merged, clashes } = combine(old?.files ?? null, active.files, now.files);
    return {
      name: now.name,
      from: before,
      to,
      releases: releases.filter((r) => olderVersion(before, r.version)),
      changed: !old || !sameFiles(active.files, old.files),
      clashes,
      active,
      source: latest ? { package: latest.package, version: latest.version } : undefined,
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
    const { files, update } = this.updated(p, plain);
    return this.draw(files, path, update.source);
  }

  updateCss(p: Principal, plain: boolean): string {
    const { files, update } = this.updated(p, plain);
    return previewCss(files["styles.css"] ?? "", update.source);
  }

  /** Put the newer version live. The version in use until now is kept, so this can be undone. */
  async applyUpdate(p: Principal, plain: boolean, shown?: string): Promise<void> {
    const { update, files } = this.updated(p, plain);
    // npm may have had a newer one since the page was opened.
    if (shown !== undefined && shown !== (update.to ?? ""))
      throw new ContentFlurryError("CF-THM010", { name: update.name });
    this.broker.confirmBefore(p, ["theme:activate"], "update the site's theme");
    if (update.source) this.broker.mayUseNpmTheme(p, update.source);
    const kept = update.changed ? `, ${plain ? "without" : "with"} Claude's changes` : "";
    const version = await this.store(
      p,
      files,
      `Updated ${update.name}${update.to ? ` to ${update.to}` : ""}${kept}`,
      { base: update.base, replaces: update.active.id, source: update.source },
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
    if (id === "original") return this.draw(readThemeSources(this.folder), path, null);
    const e = this.entry(id);
    return this.draw(e.files(), path, e.source);
  }

  private async draw(
    files: Files,
    path: string,
    source: PluginSource | null | undefined,
  ): Promise<RenderResult> {
    const result = await this.attached.renderWithTheme(this.compile(files, source), path);
    return result.html
      ? { ...result, html: previewFonts(result.html.replaceAll(originMarker, ""), source) }
      : result;
  }

  entryCss(p: Principal, id: string): string {
    this.broker.themeVersions(p);
    const e = id === "original" ? null : this.entry(id);
    const files = e ? e.files() : readThemeSources(this.folder);
    return previewCss(files["styles.css"] ?? "", e?.source);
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
        return compileTheme(this.named(version), this.fontsOf(version.source));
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
    const from = this.builtIn.find((e) => version.note === `Switched to ${e.name}`);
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
      source: next ? next.source : (active?.source ?? undefined),
    });
  }

  private compile(files: Files, source: PluginSource | null | undefined): LoadedTheme {
    try {
      return compileTheme(files, this.fontsOf(source));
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
    from: {
      base?: ThemeBase | undefined;
      replaces?: string | undefined;
      source?: PluginSource | undefined;
    } = {},
  ): Promise<{ id: string }> {
    if (tooLarge(files)) {
      throw new ContentFlurryError("CF-THM002", {
        detail: `${Object.keys(files).length} files, ${sizeOf(files)} bytes`,
        ...themeSourceLimits,
      });
    }
    const theme = this.compile(files, from.source);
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
    const { files, source } = this.broker.themeVersion(p, id);
    return this.draw(files, path, source);
  }

  css(p: Principal, id: string): string {
    const { files, source } = this.broker.themeVersion(p, id);
    return previewCss(files["styles.css"] ?? "", source);
  }
}

const sizeOf = (files: Files) =>
  Object.values(files).reduce((n, text) => n + Buffer.byteLength(text), 0);

const tooLarge = (files: Files) =>
  Object.keys(files).length > themeSourceLimits.files || sizeOf(files) > themeSourceLimits.bytes;

/** Points a preview at the fonts of the theme it shows, which may not be the one visitors get. */
const previewFonts = (text: string, source: PluginSource | null | undefined) =>
  text.replaceAll(
    "/_theme/fonts/",
    `/admin/theme/fonts/${source ? encodeURIComponent(`${source.package}@${source.version}`) : "site"}/`,
  );

const previewCss = (css: string, source: PluginSource | null | undefined) =>
  previewFonts(css + focusCss, source);

export const sameFiles = (a: Files, b: Files) =>
  JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

/** The new files with the changes made here. Without `old`, any file that differs is a clash. */
export function combine(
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
