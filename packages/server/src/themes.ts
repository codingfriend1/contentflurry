import { type Broker, ContentFlurryError, type Logger, type Principal } from "@contentflurry/core";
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

export class SiteThemes {
  private readonly broker: Broker;
  private renderer: Renderer | undefined;
  private readonly folder: string;
  private readonly fonts: Record<string, Buffer>;
  private readonly log: Logger;
  private readonly entries: GalleryEntry[];
  private readonly original: { name: string; blurb: string };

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
      ? { name: same.name, blurb: same.blurb }
      : {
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
  gallery(p: Principal): (Omit<GalleryEntry, "folder"> & { inUse: boolean })[] {
    this.broker.themeVersions(p);
    const active = this.broker.activeTheme();
    const same = (folder: string) =>
      active
        ? JSON.stringify(sortKeys(active.files)) ===
          JSON.stringify(sortKeys(readThemeSources(folder)))
        : false;
    return [
      { id: "original", ...this.original, inUse: !active },
      ...this.entries.map(({ id, name, blurb, folder }) => ({
        id,
        name,
        blurb,
        inUse: same(folder),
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
    const version = await this.store(p, readThemeSources(e.folder), `Switched to ${e.name}`);
    this.broker.useTheme(p, version.id);
  }

  /** A page rendered with a gallery theme, before switching to it. */
  async previewEntry(p: Principal, id: string, path: string): Promise<RenderResult> {
    this.broker.themeVersions(p);
    const files =
      id === "original" ? readThemeSources(this.folder) : readThemeSources(this.entry(id).folder);
    const result = await this.attached.renderWithTheme(compileTheme(files, this.fonts), path);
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
        return compileTheme(version.files, this.fonts);
      } catch (err) {
        this.log.error("Theme version could not be used; serving the original theme", {
          version: version.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return compileTheme(readThemeSources(this.folder), this.fonts);
  }

  /** The source of the theme in use, by path. */
  sources(): Record<string, string> {
    return this.broker.activeTheme()?.files ?? readThemeSources(this.folder);
  }

  /**
   * Store changed files (null deletes one) as a new version, on top of the theme in use. Refuses a
   * theme that doesn't compile or can't render the home page, so the owner only reviews working ones.
   */
  async propose(
    p: Principal,
    changes: Record<string, string | null>,
    note: string,
  ): Promise<{ id: string }> {
    const files = { ...this.sources() };
    for (const [path, text] of Object.entries(changes)) {
      if (!isThemeSource(path)) throw new ContentFlurryError("CF-THM001", { path });
      if (text === null) delete files[path];
      else files[path] = text;
    }
    return this.store(p, files, note);
  }

  private async store(
    p: Principal,
    files: Record<string, string>,
    note: string,
  ): Promise<{ id: string }> {
    const bytes = Object.values(files).reduce((n, t) => n + Buffer.byteLength(t), 0);
    const count = Object.keys(files).length;
    if (count > themeSourceLimits.files || bytes > themeSourceLimits.bytes) {
      throw new ContentFlurryError("CF-THM002", {
        detail: `${count} files, ${bytes} bytes`,
        ...themeSourceLimits,
      });
    }
    let theme: LoadedTheme;
    try {
      theme = compileTheme(files, this.fonts);
    } catch (err) {
      throw new ContentFlurryError("CF-THM003", {
        reason: err instanceof Error ? err.message : String(err),
      });
    }
    const check = await this.attached.renderWithTheme(theme, "/");
    if (check.status >= 500) {
      throw new ContentFlurryError("CF-THM003", {
        reason: check.error ?? "the home page failed to render",
      });
    }
    return { id: this.broker.proposeTheme(p, files, note).id };
  }

  /** A page rendered with a version that may not be live, for the owner to look at before switching. */
  async preview(p: Principal, id: string, path: string): Promise<RenderResult> {
    const version = this.broker.themeVersion(p, id);
    const result = await this.attached.renderWithTheme(
      compileTheme(version.files, this.fonts),
      path,
    );
    return result.html ? { ...result, html: result.html.replaceAll(originMarker, "") } : result;
  }

  css(p: Principal, id: string): string {
    return this.broker.themeVersion(p, id).files["styles.css"] ?? "";
  }
}

const sortKeys = (o: Record<string, string>) =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
