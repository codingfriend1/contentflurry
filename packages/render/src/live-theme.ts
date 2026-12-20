import { createHash } from "node:crypto";
import type {
  ThemeBlock,
  ThemeOption,
  ThemePlace,
  ThemeRecommendations,
} from "@contentflurry/core";
import type { InteractiveFile } from "./interactive.ts";
import type { LoadedTheme } from "./theme.ts";

/** The theme the site uses now: its styles and files, and what it offers the owner. */
export class LiveTheme {
  private loaded: LoadedTheme;
  private otherParts: ReadonlyMap<string, InteractiveFile>[] = [];
  private readonly hashes = new WeakMap<LoadedTheme | Buffer, string>();

  constructor(loaded: LoadedTheme) {
    this.loaded = loaded;
  }

  get(): LoadedTheme {
    return this.loaded;
  }

  use(theme: LoadedTheme): void {
    // A page that's open now may still ask for the old one's parts.
    this.keepParts(this.loaded);
    this.loaded = theme;
  }

  get css(): string {
    return this.fontsVersioned(this.loaded.css);
  }

  /**
   * A short fingerprint of the styles. Pages name the stylesheet with it, so browsers and the network
   * in front can keep it for a year and still get a new one when the theme changes.
   */
  get cssVersion(): string {
    return this.fingerprint(this.loaded, () => this.css);
  }

  font(name: string): Buffer | undefined {
    return Object.hasOwn(this.loaded.fonts, name) ? this.loaded.fonts[name] : undefined;
  }

  /** The same for a font, which its address carries. */
  fontVersion(name: string): string | undefined {
    const font = this.font(name);
    return font && this.fingerprint(font, () => font);
  }

  /** Names each font in a text with its fingerprint. */
  fontsVersioned(text: string): string {
    return text.replace(/\/_theme\/fonts\/([\w.-]+)(?![\w.?-])/g, (url, name: string) => {
      const v = this.fontVersion(name);
      return v ? `${url}?v=${v}` : url;
    });
  }

  private fingerprint(of: LoadedTheme | Buffer, read: () => string | Buffer): string {
    let known = this.hashes.get(of);
    if (!known) {
      known = createHash("sha256").update(read()).digest("base64url").slice(0, 12);
      this.hashes.set(of, known);
    }
    return known;
  }

  /** Its name, for keeping its settings apart from other themes'. */
  get id(): string {
    return this.loaded.id;
  }

  /** The settings it offers the owner. */
  get options(): Record<string, ThemeOption> {
    return this.loaded.options;
  }

  get showsComments(): boolean {
    return this.loaded.comments;
  }

  /** Whether it has a list of what's read most. */
  get showsMostRead(): boolean {
    return this.loaded.mostRead;
  }

  /** Where plugins can show in it. */
  get places(): ThemePlace[] {
    return this.loaded.places;
  }

  /** Its own blocks, for the editor. */
  get blocks(): ThemeBlock[] {
    return this.loaded.blocks;
  }

  /** What it suggests the owner add. */
  get recommends(): ThemeRecommendations {
    return this.loaded.recommends;
  }

  /** The theme's main color with the owner's design, for what it doesn't draw itself. */
  accent(design: string): string {
    const said = (css: string) => /--cf-color-accent:\s*(#[0-9a-f]{6})\b/i.exec(css)?.[1];
    return (said(design) ?? said(this.loaded.css) ?? "#2f6f5e").toLowerCase();
  }

  /** A file an interactive part needs, from the live theme or one shown lately. */
  interactiveFile(name: string): InteractiveFile | undefined {
    for (const files of [this.loaded.interactive.files, ...this.otherParts]) {
      const file = files.get(name);
      if (file) return file;
    }
    return undefined;
  }

  /** Remember the parts of a theme that was shown, for pages of it that are still open. */
  keepParts(theme: LoadedTheme): void {
    if (theme.interactive.files.size)
      this.otherParts = [theme.interactive.files, ...this.otherParts].slice(0, 10);
  }
}
