import type {
  BackupReason,
  Broker,
  CdnAccount,
  Data,
  ExtensionUpdate,
  NewOffsiteSettings,
  NpmPackage,
  PackageVersion,
  Principal,
  StorageTrouble,
  ThemeBlock,
  ThemeOption,
  ThemePlace,
  ThemeRecommendations,
} from "@contentflurry/core";
import type { PluginAsk, PluginHost } from "@contentflurry/plugins";
import type { ApiDescription } from "./api-words.ts";

/** A built-in plugin, as the admin shows it. */
interface ShelfPlugin {
  id: string;
  label: string;
  blurb: string;
  /** The page it shows on, when it isn't every page. */
  page?: { title: string; slugs: string[] };
}

/** A private kind a plugin brings, and who looks after it. */
export interface OwnList {
  type: string;
  managedBy: "admin" | "plugin";
}

/** A plugin on npm, as the site last saw it, with what it would do here. */
/** What its publisher says about a package. */
export type NpmAbout = NpmPackage["about"];

export interface NpmOffer {
  package: string;
  version: string;
  name: string;
  description: string;
  permissions: string[];
  asks: PluginAsk[];
  types: OwnList[];
  problem: string | null;
  about: NpmAbout;
}

/** What themes and plugins have in common. `name` is the plugin's, or `siteTheme`. */
export interface Extensions {
  /** Whether this site can look on npm. */
  offersNpm: boolean;
  /** Asks npm for a package, by whatever was typed. */
  look(p: Principal, typed: string): Promise<PackageVersion>;
  checkNpm(p: Principal, name: string): Promise<void>;
  /** The package the one in use came from. */
  npmSource(name: string): PackageVersion | null;
  /** A newer version of the one in use, when there is one. */
  update(p: Principal, name: string): ExtensionUpdate | null;
  /** `plain` is the new version as it comes, without Claude's changes. `version` is the one shown. */
  applyUpdate(
    p: Principal,
    name: string,
    choice: { plain?: boolean; version?: string | undefined; permissions?: readonly string[] },
  ): Promise<void>;
}

interface PluginShelf extends Extensions {
  npmOffer(p: Principal, name: string): Promise<NpmOffer | null>;
  addFromNpm(
    p: Principal,
    name: string,
    version: string,
    permissions: readonly string[],
  ): Promise<string>;
  entry(name: string): ShelfPlugin | null;
  /** Those the site doesn't have yet. */
  offers(p: Principal): Promise<
    (ShelfPlugin & {
      version: string;
      permissions: string[];
      asks: PluginAsk[];
      types: OwnList[];
    })[]
  >;
  add(p: Principal, name: string, permissions: readonly string[]): Promise<void>;
  remove(p: Principal, name: string): Promise<void>;
  newPermissions(p: Principal, name: string, plain: boolean): Promise<PluginAsk[]>;
}

export interface AdminOptions {
  /** The web API: what it has for someone, and running a request as them. */
  api?: {
    describe(who: Principal, origin: string): ApiDescription;
    run(who: Principal, request: Request): Promise<Response>;
  };
  broker: Broker;
  secret: string;
  /** The ContentFlurry version the site runs, shown in Site health. */
  version?: string;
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
    /** Whether the live theme has a list of what's read most. */
    showsMostRead?(): boolean;
    /** The site's name and logo, for the sign-in page. Only what the public site shows anyway. */
    brand?(): { title: string; logo: { url: string } | null };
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
  /** The emails about new pages. */
  news?: {
    /** How one looks now, with images from this address. Null before anything is published. */
    preview(origin: string): Promise<string | null>;
    /** Send one to this address, and say what went wrong, if anything. Null like `preview`. */
    test(to: string): Promise<{ problem: string | null } | null>;
    /** The theme's main color, such as `#2f6f5e`. */
    color(): string;
  };
  /** False where the site makes no backups, such as a copy in the demo: then nobody is told to make one. */
  backups?: boolean;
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

export interface ThemePreviews extends Extensions {
  preview(p: Principal, id: string, path: string): Promise<{ status: number; html?: string }>;
  css(p: Principal, id: string): string;
  /** Themes to switch to from the admin: the site's original and the ones ContentFlurry ships. */
  gallery(p: Principal): {
    id: string;
    name: string;
    blurb: string;
    inUse: boolean;
    /** The id its settings are kept under (theme.json `id`). */
    settingsId?: string;
    /** The package it came from, for one from npm. */
    npm?: { package: string; version: string };
  }[];
  npmOffer(p: Principal, name: string, version: string): NpmThemeOffer | null;
  useFromNpm(p: Principal, name: string, version: string): Promise<void>;
  previewNpm(
    p: Principal,
    name: string,
    version: string,
    path: string,
  ): Promise<{ status: number; html?: string }>;
  npmCss(p: Principal, name: string, version: string): string;
  removeNpm(p: Principal, name: string): void;
  /** A font of the theme a preview shows. */
  previewFont(p: Principal, from: string, name: string): Buffer | undefined;
  switchTo(p: Principal, id: string): Promise<void>;
  /** `plain` is the new version as it comes, without Claude's changes. */
  previewUpdate(
    p: Principal,
    plain: boolean,
    path: string,
  ): Promise<{ status: number; html?: string }>;
  updateCss(p: Principal, plain: boolean): string;
  previewEntry(p: Principal, id: string, path: string): Promise<{ status: number; html?: string }>;
  entryCss(p: Principal, id: string): string;
}
