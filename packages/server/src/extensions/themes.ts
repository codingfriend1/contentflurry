import {
  ContentFlurryError,
  type ExtensionBase,
  type ExtensionVersion,
  errorFields,
  existing,
  isContentFlurryError,
  type NewVersion,
  type NpmPackage,
  type PackageVersion,
  type Principal,
  parseThemeAbout,
  parseThemeId,
  parseThemeReleases,
  siteTheme,
  themeIdProblem,
} from "@contentflurry/core";
import {
  addedCss,
  compileTheme,
  extendsTheme,
  extendTheme,
  isThemeSource,
  type LoadedTheme,
  originMarker,
  type Renderer,
  type RenderResult,
  readThemeFonts,
  readThemeSources,
  themeSourceLimits,
} from "@contentflurry/render";
import { type Broken, type ExtensionOptions, type Newest, SiteExtensions } from "./extensions.ts";
import { type Files, sameFiles } from "./merge.ts";

/** A theme on npm as the site last saw it, for the owner to look at before using it. */
export interface NpmThemeOffer {
  package: string;
  version: string;
  name: string;
  description: string;
  about: NpmPackage["about"];
  /** It's the theme the site uses now, in this version or another. */
  inUse: boolean;
  /** Why this site can't use it, if it can't. */
  problem: string | null;
}

/** A theme the owner can switch to from the admin: the site's own, or one that ships with ContentFlurry. */
interface GalleryEntry {
  id: string;
  name: string;
  blurb: string;
  folder: string;
}

/** A theme on offer, whether it comes from a folder or from npm. */
interface Offered {
  id: string;
  name: string;
  blurb: string;
  files: () => Files;
  source?: PackageVersion;
}

const nameOf = (t: { package: string; files: Files }) =>
  parseThemeAbout(t.files["theme.json"]).name ?? t.package;

const fromNpm = (t: NpmPackage): Offered => ({
  id: parseThemeId(t.files["theme.json"]),
  name: nameOf(t),
  blurb: parseThemeAbout(t.files["theme.json"]).description ?? t.about.description ?? "",
  files: () => t.files,
  source: { package: t.package, version: t.version },
});

/**
 * The site's theme. An agent proposes changed files, the site checks they compile and render, and
 * the owner previews and switches to them in the admin. The theme folder stays the original, so
 * switching back to it (or to any earlier version) is the rollback.
 */
export class SiteThemes extends SiteExtensions {
  protected readonly limits = themeSourceLimits;
  private renderer: Renderer | undefined;
  private unusable: string | null = null;
  private readonly folder: string;
  private readonly fonts: Record<string, Buffer>;
  private readonly builtIn: Offered[];
  private readonly folderTheme: { id: string; name: string; blurb: string };

  constructor(options: ExtensionOptions & { folder: string; gallery?: GalleryEntry[] }) {
    super("theme", options);
    this.folder = options.folder;
    const gallery = options.gallery ?? [];
    const others = gallery.filter((e) => e.folder !== options.folder);
    this.builtIn = others.map(({ folder, ...e }) => ({
      ...e,
      files: () => readThemeSources(folder),
    }));
    const same = gallery.find((e) => e.folder === options.folder);
    this.folderTheme = same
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
  }

  /** The site's own theme, with what it takes from the one it builds on. */
  private ownFiles(): Files {
    const own = readThemeSources(this.folder);
    const name = extendsTheme(own);
    if (!name) return own;
    const base = this.builtIn.find((e) => e.id === name);
    if (!base)
      throw new ContentFlurryError("CF-THM013", {
        name,
        names: this.builtIn.map((e) => e.id).join(", "),
      });
    return extendTheme(base.files(), own);
  }

