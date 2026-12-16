import type {
  BackupReason,
  Broker,
  CdnAccount,
  Data,
  NewOffsiteSettings,
  Principal,
  StorageTrouble,
  ThemeBlock,
  ThemeOption,
  ThemePlace,
  ThemeRecommendations,
  ThemeRelease,
} from "@contentflurry/core";
import type { PluginHost } from "@contentflurry/plugins";

/** A built-in plugin, as the admin shows it. */
interface ShelfPlugin {
  id: string;
  label: string;
  blurb: string;
  /** The page it shows on, when it isn't every page. */
  page?: { title: string; slugs: string[] };
}

/** A plugin on npm, as the site last saw it, with what it would do here. */
export interface NpmOffer {
  package: string;
  version: string;
  name: string;
  description: string;
  permissions: string[];
  asks: string[];
  types: string[];
  problem: string | null;
  about: {
    publisher: string | null;
    license: string | null;
    repository: string | null;
    deprecated: string | null;
  };
}

export interface PluginShelf {
  /** Whether this site can get plugins from npm. */
  offersNpm: boolean;
  /** Asks npm for a package, by whatever was typed, and returns its name. */
  look(p: Principal, typed: string): Promise<string>;
  npmOffer(p: Principal, name: string): Promise<NpmOffer | null>;
  addFromNpm(
    p: Principal,
    name: string,
    version: string,
    permissions: readonly string[],
  ): Promise<string>;
  npmSource(name: string): { package: string; version: string } | null;
  checkNpm(p: Principal, name: string): Promise<void>;
  entry(name: string): ShelfPlugin | null;
  /** Those the site doesn't have yet. */
  offers(
    p: Principal,
  ): Promise<
    (ShelfPlugin & { version: string; permissions: string[]; asks: string[]; types: string[] })[]
  >;
  add(p: Principal, name: string, permissions: readonly string[]): Promise<void>;
  remove(p: Principal, name: string): Promise<void>;
  update(
    p: Principal,
    name: string,
  ): {
    label: string;
    from: string | null;
    to: string | null;
    releases: ThemeRelease[];
    changed: boolean;
    clash: boolean;
  } | null;
  newPermissions(
    p: Principal,
    name: string,
    plain: boolean,
  ): Promise<{ permission: string; asks: string }[]>;
  applyUpdate(
    p: Principal,
    name: string,
    plain: boolean,
    permissions: readonly string[],
    version?: string,
  ): Promise<void>;
}

export interface AdminOptions {
  broker: Broker;
  secret: string;
  /** The desktop agent whose permissions the owner manages on the Claude page. */
  agentId: string;
  /** The site's plugins; the owner approves and turns them off on the Plugins page. */
  plugins?: PluginHost;
  /** Plugins that couldn't be loaded, with the reason. */
  pluginErrors?: () => readonly string[];
  /** Whether a plugin has a folder to go back to (plugins Claude wrote from scratch don't). */
  pluginHasFolder?: (name: string) => boolean;
  /** The plugins that come with ContentFlurry: adding, updating and removing them. */
  pluginShelf?: PluginShelf;
  /** Renders theme versions that aren't live, for the Theme page's previews. */
  themes?: ThemePreviews;
  /** The live site, so the Design page can preview colors and fonts before they're saved. */
  site?: {
    render(path: string): Promise<{ status: number; html?: string }>;
    css(): string;
    /** The options the live theme declares, and a render with unsaved design settings. */
    options?(): Record<string, ThemeOption>;
    /** Which theme is live, so each theme's settings are kept apart. */
    themeId?(): string;
    /** Content types and plugins the live theme suggests. */
    recommends?(): ThemeRecommendations;
    /** Where plugins can show in the live theme. */
    places?(): readonly ThemePlace[];
    /** Whether the theme shows comments under a page. */
    showsComments?(): boolean;
    /** Blocks of the live theme's own, for the text of a page. */
    blocks?(): readonly ThemeBlock[];
    renderWithDesign?(path: string, data: Data): Promise<{ status: number; html?: string }>;
  };
  clock?: () => number;
  /** Send an email now, through the account set up under Settings → Email. Without it, email isn't offered. */
  sendMail?: (letter: {
    to: string;
    subject: string;
    paragraphs: string[];
    link?: { label: string; url: string };
  }) => Promise<string | null>;
  /** Copies of pages kept by Cloudflare. Without it, it isn't offered. */
  cdn?: {
    /** Clear every copy, or try an account before it's saved. Says what's wrong, if anything. */
    clear(account?: CdnAccount): Promise<string | null>;
    look(url: string): Promise<{ found: string; problem?: string }>;
  };
  /** Backups kept off the server. Without it, they aren't offered. */
  offsite?: {
    sending(): boolean;
    send(): Promise<void>;
    /** Try an account before it's saved. Says what's wrong, if anything. */
    check(account: Required<NewOffsiteSettings>): Promise<StorageTrouble | null>;
    list(): Promise<
      { id: string; site: string; name: string; createdAt: string; reason: BackupReason }[]
    >;
    fetch(p: Principal, id: string, identity: string): Promise<string>;
  };
  /** The version running now, and looking for a newer one. Without it, updates aren't shown. */
  updates?: {
    version: string;
    check(): Promise<void>;
    /** What to type before `contentflurry@<version>` to install it. */
    install: string;
    /** Installs it from here, where whatever runs the site can. */
    updater?: {
      start(p: Principal, version: string): void;
      status(): {
        doing: { version: string; step: "downloading" | "switching" } | null;
        last: {
          version: string;
          from: string;
          at: string;
          ok: boolean;
          problem?: string;
          backup?: string;
        } | null;
      };
    };
  };
  /** Send what a webhook has waiting now, and wait for the answer (the test button). */
  sendWebhook?: (id: string) => Promise<void>;
  /**
   * The site's public address, such as https://example.com. Behind a host's proxy the request
   * says http://, so passkeys, cookies and invite links use this instead when it's set.
   */
  publicUrl?: string | undefined;
}