  private ownTheme(): LoadedTheme {
    const files = this.ownFiles();
    try {
      return compileTheme(files, this.fonts);
    } catch (err) {
      throw new ContentFlurryError("CF-THM016", {
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** The themes that come with ContentFlurry, then the ones this site has from npm. */
  private get entries(): Offered[] {
    return [...this.builtIn, ...this.broker.npm.themes().map(fromNpm)];
  }

  /** A theme's own fonts: the package's for one from npm, else the folders'. */
  private fontsOf(source: PackageVersion | null | undefined): Record<string, Buffer> {
    if (!source) return this.fonts;
    const fonts = this.broker.npm.get("theme", source.package, source.version)?.fonts ?? {};
    return Object.fromEntries(
      Object.entries(fonts).map(([name, text]) => [name, Buffer.from(text, "base64")]),
    );
  }

  private entry(id: string): Offered {
    const found = this.entries.find((e) => e.id === id);
    if (!found) throw this.none(id);
    return found;
  }

  /**
   * The themes the owner can switch to: the site's original first, then the built-in ones. The one
   * in use is marked; when the site runs a version Claude changed, none is.
   */
  gallery(p: Principal): (Omit<GalleryEntry, "folder"> & {
    inUse: boolean;
    settingsId: string;
    npm?: PackageVersion;
  })[] {
    this.broker.extensions.find(p, "theme");
    const active = this.broker.extensions.active("theme");
    // A theme nobody changed stays "in use" when ContentFlurry brings a newer version of it.
    const unchanged = (id: string) =>
      active?.base?.name === id && sameFiles(active.files, active.base.files);
    return [
      {
        ...this.folderTheme,
        id: "original",
        inUse: !active || unchanged(this.folderTheme.id),
        settingsId: parseThemeId(this.ownFiles()["theme.json"]),
      },
      ...this.entries.map(({ id, name, blurb, files, source }) => ({
        id,
        name,
        blurb,
        inUse: unchanged(id) || (active !== null && sameFiles(active.files, files())),
        settingsId: parseThemeId(files()["theme.json"]),
        ...(source ? { npm: source } : {}),
      })),
    ];
  }

  /** Switch the site to a theme from the gallery. Kept as a version, so switching back is one click. */
  async switchTo(p: Principal, id: string): Promise<void> {
    if (id === "original") {
      await this.broker.extensions.use(p, "theme", siteTheme, null);
      return;
    }
    await this.switch(p, this.entry(id));
  }

  private async switch(p: Principal, { id, name, files: read, source }: Offered): Promise<void> {
    const files = read();
    await this.use(p, {
      name: siteTheme,
      files,
      note: `Switched to ${name}`,
      base: { name: id, files },
      source,
    });
  }

  protected async checkPackage(found: NpmPackage): Promise<void> {
    const cant = (reason: string) => this.cant(found.package, reason);
    const json = found.files["theme.json"];
    const id = parseThemeId(json);
    const badId = themeIdProblem(json);
    if (badId) throw cant(badId);
    if (id === "site") throw cant("its theme.json doesn't give it an id of its own");
    // Its settings are kept under its id, so a new one would lose what the owner chose.
    const had = this.broker.npm.themes().find((t) => t.package === found.package);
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
    let problem: string | undefined;
    try {
      const result = await this.attached.renderWithTheme(compileTheme(found.files), "/");
      if (result.status >= 500) problem = result.error ?? "the home page failed to render";
    } catch (err) {
      problem = isContentFlurryError(err) || err instanceof Error ? err.message : String(err);
    }
    if (problem) throw cant(`it can't show your home page. ${problem.replace(/\.$/, "")}`);
  }

  private fromNpm(name: string, version: string): NpmPackage {
    const found = this.broker.npm.get("theme", name, version);
    if (!found) throw this.changed(name);
    return found;
  }

  /** A theme someone looked up. Null when nobody did, or a while ago. */
  npmOffer(p: Principal, name: string, version: string): NpmThemeOffer | null {
    this.broker.npm.checkMayLook(p, "theme");
    const found = this.broker.npm.get("theme", name, version);
    if (!found) return null;
    const { id, name: called, blurb } = fromNpm(found);
    const taken =
      id === "original" || id === parseThemeId(this.ownFiles()["theme.json"])
        ? this.folderTheme.name
        : this.entries.find((e) => e.id === id && e.source?.package !== name)?.name;
    return {
      package: found.package,
      version: found.version,
      name: called,
      description: blurb,
      about: found.about,
      inUse: this.broker.extensions.active("theme")?.source?.package === name,
      problem: taken ? `it has the same id, “${id}”, as ${taken}, which your site has` : null,
    };
  }

  /** Switch to the theme that was shown. It stays on the Theme page afterwards. */
  async useFromNpm(p: Principal, name: string, version: string): Promise<void> {
    const offer = this.npmOffer(p, name, version);
    if (!offer) throw this.changed(name);
    if (offer.problem) throw this.cant(offer.name, offer.problem);
    await this.switch(p, fromNpm(this.fromNpm(name, version)));
  }

  async previewNpm(
    p: Principal,
    name: string,
    version: string,
    path: string,
  ): Promise<RenderResult> {
    this.broker.npm.checkMayLook(p, "theme");
    const { files } = this.fromNpm(name, version);
    return this.draw(files, path, { package: name, version });
  }

  npmCss(p: Principal, name: string, version: string): string {
    this.broker.npm.checkMayLook(p, "theme");
    const { files } = this.fromNpm(name, version);
    return previewCss(files["styles.css"] ?? "", { package: name, version });
  }

  removeNpm(p: Principal, name: string): void {
    this.broker.npm.removeTheme(p, name);
  }

  /** A font for a preview: the theme on show may not be the one whose fonts visitors get. */
  previewFont(p: Principal, from: string, name: string): Buffer | undefined {
    this.broker.extensions.find(p, "theme");
    const at = from.lastIndexOf("@");
    const fonts = this.fontsOf(
      at > 0 ? { package: from.slice(0, at), version: from.slice(at + 1) } : null,
    );
    return Object.hasOwn(fonts, name) ? fonts[name] : undefined;
  }

  /** The name and current files of a theme that came from a folder, by the id versions keep. */
  private source(theme: string): { name: string; files: Files } | null {
    if (theme === this.folderTheme.id)
      return { name: this.folderTheme.name, files: this.ownFiles() };
    const e = this.entries.find((x) => x.id === theme);
    return e ? { name: e.name, files: e.files() } : null;
  }

  protected newest({ base, source }: ExtensionVersion & { base: ExtensionBase }): Newest | null {
    // One from npm is compared with what npm had when someone last looked.
    const found = source ? this.broker.npm.get("theme", source.package) : null;
    const now = source
      ? found && { name: nameOf(found), files: found.files }
      : this.source(base.name);
    return (
      now && {
        label: now.name,
        files: now.files,
        releases: parseThemeReleases(now.files["theme.json"]).releases,
        source: found && { package: found.package, version: found.version },
      }
    );
  }

  protected versionIn = (files: Files) => parseThemeReleases(files["theme.json"]).version;
  protected isSource = isThemeSource;
  protected original(): ExtensionBase {
    return { name: this.folderTheme.id, files: this.ownFiles() };
  }

  async previewUpdate(p: Principal, plain: boolean, path: string): Promise<RenderResult> {
    const { files, update } = this.updated(p, siteTheme, plain);
    return this.draw(files, path, update.source);
  }

  updateCss(p: Principal, plain: boolean): string {
    const { files, update } = this.updated(p, siteTheme, plain);
    return previewCss(files["styles.css"] ?? "", update.source);
  }

  /** A page rendered with a gallery theme, before switching to it. */
  async previewEntry(p: Principal, id: string, path: string): Promise<RenderResult> {
    this.broker.extensions.find(p, "theme");
    if (id === "original") return this.draw(this.ownFiles(), path, null);
    const e = this.entry(id);
    return this.draw(e.files(), path, e.source);
  }

  private async draw(
    files: Files,
    path: string,
    source: PackageVersion | null | undefined,
  ): Promise<RenderResult> {
    const result = await this.attached.renderWithTheme(this.compile(files, source), path);
    return result.html
      ? { ...result, html: previewFonts(result.html.replaceAll(originMarker, ""), source) }
      : result;
  }

  entryCss(p: Principal, id: string): string {
    this.broker.extensions.find(p, "theme");
    const e = id === "original" ? null : this.entry(id);
    const files = e ? e.files() : this.ownFiles();
    return previewCss(files["styles.css"] ?? "", e?.source);
  }

  /** The theme folder changed. "version": the site shows one chosen in the admin instead. */
  reload(): "theme" | "themeVersion" {
    if (this.broker.extensions.active("theme")) return "themeVersion";
    this.attached.useTheme(this.ownTheme());
    return "theme";
  }

  /** Connect the site's renderer, made with `live()`, so switching versions reaches it. */
  attach(renderer: Renderer): void {
    this.renderer = renderer;
    this.broker.extensions.onChange("theme", () => renderer.useTheme(this.live()));
  }

  private get attached(): Renderer {
    if (!this.renderer) throw new Error("SiteThemes used before attach()");
    return this.renderer;
  }

  /** Why the theme the owner chose isn't what the site shows, if it isn't. */
  broken(): Broken[] {
    return this.unusable ? [{ what: "your theme", why: this.unusable }] : [];
  }

  /** The theme the site should serve: the owner's chosen version, or the folder if it can't be used. */
  live(): LoadedTheme {
    const version = this.broker.extensions.active("theme");
    // Only said here, since a theme that's already in use has to keep working.
    const problem = themeIdProblem(this.sources()["theme.json"]);
    if (problem) this.log.warn("The theme's id can't be used", { problem });
    this.unusable = null;
    if (version) {
      try {
        return compileTheme(version.files, this.fontsOf(version.source));
      } catch (err) {
        this.unusable = err instanceof Error ? err.message : String(err);
        this.log.error("Theme version could not be used; serving the original theme", {
          version: version.id,
          ...errorFields(err),
        });
      }
    }
    return this.ownTheme();
  }

  sources(): Record<string, string> {
    return this.broker.extensions.active("theme")?.files ?? this.ownFiles();
  }

  private compile(files: Files, source: PackageVersion | null | undefined): LoadedTheme {
    try {
      return compileTheme(files, this.fontsOf(source));
    } catch (err) {
      throw new ContentFlurryError("CF-THM003", {
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  protected async check({ files, source }: NewVersion): Promise<readonly string[]> {
    const problem = themeIdProblem(files["theme.json"]);
    if (problem) throw new ContentFlurryError("CF-THM003", { reason: problem });
    const result = await this.attached.renderWithTheme(this.compile(files, source), "/");
    if (result.status >= 500)
      throw new ContentFlurryError("CF-THM003", {
        reason: result.error ?? "the home page failed to render",
      });
    return [];
  }

  private version(p: Principal, id: string): ExtensionVersion {
    return existing(this.broker.extensions.get(p, "theme", id), "theme version", id);
  }

  /** A page rendered with a version that may not be live, for the owner to look at before switching. */
  async preview(p: Principal, id: string, path: string): Promise<RenderResult> {
    const { files, source } = this.version(p, id);
    return this.draw(files, path, source);
  }

  css(p: Principal, id: string): string {
    const { files, source } = this.version(p, id);
    return previewCss(files["styles.css"] ?? "", source);
  }
}

/** Points a preview at the fonts of the theme it shows, which may not be the one visitors get. */
const previewFonts = (text: string, source: PackageVersion | null | undefined) =>
  text.replaceAll(
    "/_theme/fonts/",
    `/admin/theme/fonts/${source ? encodeURIComponent(`${source.package}@${source.version}`) : "site"}/`,
  );

const previewCss = (css: string, source: PackageVersion | null | undefined) =>
  previewFonts(css + addedCss, source);