/** A theme on npm, as the site last saw it. */
export interface NpmThemeOffer extends Pick<NpmOffer, "package" | "version" | "name" | "about"> {
  description: string;
  inUse: boolean;
  problem: string | null;
}

export interface ThemePreviews {
  preview(p: Principal, id: string, path: string): Promise<{ status: number; html?: string }>;
  css(p: Principal, id: string): string;
  /** Themes to switch to from the admin: the site's original and the ones ContentFlurry ships. */
  gallery?(p: Principal): {
    id: string;
    name: string;
    blurb: string;
    inUse: boolean;
    /** The id its settings are kept under (theme.json `id`). */
    settingsId?: string;
    /** The package it came from, for one from npm. */
    npm?: { package: string; version: string };
  }[];
  /** Whether this site can look for themes on npm. */
  offersNpm?: boolean;
  /** Asks npm for a theme, by whatever was typed. */
  look?(p: Principal, typed: string): Promise<{ package: string; version: string }>;
  npmOffer?(p: Principal, name: string, version: string): NpmThemeOffer | null;
  useFromNpm?(p: Principal, name: string, version: string): Promise<void>;
  previewNpm?(
    p: Principal,
    name: string,
    version: string,
    path: string,
  ): Promise<{ status: number; html?: string }>;
  npmCss?(p: Principal, name: string, version: string): string;
  checkNpm?(p: Principal): Promise<void>;
  removeNpm?(p: Principal, name: string): void;
  /** A font of the theme a preview shows. */
  previewFont?(p: Principal, from: string, name: string): Buffer | undefined;
  switchTo?(p: Principal, id: string): Promise<void>;
  /** A newer version of the theme in use, when there is one. */
  update?(p: Principal): {
    name: string;
    from: string | null;
    to: string | null;
    releases: { version: string; changes: string[] }[];
    /** Claude changed the theme in use. */
    changed: boolean;
    /** Files where those changes and the new version can't be combined without someone deciding. */
    clashes: string[];
  } | null;
  /** `plain` is the new version as it comes, without Claude's changes. */
  previewUpdate?(
    p: Principal,
    plain: boolean,
    path: string,
  ): Promise<{ status: number; html?: string }>;
  updateCss?(p: Principal, plain: boolean): string;
  applyUpdate?(p: Principal, plain: boolean, version?: string): Promise<void>;
  previewEntry?(p: Principal, id: string, path: string): Promise<{ status: number; html?: string }>;
  entryCss?(p: Principal, id: string): string;
}
