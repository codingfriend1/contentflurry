import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  type AccessCheck,
  type AccessSummary,
  agentSwitches,
  autosaveMessage,
  type BackupReason,
  type Broker,
  type CdnAccount,
  type Condition,
  type ContentCheck,
  ContentFlurryError,
  Counter,
  can,
  checkContent,
  checkStorage,
  checkToken,
  codeMinutes,
  commentNameLength,
  conditionOps,
  confirmMinutes,
  contrastRatio,
  covers,
  type Data,
  type Delivery,
  type Doc,
  designCss,
  docToMarkdown,
  type EraseChoice,
  endedKeyDays,
  explainTrouble,
  fieldLabel,
  fromZoned,
  gettingInTheWay,
  type ImageSwap,
  isContentFlurryError,
  isMailAddress,
  isTimeZone,
  keepCallDays,
  keepDeliveryDays,
  keepErrorDays,
  keepJobDays,
  keepMailDays,
  keyIdPrefix,
  type LinkStates,
  typeName as label,
  type Media,
  mailTopics,
  makeMediaSizes,
  markdownToDoc,
  memberPrefix,
  memberSessionDays,
  type NewOffsiteSettings,
  type OwnRule,
  olderVersion,
  type Principal,
  type Problem,
  type PublishRule,
  PublishStopped,
  pagePolicy,
  personalData,
  placeLabel,
  typeNames as plural,
  previewPath,
  problemFor,
  type Role,
  type RoleRule,
  type RuleCondition,
  removedCommentDays,
  resolveThemeOptions,
  rolePermissions,
  ruleAllows,
  ruleFields,
  ruleOf,
  ruleOps,
  ruleSentence,
  rulesFor,
  ruleThan,
  type StorageProviderId,
  type StorageTrouble,
  sessionDays,
  sign,
  signedToken,
  storageProviderOf,
  storageProviders,
  type ThemeBlock,
  type ThemeOption,
  type ThemeOptionValue,
  type ThemePlace,
  type ThemeRecommendations,
  type ThemeRelease,
  themeSettingsFor,
  themesWithSettings,
  timeZones,
  toProblem,
  toZoned,
  trashDays,
  type UpdateCheck,
  unjoinedDays,
  type Webhook,
  type WebhookEvent,
  webhookEvents,
  webhookSecret,
  zoneOffset,
} from "@contentflurry/core";
import { type ImportReport, importWordPress } from "@contentflurry/import-wordpress";
import { type PluginHost, textPieceName } from "@contentflurry/plugins";
import type { FieldDef, TypeDef } from "@contentflurry/schema";
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { html, raw } from "hono/html";
import { normalizeDoc } from "../editor/normalize.ts";
import { cdnForm, cdnIntro, cdnPage } from "./cdn-page.ts";
import { commentRoutes } from "./comments-page.ts";
import { deviceOf as device } from "./device.ts";
import { diffText } from "./diff.ts";
import { memberRoutes } from "./members-page.ts";
import { Passkeys, passkeyJs, type Relying } from "./passkeys.ts";
import { privacyNotice } from "./privacy-notice.ts";
import { providerName, storageChoice, storageForm } from "./storage-form.ts";
import { adminCss } from "./styles.ts";

// Built by scripts/build-editor.ts and committed, so the admin needs no build step to run.
// In the address, so a new version is never shown with an old copy some cache kept.
const adminCssVersion = createHash("sha256").update(adminCss).digest("hex").slice(0, 10);
const editorJs = readFileSync(new URL("../assets/editor.js", import.meta.url), "utf8");
const adminJs = readFileSync(new URL("../assets/admin.js", import.meta.url), "utf8");

// shortcut: a small server-rendered admin with plain forms, English only. The React admin (D-009)
// and i18n (invariant 12) replace it after the slice.

export const ownerPrincipal: Principal = {
  id: "user:owner",
  kind: "user",
  name: "Site owner",
  role: "owner",
};

export const sessionCookie = "cf_session";
const loginMinutes = 10;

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

type Html = ReturnType<typeof html>;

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

// Theme output shown in the admin: same limits as the public site, and it can't submit forms.
const previewCsp = `${pagePolicy("'none'")}; frame-ancestors 'self'`;

/** A one-time sign-in link. `next` is an admin path to land on, such as `/admin/import`. */
export function createLoginLink(
  secret: string,
  siteUrl: string,
  now = Date.now(),
  next = "/admin",
  /** Who makes it: the owner, at the command line, or Claude. */
  by: "owner" | "agent" = "owner",
): string {
  const nonce = sign(secret, `nonce:${now}:${Math.random()}`).slice(0, 16);
  const link = `${siteUrl}/admin/login?n=${nonce}&t=${signedToken(secret, loginPurpose[by], nonce, now + loginMinutes * 60_000)}`;
  return next === "/admin" ? link : `${link}&next=${encodeURIComponent(next)}`;
}

// Where to send, checked against each provider's own help in December 2026. The hints follow the menu.
const mailProviders = [
  {
    id: "gmail",
    name: "Gmail or Google Workspace",
    host: "smtp.gmail.com",
    port: 587,
    // Shown in groups of four, and pasted that way.
    spaced: true,
    hint: html`Google needs an <strong>app password</strong> here, not your usual one. Turn on 2-Step Verification, then <a href="https://myaccount.google.com/apppasswords" rel="noreferrer" target="_blank">make an app password</a> and paste it.`,
  },
  {
    id: "icloud",
    name: "iCloud Mail",
    host: "smtp.mail.me.com",
    port: 587,
    spaced: false,
    hint: html`Apple needs an <strong>app-specific password</strong> here, not your usual one. <a href="https://account.apple.com" rel="noreferrer" target="_blank">Make one on your Apple Account page</a>, under Sign-In and Security.`,
  },
  {
    id: "fastmail",
    name: "Fastmail",
    host: "smtp.fastmail.com",
    port: 465,
    spaced: false,
    hint: html`Fastmail needs an <strong>app password</strong> here, not your usual one. Make one in Fastmail's settings, under Privacy &amp; Security.`,
  },
  {
    id: "hostinger",
    name: "Hostinger Email",
    host: "smtp.hostinger.com",
    port: 465,
    spaced: false,
    hint: html`Use the mailbox's own password, not the one for your Hostinger account.`,
  },
];

const loginPurpose = { owner: "login", agent: "login-agent" } as const;

// Only admin pages, so a crafted link can't send a signed-in owner somewhere else.
const safeNext = (next: string | undefined) =>
  next && /^\/admin(\/[\w-]+)*$/.test(next) ? next : "/admin";

export function mountAdmin(app: Hono, options: AdminOptions): void {
  const { broker, secret } = options;
  const now = options.clock ?? Date.now;
  const usedNonces = new Set<string>();
  // Who is signed in, for this request. Every broker call below runs as them, so the broker's
  // permission checks apply to each person, not to one shared owner.
  const signedIn = new AsyncLocalStorage<Principal>();
  const me = (): Principal => {
    const p = signedIn.getStore();
    if (!p)
      throw new ContentFlurryError("CF-AUTH001", {
        principal: "Nobody",
        action: "use the admin",
        permission: "a session",
      });
    return p;
  };
  const manages = () => {
    const p = signedIn.getStore();
    return Boolean(p && can(p, "principals:manage"));
  };
  const publicOrigin = options.publicUrl ? new URL(options.publicUrl).origin : undefined;
  const originOf = (c: Context) => publicOrigin ?? new URL(c.req.url).origin;
  const cookieOpts = {
    httpOnly: true,
    // Over https the session cookie is never sent on a plain http request.
    secure: publicOrigin?.startsWith("https:") ?? false,
    sameSite: "Strict" as const,
    path: "/",
    maxAge: sessionDays * 86_400,
  };
  const csrf = (c: Context) =>
    // From who it is and when their session began, so pages left open still work after confirming.
    sign(secret, `csrf:${broker.sessionName(getCookie(c, sessionCookie) ?? "")}`).slice(0, 32);

  const page = (
    c: Context,
    title: string,
    body: Html | Html[],
    status = 200,
    frames = false,
    script: boolean | "passkey" = false,
    chrome = Boolean(signedIn.getStore()),
  ) => {
    const scripts = chrome || Boolean(signedIn.getStore());
    return c.html(
      html`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title} · ContentFlurry</title>
    <link rel="stylesheet" href="/admin/admin.css?v=${adminCssVersion}" />
    ${scripts ? html`<script src="/admin/admin.js" defer></script>` : ""}
    ${script ? html`<script src="/admin/${script === "passkey" ? "passkey" : "editor"}.js" defer></script>` : ""}
  </head>
  <body>
    ${
      chrome
        ? html`<header class="bar">
      <a class="logo" href="/admin"><span class="mark" aria-hidden="true"></span>ContentFlurry</a>
      ${/* Phones: ☰ slides the sidebar in over the page; a checkbox, so no script is needed. */ ""}
      <input type="checkbox" id="nav-toggle" class="nav-toggle" aria-label="Menu" />
      <label for="nav-toggle" class="hamburger" aria-hidden="true"><span class="burger"></span></label>
      <label for="nav-toggle" class="nav-backdrop" aria-hidden="true"></label>
      <button type="button" class="palette-open" data-palette hidden aria-keyshortcuts="Meta+K Control+K"><svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span>Search</span><kbd aria-hidden="true">⌘K</kbd></button>
      <nav aria-label="Admin">
        ${areas().map(
          (a) =>
            // Areas are rebuilt on each call, so compare them by label.
            html`<a href="${a.href}" ${a.label === areaOf(c.req.path)?.label ? html`aria-current="page"` : ""}>${icon(a.label)}${a.label}</a>${a.label === areaOf(c.req.path)?.label ? subnav(c.req.path) : ""}`,
        )}
        <a class="viewsite" href="/" target="_blank" rel="noopener">${icon("View site")}View site</a>
      </nav>
      ${/* Your account menu: a <details>, so it opens without scripts. */ ""}
      ${/* Phones: the avatar goes straight to your account page, where Sign out is. */ ""}
      <a class="me-link" href="/admin/account" ${c.req.path === "/admin/account" ? html`aria-current="page"` : ""}><span class="avatar" aria-hidden="true">${initials(signedIn.getStore()?.name ?? "")}</span><span class="visually-hidden">Your account</span></a>
      <details class="user">
        <summary><span class="avatar" aria-hidden="true">${initials(signedIn.getStore()?.name ?? "")}</span><span class="who">${signedIn.getStore()?.name}</span></summary>
        <div class="user-menu">
          <a href="/admin/account">Your account and passkeys</a>
          <form method="post" action="/admin/logout">${hidden(c)}<button class="link">Sign out</button></form>
        </div>
      </details>
    </header>`
        : ""
    }
    <main>${body}</main>
  </body>
</html>`,
      status as 200,
      {
        "Content-Security-Policy": `default-src 'none'; style-src 'self'; img-src 'self' https: data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'${frames ? "; frame-src 'self' https:" : ""}${script || scripts ? "; script-src 'self'; connect-src 'self'" : ""}`,
        "Cache-Control": "no-store",
        "Referrer-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
      },
    );
  };

  // The admin's areas, by task (design doc 07): each lists its pages, which also make its landing page.
  interface Area {
    label: string;
    href: string;
    blurb?: string;
    /** Document types whose pages belong to this area without being listed in it. */
    types?: string[];
    pages: { label: string; href: string; blurb: string }[];
  }
  const contentTypes = () =>
    Object.entries(broker.types).filter(
      ([t, d]) => d.kind === "collection" && t !== "navigation" && !broker.isPrivateType(t),
    );
  // The ones this person works with: a kind of content kept to chosen roles stays out of sight.
  const workTypes = () => {
    const p = signedIn.getStore();
    return contentTypes().filter(([t]) => !p || broker.may(p, "readDrafts", { type: t }));
  };
  /** A removed plugin's data stays listed while there is some, so it can still be read and deleted. */
  const pluginDataShown = (type: string) => {
    const list = options.plugins?.list();
    if (!list || list.some(({ plugin }) => Object.hasOwn(plugin.info.types ?? {}, type)))
      return true;
    const p = signedIn.getStore();
    return Boolean(
      p && broker.may(p, "readDrafts", { type }) && broker.browse(p, type, { pageSize: 1 }).total,
    );
  };
  // People who can't manage the site see only the areas they can use; the broker refuses the rest anyway.
  const adminOnly = new Set(["Plugins", "People", "Settings", "Site health"]);
  // Members need email, which some sites (such as the demo's private copies) can't have.
  const seesMembers = () => {
    const p = signedIn.getStore();
    return Boolean(p && options.sendMail && can(p, "members:manage"));
  };
  const membersPage = {
    label: "Members",
    href: "/admin/members",
    blurb: "People with an account on your public site.",
  };
  // Off, it's only for who can turn it on. On, it's for whoever can publish a page that has them.
  const seesComments = () => {
    const p = signedIn.getStore();
    if (!p || !options.sendMail) return false;
    return broker.comments.settings() ? broker.comments.looksAfter(p) : can(p, "principals:manage");
  };
  const commentsPage = {
    label: "Comments",
    href: "/admin/comments",
    blurb: "What readers write under your pages.",
  };
  const placesPage = {
    label: "Plugin places",
    href: "/admin/places",
    blurb: "Choose where on your pages each plugin shows.",
  };
  const trashPage = {
    label: "Trash",
    href: "/admin/trash",
    blurb: `Bring back what was deleted in the last ${trashDays} days.`,
  };
  const deletes = () => {
    const p = signedIn.getStore();
    return !p || Object.keys(broker.types).some((type) => broker.may(p, "delete", { type }));
  };
  const areas = (): Area[] =>
    manages()
      ? allAreas()
      : [
          ...allAreas().filter((a) => !adminOnly.has(a.label)),
          // Someone who only looks after members sees that and nothing else about people.
          ...(seesMembers()
            ? [{ label: "People", href: membersPage.href, pages: [membersPage] }]
            : []),
        ];
  const allAreas = (): Area[] => [
    { label: "Home", href: "/admin", pages: [] },
    {
      label: "Content",
      href: "/admin/area/content",
      blurb: "Everything on your site, by kind.",
      pages: [
        ...workTypes().map(([t]) => ({
          label: plural(t),
          href: `/admin/content/${t}`,
          blurb: "",
        })),
        {
          label: "Images",
          href: "/admin/media",
          blurb: "Upload images and describe them for readers who can't see them.",
        },
        ...(seesComments() ? [commentsPage] : []),
        {
          label: "Menus",
          href: "/admin/content/navigation",
          blurb: "The links in your site's header and footer.",
        },
        {
          label: "Worth fixing",
          href: "/admin/fixes",
          blurb: "Live pages with links that go nowhere or pictures without a description.",
        },
        ...(deletes() ? [trashPage] : []),
      ],
    },
    {
      label: "Design",
      href: "/admin/theme",
      blurb: "Your site's theme, its settings, and other themes to switch to.",
      types: ["design"],
      pages: [
        {
          label: "Theme",
          href: "/admin/theme",
          blurb: "Customize your theme, or switch to another.",
        },
        ...(manages() && options.plugins && options.site?.places ? [placesPage] : []),
      ],
    },
    {
      label: "Plugins",
      href: "/admin/plugins",
      pages: [
        {
          label: "Installed plugins",
          href: "/admin/plugins",
          blurb: "What each plugin may do, and its versions.",
        },
        ...Object.keys(broker.types)
          .filter((t) => broker.isPrivateType(t) && pluginDataShown(t))
          .map((t) => ({
            label: plural(t),
            href: `/admin/content/${t}`,
            blurb: "Kept by a plugin.",
          })),
      ],
    },
    {
      label: "People",
      href: "/admin/area/people",
      blurb: "Who can change your site.",
      pages: [
        {
          label: "People",
          href: "/admin/people",
          blurb: "Invite people, and see and change what each one can do.",
        },
        ...(seesMembers() ? [membersPage] : []),
        {
          label: "Groups",
          href: "/admin/groups",
          blurb: "Give several people the same roles at once.",
        },
        {
          label: "Roles",
          href: "/admin/roles",
          blurb: "What each role allows, and roles of your own.",
        },
        {
          label: "Claude",
          href: "/admin/claude",
          blurb: "What Claude can work with, and stopping it.",
        },
        {
          label: "Outside tools",
          href: "/admin/keys",
          blurb: "Let other apps work with your content, or tell them when something happens.",
        },
        {
          label: "Check access",
          href: "/admin/access",
          blurb: "See what a person, group or role can do with an item, and why.",
        },
        {
          label: "Access review",
          href: "/admin/review",
          blurb: "Check who still needs to get in, and who hasn't been here for a while.",
        },
      ],
    },
    {
      label: "Settings",
      href: "/admin/area/settings",
      blurb: "Your site's name, address and moving in from elsewhere.",
      pages: [
        {
          label: "Site",
          href: "/admin/singleton/site",
          blurb: "Name, time zone, home page and how search engines see your site.",
        },
        ...(can(me(), "redirects:write") && can(me(), "content:publish:site")
          ? [
              {
                label: "Addresses",
                href: "/admin/addresses",
                blurb: "Where posts, categories and tags live, like /blog or /articles.",
              },
            ]
          : []),
        ...(broker.maySetPublishRules(me())
          ? [
              {
                label: "Before publishing",
                href: "/admin/rules",
                blurb: "What has to be right before anything goes live, like a cover picture.",
              },
            ]
          : []),
        ...(options.sendMail
          ? [
              {
                label: "Email",
                href: "/admin/email",
                blurb: "Send invites, and hear when something needs you.",
              },
            ]
          : []),
        ...(options.cdn && manages()
          ? [
              {
                label: "Cloudflare",
                href: "/admin/cdn",
                blurb: "Let it keep copies of your pages near your visitors.",
              },
            ]
          : []),
        {
          label: "Import from WordPress",
          href: "/admin/import",
          blurb: "Copy posts, pages and images from a WordPress site.",
        },
        {
          label: "Compare with old site",
          href: "/admin/compare",
          blurb: "Check imported pages against the originals.",
        },
      ],
    },
    {
      label: "Site health",
      href: "/admin/area/health",
      blurb: "What happened on your site, and keeping it safe.",
      pages: [
        {
          label: "Activity",
          href: "/admin/activity",
          blurb: "Everything people, Claude and plugins changed.",
        },
        ...(broker.hasErrors(me())
          ? [
              {
                label: "Errors",
                href: "/admin/errors",
                blurb: "What went wrong on the server. Only you can see this.",
              },
            ]
          : []),
        {
          label: "Backups",
          href: "/admin/backups",
          blurb: "Daily copies of your site, and restoring one.",
        },
        ...(options.updates && manages()
          ? [
              {
                label: "Updates",
                href: "/admin/updates",
                blurb: "The version you run, and whether there's a newer one.",
              },
            ]
          : []),
        {
          label: "Privacy",
          href: "/admin/privacy",
          blurb: "What this site keeps about people, why, and for how long.",
        },
      ],
    },
  ];
  // Which area a page belongs to: the one whose pages (or landing page) it starts with.
  const areaOf = (at: string): Area | undefined => {
    const path = at.replace("/admin/webhooks", "/admin/keys");
    const list = areas();
    const doc = /^\/admin\/(?:edit|new|singleton|content)\/([^/?]+)/.exec(path);
    let type = doc?.[1];
    if (type && /^\/admin\/edit\//.test(path)) {
      try {
        type = broker.get(me(), type, { draft: true }).type;
      } catch {
        type = undefined;
      }
    }
    if (type) {
      const hit = list.find(
        (a) =>
          a.types?.includes(type as string) ||
          a.pages.some(
            (p) => p.href === `/admin/content/${type}` || p.href === `/admin/singleton/${type}`,
          ),
      );
      if (hit) return hit;
    }
    return (
      list.find(
        (a) =>
          a.href !== "/admin" && (path === a.href || a.pages.some((p) => path.startsWith(p.href))),
      ) ?? (path === "/admin" ? list[0] : undefined)
    );
  };
  // Webhooks are set up from the Outside tools page, so they're shown as part of it.
  const subnav = (at: string) => {
    const path = at.replace("/admin/webhooks", "/admin/keys");
    const area = areaOf(path);
    if (!area || area.pages.length < 2) return "";
    return html`<div class="subnav" role="group" aria-label="${area.label}">
      ${area.pages.map(
        (p) =>
          html`<a href="${p.href}" ${path.startsWith(p.href) ? html`aria-current="page"` : ""}>${p.label}</a>`,
      )}
    </div>`;
  };

  const hidden = (c: Context) => html`<input type="hidden" name="_csrf" value="${csrf(c)}" />`;
  const button = (c: Context, action: string, text: string, kind = "", confirm = "") =>
    html`<form method="post" action="${action}" class="inline">${hidden(c)}<button class="${kind}" ${confirm ? html`data-confirm="${confirm}"` : ""}>${text}</button></form>`;

  // Asks for a passkey, then sends the same form again, so nothing has to be filled in twice.
  // `action` sends a different form instead, when part of the work is already saved.
  // `hold` is for forms with a key or password in them: what was typed waits in memory here, so it
  // isn't sent back to the browser. It's for this session and this form, works once, and is forgotten
  // after a while.
  const held = new Map<string, { session: string; path: string; body: unknown }>();
  const heldMinutes = 15;
  const holdForm = (c: Context, body: unknown = formData(c)) => {
    const session = broker.sessionName(getCookie(c, sessionCookie) ?? "");
    for (const [id, h] of held) if (h.session === session) held.delete(id);
    const id = randomBytes(32).toString("base64url");
    held.set(id, { session, path: c.req.path, body });
    setTimeout(() => held.delete(id), heldMinutes * 60_000).unref();
    return id;
  };
  const takeHeld = (c: Context, id: string) => {
    const found = held.get(id);
    if (
      !found ||
      found.path !== c.req.path ||
      found.session !== broker.sessionName(getCookie(c, sessionCookie) ?? "")
    )
      return null;
    held.delete(id);
    return found.body;
  };
  const confirmFirst = (
    c: Context,
    err: ContentFlurryError,
    { action, hold = false }: { action?: string; hold?: boolean } = {},
  ) => {
    const url = new URL(action ?? c.req.url, c.req.url);
    const canConfirm = broker.passkeys(me()).length > 0;
    const fields = action
      ? []
      : hold
        ? canConfirm
          ? [["_held", holdForm(c)] as const]
          : []
        : // A page that was only opened has no form to send again.
          Object.entries(formData(c) ?? {}).flatMap(([name, value]) =>
            name === "_csrf" ? [] : [value].flat().map((v) => [name, v] as const),
          );
    return page(
      c,
      "Confirm it's you",
      html`<section class="card narrow" data-passkey-area>
        <h1>Confirm it's you</h1>
        <p>${err.message} This keeps your site safe if someone gets hold of a browser you're signed in on.</p>
        ${
          canConfirm
            ? html`<form method="post" action="${url.pathname}${url.search}" id="confirm-first">
                ${hidden(c)}
                ${fields.map(([name, value]) => (typeof value === "string" ? html`<input type="hidden" name="${name}" value="${value}" />` : ""))}
              </form>
              <p><button class="primary" data-passkey-signin="confirm" data-csrf="${csrf(c)}" data-then="confirm-first" hidden>Confirm with a passkey</button></p>
              <p class="muted">${hold ? `What you filled in is kept for ${heldMinutes} minutes, and saved once you confirm. ` : ""}You won't be asked again for ${confirmMinutes} minutes.</p>`
            : html`<p>You have no passkey yet. Sign in again with a new sign-in link, then come back within ${confirmMinutes} minutes. Add a passkey on <a href="/admin/account">Your account</a> so this takes one touch next time.</p>
              <p class="muted">Site owner: run <code>contentflurry setup-link</code> where your site runs, or ask Claude to “open the ContentFlurry admin”.</p>`
        }
        <p class="muted" data-passkey-status role="status"></p>
        <p><a href="/admin">Cancel</a></p>
      </section>`,
      403,
      false,
      "passkey",
    );
  };

  /** A rule isn't met, or a plugin has a warning to read first. What was written is safe in the draft. */
  const stopped = (c: Context, err: PublishStopped) => {
    return page(
      c,
      "Not published yet",
      html`<section class="card narrow" role="alert">
        <h1>“${err.title}” isn't published yet</h1>
        ${err.unmet.length ? html`<p>Your site asks for this before anything goes live:</p><ul>${err.unmet.map((u) => html`<li>${u.fix}</li>`)}</ul>` : ""}
        ${err.stops.map((s) => html`<p>The <strong>${s.plugin}</strong> plugin says:</p><ul>${s.reasons.map((r) => html`<li>${r}</li>`)}</ul>`)}
        <p class="muted">It's saved as a draft. Nothing on your site changed.</p>
        <div class="actions"><a class="button primary" href="/admin/edit/${err.id}">Fix it</a>
        ${err.unmet.length ? "" : html`<form method="post" action="/admin/publish/${err.id}" class="inline">${hidden(c)}<button name="anyway" value="1">Publish anyway</button></form>`}</div>
        ${
          err.unmet.length
            ? broker.maySetPublishRules(me())
              ? html`<p class="muted">Is a rule too strict? <a href="/admin/rules">Change what's asked for</a></p>`
              : html`<p class="muted">Is a rule too strict? Someone who manages the site can change it.</p>`
            : ""
        }
      </section>`,
      409,
    );
  };
  const fail = (c: Context, err: unknown) => {
    if (!isContentFlurryError(err)) throw err;
    if (err.code === "CF-AUTH008") return confirmFirst(c, err);
    if (err instanceof PublishStopped) return stopped(c, err);
    const p = toProblem(err);
    return page(
      c,
      p.title,
      html`<section class="card error" role="alert">
        <p class="eyebrow">${p.title}</p>
        <h1>${p.detail}</h1>
        <p>${p.fix}</p>
        <p class="muted">Code ${p.code}</p>
        <p><a href="/admin">Back to the admin</a></p>
      </section>`,
      p.status,
    );
  };

  /** Said before a form is filled in, not after it's sent. */
  const notFor = (c: Context, action: string, permission: string) =>
    fail(c, new ContentFlurryError("CF-AUTH001", { principal: me().name, action, permission }));

  app.get("/admin/admin.css", (c) =>
    c.body(adminCss, 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    }),
  );
  app.get("/admin/editor.js", (c) =>
    c.body(editorJs, 200, {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    }),
  );

  app.get("/admin/admin.js", (c) =>
    c.body(adminJs, 200, {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    }),
  );

  app.get("/admin/passkey.js", (c) =>
    c.body(passkeyJs, 200, {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    }),
  );

  // ---------- passkeys: signing in (before anyone is signed in) ----------
  const passkeys = new Passkeys(broker, now);
  const rp = (c: Context): Relying => {
    const url = new URL(originOf(c));
    return { rpID: url.hostname, origin: url.origin };
  };
  const from = (c: Context) => (c.get("visitor" as never) as string | undefined) ?? "local";
  // A refused burst is recorded once per address every ten minutes, so an attack can't flood the log.
  const limitNoted = new Counter(1, 10 * 60_000);
  const noteLimited = (c: Context, what: string) => {
    const ip = from(c);
    if (limitNoted.full(ip, now())) return;
    limitNoted.add(ip, now());
    broker.recordSecurity({ action: "request.limited", summary: `Too many tries: ${what}`, ip });
  };
  const sameSite = (c: Context) => {
    const origin = c.req.header("origin");
    // A page in a sandbox says "null", which isn't this site either.
    return !origin || (URL.canParse(origin) && new URL(origin).host === c.req.header("host"));
  };
  const handleCookie = "cf_passkey";
  const json = (c: Context, data: unknown, status = 200) =>
    c.json(data as object, status as 200, { "Cache-Control": "no-store" });
  // A refusal for the admin's scripts, in the same format as every other error (RFC 9457).
  const problem = (c: Context, p: Problem) =>
    c.body(JSON.stringify(p), p.status as 400, {
      "Cache-Control": "no-store",
      "Content-Type": "application/problem+json",
    });

  app.post("/admin/passkey/signin/options", async (c) => {
    if (!sameSite(c))
      return problem(c, problemFor(403, "This form must be sent from the site itself."));
    if (passkeys.limited(from(c))) {
      noteLimited(c, "passkey sign-in");
      return problem(c, problemFor(429, "Too many tries. Please wait ten minutes."));
    }
    const { options, handle } = await passkeys.assertionOptions(rp(c), "signin");
    setCookie(c, handleCookie, handle, {
      httpOnly: true,
      secure: cookieOpts.secure,
      sameSite: "Strict",
      path: "/admin/passkey",
      maxAge: 300,
    });
    return json(c, { options, handle: "" });
  });
  app.post("/admin/passkey/signin", async (c) => {
    if (!sameSite(c))
      return problem(c, problemFor(403, "This form must be sent from the site itself."));
    if (passkeys.limited(from(c))) {
      noteLimited(c, "passkey sign-in");
      return problem(c, problemFor(429, "Too many tries. Please wait ten minutes."));
    }
    const body = await c.req.parseBody();
    let response: unknown;
    try {
      response = JSON.parse(String(body.credential ?? ""));
    } catch {}
    const ok = await passkeys.verifyAssertion(
      rp(c),
      getCookie(c, handleCookie) ?? "",
      "signin",
      response as never,
    );
    deleteCookie(c, handleCookie, { path: "/admin/passkey" });
    if (!ok) {
      passkeys.failed(from(c), "A passkey sign-in didn't match a passkey on this site");
      return json(
        c,
        { message: "That passkey isn't set up for this site. Ask the owner for a sign-in link." },
        401,
      );
    }
    let session: string;
    try {
      session = broker.signInWithPasskey(ok.credentialId, ok.counter, device(c), from(c));
    } catch (err) {
      if (!isContentFlurryError(err) || err.code !== "CF-AUTH012") throw err;
      broker.recordFailedSignIn(
        "Someone whose access is paused or has ended tried to sign in",
        from(c),
      );
      return json(c, { message: stoppedHelp }, 403);
    }
    setCookie(c, sessionCookie, session, cookieOpts);
    return json(c, { next: "/admin" });
  });

  app.get("/admin/login", (c) => {
    const n = c.req.query("n") ?? "";
    const t = c.req.query("t") ?? "";
    const byAgent = checkToken(secret, loginPurpose.agent, n, t, now());
    if (
      !n ||
      usedNonces.has(n) ||
      !(byAgent || checkToken(secret, loginPurpose.owner, n, t, now()))
    ) {
      broker.recordFailedSignIn("An expired, used or altered sign-in link was opened", from(c));
      return page(
        c,
        "Sign-in link expired",
        html`<section class="card"><h1>This sign-in link has expired or was already used</h1>
        <p>Ask Claude to “open the ContentFlurry admin” for a new one.</p></section>`,
        403,
      );
    }
    usedNonces.add(n);
    // The link is the owner's (only Claude and the command line can make one).
    broker.principal(ownerPrincipal);
    setCookie(
      c,
      sessionCookie,
      // A link Claude opened says nothing about who is at the keyboard, so it doesn't count as
      // confirming, unless it's the only way the owner has to sign in.
      broker.startSession(
        ownerPrincipal.id,
        device(c),
        from(c),
        !byAgent || !broker.ownerHasPasskey(),
      ),
      cookieOpts,
    );
    return c.redirect(safeNext(c.req.query("next")));
  });

  // An invite, or a sign-in link the owner made for someone. The token in the address is the secret;
  // it works once, so it's used only when the form is sent, not when the page is opened.
  app.get("/admin/invite/:token", (c) => {
    const info = broker.inviteInfo(c.req.param("token"));
    if (!info) return expiredLink(c);
    return page(
      c,
      info.existing ? "Sign in" : "Join this site",
      html`<section class="card narrow">
        <h1>${info.existing ? `Sign in as ${info.name}` : "You're invited"}</h1>
        ${
          info.existing
            ? ""
            : html`<p>You'll be able to work on this site${info.groups.length ? ` in the ${info.groups.length === 1 ? "group" : "groups"} ${info.groups.join(", ")}` : ""}, with:</p>
              <dl class="roles">${info.roles.map((r) => html`<dt>${r.name ?? label(r.id)}</dt><dd>${r.name ? r.description : (roleHelp[r.id] ?? "")}</dd>`)}</dl>${info.endsAt ? html`<p>Your access ends after ${shortDate(info.endsAt)}.</p>` : ""}`
        }
        <form method="post">
          <button class="primary">${info.existing ? "Sign in" : "Join"}</button>
        </form>
      </section>`,
      200,
      false,
      false,
      false,
    );
  });
  app.post("/admin/invite/:token", async (c) => {
    if (!sameSite(c)) return expiredLink(c);
    const body = await c.req.parseBody();
    try {
      const { session } = broker.acceptInvite(c.req.param("token"), {
        name: typeof body.name === "string" ? body.name : "",
        device: device(c),
        ip: from(c),
      });
      setCookie(c, sessionCookie, session, cookieOpts);
      return c.redirect("/admin/account?welcome=1", 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-AUTH012") {
        broker.recordFailedSignIn(
          "Someone whose access is paused or has ended tried to sign in",
          from(c),
        );
        return page(
          c,
          "Sign in",
          html`<section class="card narrow"><h1>You can't sign in right now</h1><p>${stoppedHelp}</p></section>`,
          403,
        );
      }
      broker.recordFailedSignIn("An expired or used invite link was sent", from(c));
      return expiredLink(c);
    }
  });

  const stoppedHelp = "Your access is paused or has ended. Ask the site owner or an admin.";
  const expiredLink = (c: Context) =>
    page(
      c,
      "Link expired",
      html`<section class="card narrow"><h1>This link has expired or was already used</h1>
      <p>Ask the person who sent it for a new one.</p></section>`,
      403,
    );

  // Everything below needs a session; every change also needs the CSRF token and a same-origin request.
  app.use("/admin/*", async (c, next) => {
    // Line breaks and the like: parts of an address go back out in headers, which can't hold them.
    if (/%([01][0-9a-f]|7f)/i.test(new URL(c.req.url).pathname)) return c.notFound();
    const principal = broker.sessionPrincipal(getCookie(c, sessionCookie) ?? "");
    if (!principal) {
      return page(
        c,
        "Sign in",
        html`<section class="card narrow" data-passkey-area><h1>Sign in to your site</h1>
        <p><button class="primary" data-passkey-signin hidden>Sign in with a passkey</button></p>
        <p class="muted" data-passkey-status role="status"></p>
        <p>Lost your passkey? Ask the site owner or an admin for a new sign-in link, then add a new passkey.</p>
        <p class="muted">Site owner: run <code>contentflurry setup-link</code> in a terminal where your site runs, or ask Claude to “open the ContentFlurry admin”.</p></section>`,
        401,
        false,
        "passkey",
      );
    }
    // For the server's request log: who made this request, refused or not.
    c.set("actor" as never, principal.id as never);
    if (c.req.method === "POST") {
      const body = await c.req.parseBody({ all: true });
      const sameOrigin = sameSite(c);
      if (!sameOrigin || body._csrf !== csrf(c)) {
        broker.recordSecurity({
          action: "request.refused",
          principalId: principal.id,
          target: new URL(c.req.url).pathname,
          summary: sameOrigin
            ? "A form was sent with an expired or missing check"
            : "A form was sent from another site",
          ip: from(c),
        });
        return page(
          c,
          "This form expired",
          html`<section class="card error" role="alert">
            <p class="eyebrow">Error 403</p>
            <h1>This form expired</h1>
            <p>Go back, reload the page and try again.</p>
          </section>`,
          403,
        );
      }
      const kept = typeof body._held === "string" ? takeHeld(c, body._held) : body;
      if (!kept)
        return page(
          c,
          "Fill this in again",
          html`<section class="card error" role="alert">
            <h1>Please fill this in again</h1>
            <p>What you typed was kept for ${heldMinutes} minutes, and that has passed, or your site was restarted. Nothing was changed.</p>
            <div class="actions"><a class="button primary" href="${c.req.path.split("/").slice(0, 3).join("/")}">Start again</a></div>
          </section>`,
          410,
        );
      c.set("body" as never, kept as never);
    }
    const zone = broker.query(principal, "site", { limit: 1 })[0]?.data.timezone;
    await siteZone.run(isTimeZone(zone) ? zone : undefined, () => signedIn.run(principal, next));
  });
  // A plain summary of how the site is doing, for the Site health area.
  const health = () => {
    const p = me();
    const backups = backupsOf(p);
    const last = backups[0];
    const plugins = options.plugins?.list() ?? [];
    const count = (st: string) => plugins.filter((x) => x.state.status === st).length;
    const rows: [string, string][] = [
      [
        "Last backup",
        last
          ? `${when(last.createdAt)} (${backups.length} kept, ${(backups.reduce((n, b) => n + b.bytes, 0) / 1e6).toFixed(1)} MB in all)`
          : "None yet",
      ],
      [
        "Plugins",
        plugins.length
          ? `${count("active")} on, ${count("pending")} waiting for approval, ${count("disabled")} off`
          : "None installed",
      ],
      ["Scheduled to publish", String(broker.upcoming(p, 100).length)],
      [
        "Versions kept",
        `The last ${broker.versionLimit} of each page or post, plus the live one and the draft`,
      ],
      ["Waiting for review", String(broker.needsReview(p, 1).total)],
      ...((): [string, string][] => {
        if (!broker.hasErrors(p)) return [];
        const since = new Date(now() - 86_400_000).toISOString();
        const recent = (broker.errors(p) ?? []).filter((e) => e.last >= since).length;
        return [["Errors in the last 24 hours", recent ? String(recent) : "None"]];
      })(),
      ["Node.js", process.version],
    ];
    return html`<section class="card"><h2>At a glance</h2><dl class="facts">${rows.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl></section>`;
  };

  // What a changed content type left without a place. Nothing is lost, so it says how to get it back.
  const misfits = () => {
    if (!manages()) return "";
    const list = broker.misfits(me());
    if (!list.length) return "";
    const items = (n: number) => (n === 1 ? "1 item has" : `${n} items have`);
    return html`<section class="card"><h2>Saved content without a place</h2>
      <p class="muted">A content type changed in your site's settings file, <code>contentflurry.config.ts</code>. What's below is still saved, but it doesn't show. Change the file as it says, then restart your site. If you took something out on purpose, there's nothing to do.</p>
      <ul>${list.map(
        ({
          type,
          field,
          problem,
          items: n,
          example,
        }) => html`<li><strong>${typeName(type)}${field ? html`: <code>${field}</code>` : ""}</strong><br />
          ${
            problem === "no type"
              ? html`${n === 1 ? "1 item is" : `${n} items are`} of a type the site doesn't have. To get ${n === 1 ? "it" : "them"} back, add the type <code>${type}</code> again, or turn on the plugin it belongs to.`
              : problem === "no field"
                ? html`${items(n)} something in this field, which the type doesn't have. If it has a new name, add <code>renamedFrom: "${field ?? ""}"</code> to the new field. <a href="/admin/edit/${example}">Look at one</a>`
                : html`${items(n)} something here that doesn't fit this kind of field. Put the field back the way it was, or <a href="/admin/edit/${example}">open one</a> and fill it in again.`
          }</li>`,
      )}</ul></section>`;
  };

  app.get("/admin/area/:area", (c) => {
    const area = areas().find((a) => a.href === `/admin/area/${c.req.param("area")}`);
    if (!area) return c.notFound();
    return page(
      c,
      area.label,
      html`<h1>${area.label}</h1>
        ${area.blurb ? html`<p class="muted">${area.blurb}</p>` : ""}
        ${area.label === "Site health" ? html`${health()}${misfits()}` : ""}
        <ul class="tiles">
          ${area.pages.map(
            (p) =>
              html`<li class="card"><a href="${p.href}"><strong>${p.label}</strong></a>${p.blurb ? html`<p class="muted">${p.blurb}</p>` : ""}</li>`,
          )}
        </ul>`,
    );
  });

  // Sites set up without a backup folder (such as tests) simply have no backups to report.
  const backupsOf = (p: Principal) => {
    try {
      return broker.backups(p);
    } catch {
      return [];
    }
  };

  // Home: what needs attention, each with what to do about it, or "All good".
  app.get("/admin", (c) => {
    const p = me();
    const review = broker.needsReview(p, 10);
    const soon = broker.upcoming(p, 5);
    const todo: Html[] = [];
    if (!broker.passkeys(p).length)
      todo.push(
        html`<li><div><strong>You have no passkey yet.</strong> <span class="muted">Without one you need a new sign-in link each time.</span></div><a class="button" href="/admin/account">Add a passkey</a></li>`,
      );
    if (p.role === "owner" && !broker.query(p, "site", { limit: 1 }).length)
      todo.unshift(
        html`<li><div><strong>Finish setting up your site.</strong> <span class="muted">Bring in a WordPress site, or name a new one.</span></div><a class="button primary" href="/admin/welcome?step=2">Carry on</a></li>`,
      );
    if (manages()) {
      for (const { type } of broker.typeAccess(p).filter((t) => t.choice === "new"))
        todo.push(
          html`<li><div><strong>${plural(type)} are a new kind of content.</strong> <span class="muted">Only you and admins can work with them, until you choose who else can.</span></div><a class="button" href="/admin/roles/type/${type}">Choose</a></li>`,
        );
      for (const err of options.pluginErrors?.() ?? [])
        todo.push(
          html`<li><div><strong>A plugin couldn't load.</strong> <span class="muted">${err}</span></div><a class="button" href="/admin/plugins">Open plugins</a></li>`,
        );
      for (const s of options.plugins?.list() ?? []) {
        const ready = options.pluginShelf?.update(p, s.plugin.info.name);
        if (ready)
          todo.push(
            html`<li><div><strong>${ready.label}${ready.to ? ` ${ready.to}` : ""} is ready.</strong> <span class="muted">There's a newer version of this plugin.</span></div><a class="button" href="/admin/plugins/update/${s.plugin.info.name}">See the update</a></li>`,
          );
        const [missing] = s.state.status === "active" ? missingServices(s.plugin.info.name) : [];
        if (missing && !s.unapproved.length)
          todo.push(
            html`<li><div><strong>${s.plugin.info.name} needs ${missing}.</strong> <span class="muted">Until you add it, part of it doesn't work.</span></div><a class="button" href="/admin/plugins/${s.plugin.info.name}/settings#services">Add it</a></li>`,
          );
        if (s.state.status === "disabled" && s.state.lastError)
          todo.push(
            html`<li><div><strong>${s.plugin.info.name} turned itself off</strong> after failing several times. <span class="muted">${s.state.lastError}</span></div><a class="button" href="/admin/plugins">Check and turn it back on</a></li>`,
          );
        else if (s.state.status === "pending" || s.unapproved.length)
          todo.push(
            html`<li><div><strong>${s.plugin.info.name} is waiting for your approval.</strong> <span class="muted">It does nothing until you approve what it asks for.</span></div><a class="button" href="/admin/plugins">Review</a></li>`,
          );
      }
      for (const x of broker.scheduleTroubles(p))
        todo.push(
          html`<li><div><strong>“${x.title}” ${x.live ? "went live on schedule with a warning" : "didn't go live on schedule"}.</strong> <span class="muted">${x.why}</span></div><a class="button" href="/admin/edit/${x.id}">Open it</a></li>`,
        );
      const ideas = broker.maySetPublishRules(p)
        ? broker.ownRules(p).filter((r) => r.waiting).length
        : 0;
      if (ideas)
        todo.push(
          html`<li><div><strong>${ideas === 1 ? "A rule for publishing is" : `${ideas} rules for publishing are`} suggested.</strong> <span class="muted">Nothing changes until you turn ${ideas === 1 ? "it" : "them"} on.</span></div><a class="button" href="/admin/rules">Decide</a></li>`,
        );
      for (const x of broker.pluginProblems(p))
        todo.push(
          html`<li><div><strong>The ${x.plugin} plugin couldn't finish ${x.count === 1 ? "something" : `${x.count} things`}.</strong> <span class="muted">${x.problem}</span></div><a class="button" href="/admin/plugins#plugin-${x.plugin}">Check it</a></li>`,
        );
      const release = newRelease();
      if (release)
        todo.push(
          html`<li><div><strong>ContentFlurry ${release.version} is ready.</strong> <span class="muted">${release.security ? "It fixes a security problem, so update soon." : "See what's new and how to update."}</span></div><a class="button ${release.security ? "primary" : ""}" href="/admin/updates">See the update</a></li>`,
        );
      else if (options.updates && broker.updateCheck(p).wanted === null)
        todo.push(
          html`<li><div><strong>Want to hear about new versions?</strong> <span class="muted">They bring security fixes. Once a day your site would ask npm for the newest version number, and send nothing about you or your visitors.</span></div><form method="post" action="/admin/updates/check" class="inline actions">${hidden(c)}<input type="hidden" name="from" value="home" /><button class="primary" name="on" value="1">Yes, tell me</button><button name="on" value="0">No</button></form></li>`,
        );
      const lost = homeless();
      if (lost.length)
        todo.push(
          html`<li><div><strong>${andList(lost.map((x) => x.label))} ${lost.length === 1 ? "isn't" : "aren't"} showing.</strong> <span class="muted">${missingPlaces(lost)}</span></div><a class="button" href="/admin/places">Choose a place</a></li>`,
        );
      const newer = options.themes?.update?.(p);
      if (newer)
        todo.push(
          html`<li><div><strong>${newer.name}${newer.to ? ` ${newer.to}` : ""} is ready.</strong> <span class="muted">There's a newer version of your theme. Look at it before you use it.</span></div><a class="button" href="/admin/theme/update">See the update</a></li>`,
        );
      for (const w of broker.webhooks(p))
        if (w.stopped && w.stopped !== "paused")
          todo.push(
            html`<li><div><strong>The webhook ${w.name} has stopped.</strong> <span class="muted">${w.stopped === "maker" ? "Whoever set it up can't manage the site now." : "Its tool didn't answer."}</span></div><a class="button" href="/admin/webhooks/${w.id}">Check it</a></li>`,
          );
      const mail = broker.mailSettings(p);
      if (mail?.problem)
        todo.push(
          html`<li><div><strong>Email isn't going out.</strong> <span class="muted">${mail.problem}.</span></div><a class="button" href="/admin/email">Check it</a></li>`,
        );
      const cdn = options.cdn ? broker.cdn(p) : null;
      if (cdn?.problem)
        todo.push(
          html`<li><div><strong>Cloudflare may show old pages.</strong> <span class="muted">${cdn.problem}.</span></div><a class="button" href="/admin/cdn">Check it</a></li>`,
        );
      const away = options.offsite ? broker.offsite(p) : null;
      if (away?.problem || (away && !away.on))
        todo.push(
          away.on
            ? html`<li><div><strong>Backups aren't reaching your storage.</strong> <span class="muted">${away.problem}.</span></div><a class="button" href="/admin/backups">Check it</a></li>`
            : html`<li><div><strong>Finish setting up backups off your server.</strong> <span class="muted">Nothing is sent until you've saved your recovery key.</span></div><a class="button" href="/admin/backups">Finish</a></li>`,
        );
      const last = backupsOf(p)[0];
      const days = last
        ? (now() - Date.parse(last.createdAt)) / 86_400_000
        : Number.POSITIVE_INFINITY;
      if (days > 2)
        todo.push(
          html`<li><div><strong>${last ? `The last backup is ${Math.floor(days)} days old.` : "There's no backup yet."}</strong> <span class="muted">Backups run daily while the site is running.</span></div>${button(c, "/admin/backups/now", "Back up now", "primary")}</li>`,
        );
    }
    const talking = options.sendMail ? broker.comments.waitingFor(p) : 0;
    if (talking)
      todo.push(
        html`<li><div><strong>${talking === 1 ? "A comment is" : `${talking} comments are`} waiting.</strong> <span class="muted">Nobody sees ${talking === 1 ? "it" : "them"} until you approve ${talking === 1 ? "it" : "them"}.</span></div><a class="button" href="/admin/comments">Read ${talking === 1 ? "it" : "them"}</a></li>`,
      );
    const helping = seesMembers() ? broker.members.waitingForHelp() : 0;
    if (helping)
      todo.push(
        html`<li><div><strong>${helping === 1 ? "A member needs" : `${helping} members need`} help signing in.</strong> <span class="muted">They lost their passkey.</span></div><a class="button" href="/admin/members?show=help">See who</a></li>`,
      );
    let noAlt = 0;
    try {
      noAlt = broker.listMedia(p, { missingAlt: true, limit: 1 }).total;
    } catch {}
    if (noAlt)
      todo.push(
        html`<li><div><strong>${noAlt} image${noAlt === 1 ? " has" : "s have"} no description.</strong> <span class="muted">Descriptions help people who use screen readers, and search engines.</span></div><a class="button" href="/admin/media?missing=alt">Add descriptions</a></li>`,
      );

    // Summary cards: a quick count of what's on the site, each a link to the list behind it.
    const count = (type: string, status?: "draft" | "live" | "changes" | "scheduled") => {
      try {
        return broker.browse(p, type, { ...(status ? { status } : {}), pageSize: 1 }).total;
      } catch {
        return null;
      }
    };
    const stat = (href: string, label: string, value: number | string, note: string, kind = "") =>
      html`<a class="stat ${kind}" href="${href}"><span class="stat-label">${label}</span><strong>${value}</strong><span class="muted">${note}</span></a>`;
    const stats: Html[] = [];
    for (const [type, name] of [
      ["post", "Posts"],
      ["page", "Pages"],
    ] as const) {
      const all = count(type);
      if (all === null) continue;
      const drafts = count(type, "draft") ?? 0;
      stats.push(
        stat(
          `/admin/content/${type}`,
          name,
          all,
          drafts ? `${drafts} draft${drafts === 1 ? "" : "s"}` : "No drafts",
        ),
      );
    }
    stats.push(
      stat(
        "#review",
        "To review",
        review.total,
        review.total ? "Drafts to look over" : "Nothing waiting",
      ),
    );
    stats.push(
      stat(
        "#coming-up",
        "Scheduled",
        soon.length,
        soon[0] ? `Next ${localTime(soon[0].at)}` : "Nothing scheduled",
      ),
    );
    if (manages()) {
      const last = backupsOf(p)[0];
      stats.push(
        stat(
          "/admin/backups",
          "Last backup",
          last ? shortDate(last.createdAt) : "None",
          last ? "Daily while running" : "None yet: make one now",
          "wide",
        ),
      );
    }

    return page(
      c,
      "Home",
      html`<div class="page-head"><h1>Your site</h1>${count("post") !== null && broker.may(p, "create", { type: "post" }) ? html`<a class="button primary" href="/admin/new/post">${icon("Add")}New post</a>` : ""}</div>
        <div class="stats">${stats}</div>
        <section class="card">
          <h2>Needs your attention</h2>
          ${todo.length ? html`<ul class="list attention">${todo}</ul>` : html`<p><strong>All good.</strong> <span class="muted">Nothing needs you right now.</span></p>`}
        </section>
        <section class="card" id="review">
          <h2>Waiting for review (${review.total})</h2>
          ${
            review.total
              ? html`<ul class="list">${review.docs.map(
                  ({ doc, by }) =>
                    html`<li><div><a href="/admin/edit/${doc.id}"><strong>${String(doc.data.title ?? doc.slug ?? "Untitled")}</strong></a>
                      <div class="muted">${singular(doc.type)} by ${by}, ${when(doc.updatedAt)}</div></div>
                      <a class="button" href="/admin/edit/${doc.id}">Review</a></li>`,
                )}</ul>
                ${review.total > review.docs.length ? html`<p class="muted">And ${review.total - review.docs.length} more.</p>` : ""}`
              : html`<p class="muted">Nothing waiting. Drafts from Claude, plugins or contributors show up here until someone publishes them.</p>`
          }
        </section>
        ${
          soon.length
            ? html`<section class="card" id="coming-up"><h2>Coming up</h2><ul class="list">${soon.map(
                ({ doc, at }) =>
                  html`<li><a href="/admin/edit/${doc.id}">${String(doc.data.title ?? doc.slug ?? "Untitled")}</a> <span class="muted">publishes ${localTime(at)}</span></li>`,
              )}</ul></section>`
            : ""
        }`,
    );
  });

  const statuses = [
    ["", "All"],
    ["draft", "Drafts"],
    ["scheduled", "Scheduled"],
    ["changes", "Live, with changes"],
    ["live", "Live"],
    ["unpublished", "Unpublished"],
  ] as const;
  const sorts = [
    ["updated", "Recently changed"],
    ["created", "Newest"],
    ["title", "Title A–Z"],
  ] as const;

  // What people sent through a plugin's form, such as messages. It's read and cleared out here, never
  // edited or published, so it's a list of its own with everything in view.
  const collectedFields = (type: string) => {
    const def = broker.types[type];
    const title = def?.title ?? "title";
    const fields = Object.keys(def?.fields ?? {}).filter((f) => broker.sees(me(), type, f));
    return {
      title,
      rest: fields.filter((f) => f !== title),
      name: (f: string) => def?.fields[f]?.label ?? label(f),
    };
  };
  const textOf = (v: unknown) =>
    v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);

  app.get("/admin/collected/:type", (c) => {
    const type = c.req.param("type").replace(/\.csv$/, "");
    if (!broker.isPrivateType(type)) return c.notFound();
    try {
      const { title, rest, name } = collectedFields(type);
      const fields = [title, ...rest];
      return csv(c, type.replaceAll("_", "-"), [
        ["received", ...fields.map(name)],
        ...broker
          .exportCollected(me(), type)
          .map((d) => [d.createdAt, ...fields.map((f) => textOf(d.data[f]))]),
      ]);
    } catch (err) {
      return fail(c, err);
    }
  });

  const collected = (c: Context, type: string) => {
    const q = c.req.query("q") ?? "";
    const step = 50;
    const shown = Math.min(
      Math.max(Number.parseInt(c.req.query("shown") ?? "", 10) || step, step),
      1000,
    );
    try {
      const { docs, total } = broker.browse(me(), type, {
        search: q,
        sort: "created",
        pageSize: shown,
      });
      const { title, rest, name } = collectedFields(type);
      const many = plural(type).toLowerCase();
      const view = new URLSearchParams(q ? { q } : {}).toString();
      return page(
        c,
        plural(type),
        html`<div class="page-head"><div><h1>${plural(type)}</h1>
            <p class="lede">${total === 1 ? `1 ${singular(type)}` : `${total} ${many}`}${q ? ` for “${q}”` : ""}. Only people who manage the site can see ${total === 1 ? "it" : "them"}.</p></div>
            ${total ? html`<a class="button" href="/admin/collected/${type}.csv" download>Download CSV</a>` : ""}</div>
          ${
            total || q
              ? html`<form method="get" class="toolbar" role="search" aria-label="Find ${many}">
                  <label class="search">${icon("Search")}<span class="visually-hidden">Search by ${name(title).toLowerCase()}</span><input type="search" name="q" value="${q}" placeholder="Search by ${name(title).toLowerCase()}" /></label>
                  <button>Search</button>${q ? html`<a class="clear" href="/admin/content/${type}">Clear</a>` : ""}</form>`
              : ""
          }
          ${
            docs.length
              ? html`<form method="post" action="/admin/bulk/${type}" class="card flush">${hidden(c)}<input type="hidden" name="view" value="${view}" />
                  <ul class="collected">${docs.map((d) => {
                    const head = textOf(d.data[title]) || "(empty)";
                    const extra = rest.filter((f) => textOf(d.data[f]));
                    return html`<li><label class="pick"><input type="checkbox" name="ids" value="${d.id}" aria-label="Select ${head}, ${when(d.createdAt)}" /></label>
                      <div class="grow"><p class="collected-head"><strong>${/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(head) ? html`<a href="mailto:${encodeURIComponent(head).replace("%40", "@")}">${head}</a>` : head}</strong> <span class="muted">${when(d.createdAt)}</span></p>
                      ${extra.length ? html`<dl>${extra.map((f) => html`<dt>${name(f)}</dt><dd>${textOf(d.data[f])}</dd>`)}</dl>` : ""}</div></li>`;
                  })}</ul>
                  <div class="collected-foot"><button name="action" value="trash">Move selected to trash</button></div>
                </form>
                ${docs.length < total ? html`<p><a class="button" href="/admin/content/${type}?${new URLSearchParams({ ...(q ? { q } : {}), shown: String(shown + step) }).toString()}">Load more</a></p>` : ""}`
              : html`<section class="card empty"><p><strong>${q ? "Nothing matches." : `No ${many} yet.`}</strong></p><p class="muted">${q ? "Try another search, or clear it to see all." : "They show up here as soon as someone fills in the form on your site."}</p></section>`
          }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  };

  /** A list's search and filters, as its address has them. Only known settings are kept. */
  const listQuery = (query: string, also: string[] = []) => {
    const view = new URLSearchParams(query);
    for (const key of [...view.keys()])
      if (!["q", "author", "status", "sort", ...also].includes(key) && !/^in_\w+$/.test(key))
        view.delete(key);
    return view;
  };

  // Searches and filters people kept for this list, and a way to keep the one that's open.
  const views = (c: Context, type: string, query: string) => {
    const all = broker.savedViews(me(), type);
    const open = all.find((v) => v.query === query);
    if (!all.length && !query) return "";
    return html`<div class="views">
      ${all.length ? html`<nav aria-label="Saved views">${all.map((v) => html`<a data-swap class="view" href="/admin/content/${type}?${v.query}" ${v === open ? html`aria-current="true"` : ""}>${v.name}${v.shared ? html`<span class="visually-hidden"> (shared)</span>` : ""}</a>`)}</nav>` : ""}
      ${
        open
          ? open.mine
            ? html`<form method="post" action="/admin/views/remove/${type}" class="inline">${hidden(c)}<input type="hidden" name="id" value="${open.id}" /><input type="hidden" name="query" value="${query}" />
                <button class="quiet small" ${open.shared ? html`data-confirm="Remove this view for everyone?"` : ""}>Remove this view</button></form>`
            : ""
          : query
            ? html`<details class="view-save"><summary>Save this view</summary><form method="post" action="/admin/views/${type}">${hidden(c)}<input type="hidden" name="query" value="${query}" />
                <label>Name <input name="name" maxlength="60" required placeholder="Such as My drafts" autocomplete="off" /></label>
                <label class="toggle"><input type="checkbox" name="shared" value="1" /> For everyone who works here</label>
                <button class="primary">Save view</button></form></details>`
            : ""
      }
    </div>`;
  };
  app.post("/admin/views/:type", (c) => {
    const type = c.req.param("type");
    const { name, query, shared } = formData(c);
    const view = listQuery(String(query ?? ""));
    try {
      broker.saveView(me(), type, {
        name: String(name ?? ""),
        query: view.toString(),
        shared: shared === "1",
      });
      view.set("done", "viewSaved");
      return c.redirect(`/admin/content/${type}?${view}`, 303);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/views/remove/:type", (c) => {
    const { id, query } = formData(c);
    const view = listQuery(String(query ?? ""));
    try {
      broker.removeView(me(), String(id ?? ""));
      view.set("done", "viewRemoved");
      return c.redirect(`/admin/content/${c.req.param("type")}?${view}`, 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/content/:type", (c) => {
    const type = c.req.param("type");
    if (broker.isPrivateType(type)) return collected(c, type);
    const q = c.req.query("q") ?? "";
    const status = statuses.find(([v]) => v === c.req.query("status"))?.[0] ?? "";
    const sort = sorts.find(([v]) => v === c.req.query("sort"))?.[0] ?? "updated";
    // "Load more" shows the next 50 under the ones already shown; it's a plain link, so it works without scripts.
    const step = 50;
    const shown = Math.min(
      Math.max(Number.parseInt(c.req.query("shown") ?? "", 10) || step, step),
      1000,
    );
    // One filter for each field that links to several things: categories and tags on posts, and
    // the same for types a site adds. In the address as in_<field>, so it can't clash.
    const filters = Object.entries(broker.types[type]?.fields ?? {}).flatMap(([field, f]) => {
      if (f.kind !== "reference" || !f.many || !broker.sees(me(), type, field)) return [];
      try {
        const options = broker.choices(me(), f.to).sort((a, b) => a.name.localeCompare(b.name));
        const asked = c.req.query(`in_${field}`) ?? "";
        const value = asked === "none" || options.some((o) => o.id === asked) ? asked : "";
        return options.length ? [{ field, to: f.to, options, value }] : [];
      } catch {
        return []; // A role that can't see them doesn't get the filter.
      }
    });
    const linked = Object.fromEntries(
      filters.filter((f) => f.value).map((f) => [f.field, f.value]),
    );
    // Shown for types that have an author, and wherever more than one person has made something.
    const authors = (() => {
      try {
        const all = broker.authors(me(), type).map((a) => ({ id: a.id, name: who(a.id) }));
        return all.length > 1 || (all.length && broker.types[type]?.fields.author) ? all : [];
      } catch {
        return []; // The list itself says what's wrong.
      }
    })();
    const author = authors.find((a) => a.id === c.req.query("author"))?.id ?? "";
    const link = (changes: Record<string, string | number>) => {
      const params = new URLSearchParams({
        q,
        author,
        ...Object.fromEntries(Object.entries(linked).map(([k, v]) => [`in_${k}`, v])),
        status,
        sort,
        shown: String(shown),
        ...Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, String(v)])),
      });
      for (const [k, v] of [...params])
        if (!v || (k === "sort" && v === "updated") || (k === "shown" && v === String(step)))
          params.delete(k);
      const query = params.toString();
      return `/admin/content/${type}${query ? `?${query}` : ""}`;
    };
    try {
      const { docs, total, scheduled } = broker.browse(me(), type, {
        search: q,
        ...(status ? { status } : {}),
        linked,
        author,
        sort,
        pageSize: shown,
      });
      // Counts for the status chips; each is one quick count query.
      const counts = Object.fromEntries(
        statuses.map(([v]) => [
          v,
          broker.browse(me(), type, {
            search: q,
            linked,
            author,
            ...(v ? { status: v } : {}),
            pageSize: 1,
          }).total,
        ]),
      );
      const filtered = Boolean(q || status || author || Object.keys(linked).length);
      // What each item is filed under, so a bulk change can be seen: a column for each filter.
      const idsOf = (d: Doc, field: string) =>
        (Array.isArray(d.data[field]) ? d.data[field] : []) as string[];
      const columns = filters.map((f) => ({
        field: f.field,
        names: new Map(
          broker
            .choices(me(), f.to, [...new Set(docs.flatMap((d) => idsOf(d, f.field)))])
            .map((o) => [o.id, o.name]),
        ),
      }));
      const filedUnder = (d: Doc) =>
        columns.map(({ field, names }) => {
          const found = idsOf(d, field).flatMap((id) => {
            const name = names.get(id);
            return name ? [{ id, name }] : [];
          });
          // A draft this person can't see.
          const missing = idsOf(d, field).length - found.length;
          return html`<td class="filed${found.length || missing ? "" : " none"}" data-label="${label(field)}">${
            found.length || missing
              ? html`${found.map(
                  (o, i) =>
                    html`${i ? ", " : ""}<a data-swap href="${link({ [`in_${field}`]: o.id, shown: step })}">${o.name}</a>`,
                )}${missing ? html`<span class="muted">${found.length ? ", " : ""}${missing} not available</span>` : ""}`
              : html`<span class="muted" aria-hidden="true">–</span><span class="visually-hidden">None</span>`
          }</td>`;
        });
      return page(
        c,
        plural(type),
        html`<div class="page-head">
            <div><h1>${plural(type)}</h1>
            <p class="lede">${counts[""] === 1 ? `1 ${singular(type).toLowerCase()}` : `${counts[""]} ${plural(type).toLowerCase()}`}${counts.draft ? ` · ${counts.draft} draft${counts.draft === 1 ? "" : "s"}` : ""}${counts.scheduled ? ` · ${counts.scheduled} scheduled` : ""}</p></div>
            ${broker.may(me(), "create", { type }) ? html`<a class="button primary" href="/admin/new/${type}">${icon("Add")}New ${singular(type).toLowerCase()}</a>` : ""}
          </div>
          <form method="get" class="toolbar" role="search" data-instant aria-label="Find ${plural(type).toLowerCase()}">
            <label class="search">${icon("Search")}<span class="visually-hidden">Search</span><input type="search" name="q" value="${q}" placeholder="Search ${plural(type).toLowerCase()}" /></label>
            <input type="hidden" name="status" value="${status}" />
            ${filters.map(
              (
                f,
              ) => html`<label class="sort"><span class="visually-hidden">${label(f.field)}</span><select name="in_${f.field}">
                <option value="">All ${label(f.field).toLowerCase()}</option>
                ${f.options.map((o) => html`<option value="${o.id}" ${o.id === f.value ? "selected" : ""}>${o.name}</option>`)}
                <option value="none" ${f.value === "none" ? "selected" : ""}>No ${label(f.field).toLowerCase()}</option>
              </select></label>`,
            )}
            ${
              authors.length
                ? html`<label class="sort"><span class="visually-hidden">Author</span><select name="author">
                    <option value="">All authors</option>
                    ${authors.map((a) => html`<option value="${a.id}" ${a.id === author ? "selected" : ""}>${a.name}</option>`)}
                  </select></label>`
                : ""
            }
            <label class="sort"><span class="visually-hidden">Sort</span><select name="sort">${sorts.map(([v, l]) => html`<option value="${v}" ${v === sort ? "selected" : ""}>${l}</option>`)}</select></label>
            <button class="apply">Apply</button>
            ${filtered || sort !== "updated" ? html`<a class="clear" href="/admin/content/${type}">Clear</a>` : ""}
          </form>
          <div data-results>
          ${views(c, type, link({ shown: step }).split("?")[1] ?? "")}
          <nav class="chips" aria-label="Show">
            ${statuses
              .filter(([v]) => !v || counts[v] || v === status)
              .map(
                ([v, l]) =>
                  html`<a data-swap href="${link({ status: v, shown: step })}" ${v === status ? html`aria-current="true"` : ""}>${l} <b>${counts[v]}</b></a>`,
              )}
          </nav>
          ${
            docs.length
              ? html`<form method="post" action="/admin/bulk/${type}" class="card flush">
                  ${hidden(c)}<input type="hidden" name="view" value="${link({}).split("?")[1] ?? ""}" />
                  <table class="table selectable ${columns.length ? "has-filed" : ""}">
                    <thead><tr><th class="pick"><label><input type="checkbox" data-select-all /> <span>Select all ${docs.length} shown</span></label></th><th>Title</th><th>Status</th><th>Author</th>${columns.map((f) => html`<th>${label(f.field)}</th>`)}<th>Updated</th></tr></thead>
                    <tbody>${docs.map((d, i) => row(d, scheduled.has(d.id), i + 1, filedUnder(d)))}</tbody>
                  </table>
                  <div class="bulk">
                    <span class="bulk-count" aria-hidden="true"></span>
                    <label>With selected <select name="action">
                      <option value="publish">Publish</option>
                      <option value="unpublish">Unpublish</option>
                      ${organizers(type).map(
                        (o) => html`<option value="add:${o.field}">Add ${o.one}</option>
                          <option value="remove:${o.field}">Remove ${o.one}</option>`,
                      )}
                      <option value="trash">Move to trash</option>
                    </select></label>
                    ${organizers(type).map(
                      (
                        o,
                      ) => html`<label class="bulk-target" data-field="${o.field}">${label(o.one)} <select name="to_${o.field}" aria-label="${label(o.one)}">
                        <option value="">Choose a ${o.one}</option>
                        ${o.options.map((x) => html`<option value="${x.id}">${x.name}</option>`)}
                      </select></label>`,
                    )}
                    <button class="primary" data-confirm="Apply this to the selected items?" data-bulk>Apply</button>
                    <span class="muted" role="status">${total === 1 ? "1 item" : `${total} items`}${docs.length < total ? `, showing ${docs.length}` : ""}</span>
                  </div>
                </form>`
              : html`<section class="card empty"><p><strong>${filtered ? "Nothing matches." : `No ${plural(type).toLowerCase()} yet.`}</strong></p><p class="muted">${filtered ? "Try another search or show all." : html`Write one yourself, or ask Claude to draft one for you.`}</p>${filtered ? html`<a class="button" href="/admin/content/${type}">Show all</a>` : broker.may(me(), "create", { type }) ? html`<a class="button primary" href="/admin/new/${type}">New ${singular(type).toLowerCase()}</a>` : ""}</section>`
          }
          ${
            docs.length < total && shown < 1000
              ? html`<p class="pager"><a class="button" data-swap href="${link({ shown: shown + step })}#n${docs.length + 1}">Load ${Math.min(step, total - docs.length)} more</a></p>`
              : ""
          }
          </div>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // The fields that group items, such as categories and tags, with what can be picked for each.
  const organizers = (type: string) => {
    if (!broker.may(me(), "write", { type })) return [];
    const { edit } = broker.fieldAccess(me(), { type });
    return Object.entries(broker.types[type]?.fields ?? {}).flatMap(([field, f]) => {
      if (f.kind !== "reference" || !f.many || !covers(edit, field)) return [];
      const options = broker.choices(me(), f.to).sort((a, b) => a.name.localeCompare(b.name));
      return options.length ? [{ field, one: singular(f.to), options }] : [];
    });
  };

  // Adds or removes one category, tag or the like. An item that's live with nothing waiting stays
  // live with the change; one with unpublished changes keeps them, so they don't go live by
  // surprise. Says whether the change still has to be published.
  const organize = (d: Doc, field: string, add: boolean, target: string): boolean => {
    const had = (Array.isArray(d.data[field]) ? d.data[field] : []) as unknown[];
    if (had.includes(target) === add) return false;
    const next = add ? [...had, target] : had.filter((x) => x !== target);
    if (d.publishedVersionId && !d.draftVersionId && broker.may(me(), "publish", { id: d.id }))
      broker.confirmBefore(me(), [`content:publish:${d.type}`], "change live items");
    broker.updateDraft(
      me(),
      d.id,
      { [field]: next },
      { baseVersionId: d.versionId, message: "Organized in bulk" },
    );
    if (!d.publishedVersionId) return false;
    const mayPublish = broker.may(me(), "publish", { id: d.id });
    if (d.draftVersionId || !mayPublish) return true;
    broker.publish(me(), d.id);
    return false;
  };

  // Bulk actions ask once, naming how many and which, then run each as its own audited change.
  const organizeNote =
    "Live items change on the site straight away, unless they have unpublished changes or you can't publish them. Those are saved as drafts.";
  const bulkVerbs = { publish: "Publish", unpublish: "Unpublish", trash: "Move to trash" } as const;
  app.post("/admin/bulk/:type", (c) => {
    const type = c.req.param("type");
    const body = formData(c);
    const chosen = String(body.action ?? "");
    const action = chosen as keyof typeof bulkVerbs;
    // "add:categories" with to_categories=<id>, for a field and item this person can pick.
    const [way, field = ""] = chosen.split(":");
    const organizer =
      way === "add" || way === "remove"
        ? organizers(type).find((o) => o.field === field)
        : undefined;
    const target = organizer?.options.find((o) => o.id === body[`to_${field}`]);
    const ids = [body.ids ?? []].flat().map(String).slice(0, 1000);
    // Back to the same search, filter and length of list. Only known settings are passed on.
    const view = listQuery(typeof body.view === "string" ? body.view : "", ["shown"]);
    const list = (done = "") => {
      const params = new URLSearchParams(view);
      if (done) params.set("done", done);
      return `/admin/content/${type}${params.size ? `?${params}` : ""}`;
    };
    if ((!Object.hasOwn(bulkVerbs, action) && !target) || !ids.length) return c.redirect(list());
    const docs = ids.flatMap((id) => {
      try {
        const d = broker.get(me(), id, { draft: true });
        return d.type === type ? [d] : [];
      } catch {
        return [];
      }
    });
    if (!docs.length) return c.redirect(list());
    if (body.confirm !== "yes") {
      const what =
        docs.length === 1
          ? `1 ${singular(type).toLowerCase()}`
          : `${docs.length} ${plural(type).toLowerCase()}`;
      const ask = target
        ? `${way === "add" ? "Add" : "Remove"} ${target.name} ${way === "add" ? "to" : "from"} ${what}`
        : `${bulkVerbs[action]} ${what}`;
      return page(
        c,
        "Confirm",
        html`<h1>${ask}?</h1>
          <section class="card stack">
            <ul>${docs.map((d) => html`<li>${String(d.data[broker.types[type]?.title ?? "title"] ?? d.data.name ?? "(untitled)")}</li>`)}</ul>
            ${action === "trash" ? html`<p class="muted">You can bring them back from the trash for ${trashDays} days.</p>` : ""}
            ${target ? html`<p class="muted">${organizeNote}</p>` : ""}
            <form method="post" action="/admin/bulk/${type}" class="inline">
              ${hidden(c)}<input type="hidden" name="action" value="${chosen}" />${target ? html`<input type="hidden" name="to_${field}" value="${target.id}" />` : ""}<input type="hidden" name="confirm" value="yes" /><input type="hidden" name="view" value="${view.toString()}" />
              ${docs.map((d) => html`<input type="hidden" name="ids" value="${d.id}" />`)}
              <button class="primary">${ask}</button>
            </form>
            <p><a href="${list()}">Cancel</a></p>
          </section>`,
      );
    }
    const failed: string[] = [];
    let waiting = false;
    for (const d of docs) {
      try {
        if (target) waiting = organize(d, field, way === "add", target.id) || waiting;
        else if (action === "publish") {
          if (d.draftVersionId) broker.publish(me(), d.id);
        } else if (action === "unpublish") {
          if (d.publishedVersionId) broker.unpublish(me(), d.id);
        } else broker.trash(me(), d.id);
      } catch (err) {
        // It's asked before the first one changes, and sending the form again skips any already done.
        if (isContentFlurryError(err) && err.code === "CF-AUTH008") return fail(c, err);
        failed.push(
          `${String(d.data.title ?? d.id)}: ${isContentFlurryError(err) ? err.message : "failed"}`,
        );
      }
    }
    if (!failed.length)
      return c.redirect(list(action === "trash" ? "trashed" : waiting ? "bulkWaiting" : "bulk"));
    return page(
      c,
      "Some changes failed",
      html`<h1>Some changes failed</h1>
        <section class="card"><p>The others were done. These weren't:</p><ul>${failed.map((f) => html`<li>${f}</li>`)}</ul>
        <p><a href="${list()}">Back to ${plural(type).toLowerCase()}</a></p></section>`,
      400,
    );
  });

  app.get("/admin/singleton/:type", (c) => {
    const type = c.req.param("type");
    const existing = broker.query(me(), type, { drafts: true, limit: 1 })[0];
    return c.redirect(existing ? `/admin/edit/${existing.id}` : `/admin/new/${type}`);
  });

  app.get("/admin/new/:type", (c) => {
    const type = c.req.param("type");
    const def = broker.types[type];
    if (!def) return c.notFound();
    if (!broker.may(me(), "create", { type }))
      return notFor(c, `make a ${singular(type).toLowerCase()}`, `content:write:${type}`);
    const visual = c.req.query("markdown") === undefined;
    return page(
      c,
      `New ${singular(type)}`,
      editor(c, type, def, null, visual),
      200,
      type === "design",
      visual,
    );
  });

  // Two versions side by side: rich text with words added and removed marked, other fields as
  // before and after. Defaults to the version before the current one against the current one.
  app.get("/admin/versions/:id", (c) => {
    try {
      const doc = broker.get(me(), c.req.param("id"), { draft: true });
      const def = broker.types[doc.type] as TypeDef;
      const history = broker.history(me(), doc.id);
      const current = history.find((v) => v.current) ?? history[0];
      const to = history.find((v) => v.id === c.req.query("to")) ?? current;
      const from =
        history.find((v) => v.id === c.req.query("from")) ??
        history[history.findIndex((v) => v.id === to?.id) + 1] ??
        to;
      if (!to || !from) return c.notFound();
      const before = broker.versionContent(me(), doc.id, from.id);
      const after = broker.versionContent(me(), doc.id, to.id);
      const name = (v: (typeof history)[number]) =>
        `${when(v.createdAt)}, ${who(v.createdBy)}${v.published ? " (live)" : ""}${v.current ? " (current)" : ""}`;
      const show = (value: unknown): string =>
        value === null || value === undefined || value === ""
          ? ""
          : typeof value === "string" || typeof value === "number" || typeof value === "boolean"
            ? String(value)
            : JSON.stringify(value);
      const changes = Object.entries(def.fields).flatMap(([field, f]) => {
        const a =
          f.kind === "richText" ? docToMarkdown(before[field] ?? null) : show(before[field]);
        const b = f.kind === "richText" ? docToMarkdown(after[field] ?? null) : show(after[field]);
        if (a === b) return [];
        const title = f.label ?? label(field);
        if (f.kind === "richText" || (f.kind === "text" && f.multiline)) {
          return [
            html`<section class="card diff"><h2>${title}</h2><div class="diff-text">${diffText(
              a,
              b,
            ).map((piece) =>
              piece.kind === "same"
                ? piece.text
                : piece.kind === "added"
                  ? html`<ins>${piece.text}</ins>`
                  : html`<del>${piece.text}</del>`,
            )}</div></section>`,
          ];
        }
        return [
          html`<section class="card diff"><h2>${title}</h2><dl class="before-after"><dt>Before</dt><dd>${a || html`<span class="muted">Empty</span>`}</dd><dt>After</dt><dd>${b || html`<span class="muted">Empty</span>`}</dd></dl></section>`,
        ];
      });
      const pick = (field: string, chosen: string) =>
        html`<select name="${field}" id="v-${field}">${history.map(
          (v) =>
            html`<option value="${v.id}" ${v.id === chosen ? "selected" : ""}>${name(v)}</option>`,
        )}</select>`;
      return page(
        c,
        `Compare versions · ${String(doc.data.title ?? doc.data.name ?? doc.type)}`,
        html`<p><a href="/admin/edit/${doc.id}">← Back to editing</a></p>
          <h1>Compare versions</h1>
          <form method="get" class="card compare-pick">
            <label for="v-from">Older</label>${pick("from", from.id)}
            <label for="v-to">Newer</label>${pick("to", to.id)}
            <button>Compare</button>
          </form>
          <p class="muted diff-key"><ins>Added</ins> <del>Removed</del></p>
          ${changes.length ? changes : html`<p class="card">These two versions are the same${broker.fieldAccess(me(), { id: doc.id }).read === "all" ? "" : " in the fields you can see"}.</p>`}
          ${to.current ? "" : html`<p>${button(c, `/admin/restore/${doc.id}/${to.id}`, "Restore the newer one as a draft")}</p>`}`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // The draft preview at phone, tablet or full width. Radio buttons switch the frame's width, so
  // no script is needed.
  app.get("/admin/preview/:id", (c) => {
    try {
      const doc = broker.get(me(), c.req.param("id"), { draft: true });
      if (broker.fieldAccess(me(), { id: doc.id }).read !== "all")
        throw new ContentFlurryError("CF-AUTH007", {
          principal: me().name,
          action: `preview this ${doc.type}`,
          reason: "a preview shows every field, and your role opens only some",
        });
      const src = previewPath(secret, doc.id, me().id, now() + 86_400_000);
      const sizes = [
        ["phone", "Phone", "390px"],
        ["tablet", "Tablet", "820px"],
        ["full", "Full width", "100%"],
      ] as const;
      return page(
        c,
        `Preview · ${String(doc.data.title ?? doc.data.name ?? doc.type)}`,
        html`<div class="device-preview">
          ${sizes.map(([id], i) => html`<input type="radio" name="device" id="device-${id}" ${i === 0 ? "checked" : ""} />`)}
          <div class="device-bar">
            <a href="/admin/edit/${doc.id}">← Back to editing</a>
            <div class="device-pick" role="group" aria-label="Screen size">
              ${sizes.map(([id, name]) => html`<label for="device-${id}">${name}</label>`)}
            </div>
            <a href="${src}" target="_blank" rel="noopener">Open in a new tab</a>
          </div>
          <div class="device-stage">
            <iframe src="${src}" title="Preview of the draft"></iframe>
          </div>
        </div>`,
        200,
        true,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/edit/:id", (c) => {
    try {
      const doc = broker.get(me(), c.req.param("id"), { draft: true });
      const def = broker.types[doc.type] as TypeDef;
      const visual = c.req.query("markdown") === undefined;
      return page(
        c,
        String(doc.data.title ?? doc.data.name ?? "Edit"),
        editor(c, doc.type, def, doc, visual),
        200,
        doc.type === "design",
        visual,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // The command palette's search: actions you can take and documents whose title matches.
  app.get("/admin/find.json", (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 100);
    const actions = contentTypes()
      .filter(([t]) => broker.may(me(), "create", { type: t }))
      .map(([t]) => ({
        label: `New ${singular(t)}`,
        url: `/admin/new/${t}`,
        group: "Create",
      }));
    if (can(me(), "content:write:design") && options.site)
      actions.push({ label: "Customize theme", url: "/admin/singleton/design", group: "Create" });
    // Menus are few, so they're always listed and matched as you type, like screens.
    if (can(me(), "content:read:navigation")) {
      actions.push({ label: "Menus", url: "/admin/content/navigation", group: "Menus" });
      try {
        for (const menu of broker.browse(me(), "navigation", { pageSize: 20 }).docs)
          actions.push({
            label: String(menu.data.name ?? menu.slug ?? "Menu"),
            url: `/admin/edit/${menu.id}`,
            group: "Menus",
          });
      } catch {
        // Left out if this person can't browse menus.
      }
      if (can(me(), "content:write:navigation"))
        actions.push({ label: "New menu", url: "/admin/new/navigation", group: "Menus" });
    }
    const docs: { label: string; hint: string; url: string; group: string }[] = [];
    if (q)
      for (const [t, d] of contentTypes()) {
        if (!broker.may(me(), "readDrafts", { type: t })) continue;
        try {
          for (const doc of broker.browse(me(), t, { search: q, pageSize: 5 }).docs) {
            const title = String(doc.data[d.title ?? "title"] ?? doc.slug ?? label(t));
            docs.push({
              label: title || "Untitled",
              hint: label(t),
              url: `/admin/edit/${doc.id}`,
              group: "Content",
            });
          }
        } catch {
          // A type this person can't browse is left out.
        }
        if (docs.length >= 12) break;
      }
    // Then live pages with the words in their text. Near misses would crowd out screens and actions.
    if (q.length > 2 && docs.length < 12)
      for (const { doc, close } of broker.search(me(), q, { limit: 12 })) {
        const url = `/admin/edit/${doc.id}`;
        if (close || docs.length >= 12) break;
        if (docs.some((d) => d.url === url) || !broker.may(me(), "readDrafts", { type: doc.type }))
          continue;
        docs.push({
          label: String(doc.data[broker.types[doc.type]?.title ?? "title"] ?? "") || "Untitled",
          hint: `${label(doc.type)}, in the text`,
          url,
          group: "Content",
        });
      }
    return json(c, { actions, docs });
  });

  const formData = (c: Context) =>
    c.get("body" as never) as Record<string, string | string[] | File>;

  // The "Shared with" field. It isn't part of the content, so it never goes into versions, where
  // restoring an old one would bring back access. Only what changed on this page is applied, so a
  // page left open can't share again with someone who was taken off elsewhere.
  const saveSharing = (id: string, body: Record<string, unknown>) => {
    if (typeof body._share_was !== "string") return;
    const was = new Set(body._share_was.split(",").filter(Boolean));
    const now = new Set([body._share ?? []].flat().map(String).filter(Boolean));
    if (was.size === now.size && [...was].every((p) => now.has(p))) return;
    const current = (broker.sharing(me(), { id }) ?? []).filter((p) => p.shared).map((p) => p.id);
    const kept = current.filter((p) => now.has(p) || !was.has(p));
    broker.share(me(), id, [...kept, ...[...now].filter((p) => !was.has(p))]);
  };

  // Who can open a page that isn't live yet. Like sharing, only a change made on this page counts.
  // A live page has its own button instead: saving a draft, or an autosave, never opens it to anyone.
  const saveAudience = (doc: Doc, body: Record<string, unknown>) => {
    const audience = body._audience;
    if (audience !== "everyone" && audience !== "members") return;
    if (doc.publishedVersionId || audience === body._audience_was) return;
    broker.setAudience(me(), doc.id, audience);
  };

  // The form leaves out fields someone's role doesn't let them change, so a missing one isn't
  // read as emptied. The broker refuses any that are sent all the same.
  const editable = (type: string, id: string | undefined, data: Data): Data => {
    const { edit } = broker.fieldAccess(me(), id ? { id } : { type });
    return Object.fromEntries(Object.entries(data).filter(([name]) => covers(edit, name)));
  };

  app.post("/admin/save/:type", (c) => {
    const type = c.req.param("type");
    const body = formData(c);
    const def = broker.types[type];
    if (!def) return c.notFound();
    try {
      const id = typeof body._id === "string" && body._id ? body._id : undefined;
      const data = editable(type, id, describePictures(readFields(def, body), body));
      if (type === "design") {
        // Each theme keeps its own settings; this saves (or, with Reset, clears) the live theme's.
        const prev = id ? broker.get(me(), id, { draft: true }).data.themeSettings : null;
        const all = { ...(prev && typeof prev === "object" ? (prev as Data) : {}) };
        if (body._reset === "1") delete all[currentThemeId()];
        else all[currentThemeId()] = themeOptionsFrom(body);
        data.themeSettings = all;
        data.options = null;
      }
      const doc = id
        ? broker.updateDraft(me(), id, data, {
            baseVersionId: String(body._version),
            message: "Edited in the admin",
          })
        : broker.createDraft(me(), type, data, { message: "Created in the admin" });
      saveSharing(doc.id, body);
      saveAudience(doc, body);
      if (body._then === "publish") {
        try {
          broker.publish(me(), doc.id, { heed: true });
        } catch (err) {
          // The draft is saved, so only publishing is left to do.
          if (isContentFlurryError(err) && err.code === "CF-AUTH008")
            return confirmFirst(c, err, { action: `/admin/publish/${doc.id}` });
          throw err;
        }
      }
      return c.redirect(
        `/admin/edit/${doc.id}?done=${body._then === "publish" ? "published" : body._reset === "1" ? "reset" : "saved"}`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // The edit page's script saves a draft a few seconds after typing stops. Same checks as a
  // normal save (session, form token, permissions, version); the broker merges autosaves into one
  // version per writing session.
  app.post("/admin/autosave/:type", (c) => {
    const type = c.req.param("type");
    const body = formData(c);
    const def = broker.types[type];
    if (!def) return c.notFound();
    try {
      const id = typeof body._id === "string" && body._id ? body._id : undefined;
      const data = editable(type, id, describePictures(readFields(def, body), body));
      const doc = id
        ? broker.updateDraft(me(), id, data, {
            baseVersionId: String(body._version),
            autosave: true,
          })
        : broker.createDraft(me(), type, data, { message: autosaveMessage });
      saveSharing(doc.id, body);
      saveAudience(doc, body);
      return json(c, {
        id: doc.id,
        versionId: doc.versionId,
        edit: `/admin/edit/${doc.id}`,
        status: doc.status,
        statusLabel: statusLabel(doc.status),
        checks: String(checksPanel(doc)),
      });
    } catch (err) {
      if (!isContentFlurryError(err)) throw err;
      return problem(c, toProblem(err));
    }
  });

  const action = (path: string, done: string, run: (id: string, c: Context) => unknown) =>
    app.post(path, (c) => {
      const id = c.req.param("id") as string;
      try {
        run(id, c);
        return c.redirect(`/admin/edit/${id}?done=${done}`);
      } catch (err) {
        return fail(c, err);
      }
    });
  action("/admin/publish/:id", "published", (id, c) =>
    broker.publish(me(), id, { heed: formData(c).anyway !== "1" }),
  );
  action("/admin/unpublish/:id", "unpublished", (id) => broker.unpublish(me(), id));
  action("/admin/audience/:id/members", "for-members", (id) =>
    broker.setAudience(me(), id, "members"),
  );
  action("/admin/audience/:id/everyone", "for-everyone", (id) =>
    broker.setAudience(me(), id, "everyone"),
  );
  // The time comes from a datetime-local field, which has no time zone: it's the time where the site is.
  action("/admin/schedule/:id", "scheduled", (id, c) => {
    const at = formData(c).publish_at;
    broker.schedulePublish(me(), id, fromZoned(typeof at === "string" ? at : "", clockZone()));
  });
  action("/admin/unschedule/:id", "unscheduled", (id) => broker.cancelSchedule(me(), id));
  action("/admin/discard/:id", "discarded", (id) => broker.discardDraft(me(), id));
  action("/admin/restore/:id/:version", "restored", (id, c) =>
    broker.restoreVersion(me(), id, c.req.param("version") as string),
  );
  // Images share the trash with content. No content type can have this name.
  const imageKind = "~image";
  const kindOf = (type: string) => (type === imageKind ? "image" : singular(type));
  const kindsOf = (type: string) => (type === imageKind ? "Images" : plural(type));
  const inTrash = () =>
    [
      ...broker.trashed(me()),
      ...broker.trashedMedia(me()).map((m) => ({
        id: m.id,
        type: imageKind,
        title: m.filename,
        wasLive: false,
        deletedAt: m.deletedAt ?? "",
        goesAt: new Date(Date.parse(m.deletedAt ?? "") + trashDays * 86_400_000).toISOString(),
      })),
    ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  app.get("/admin/trash", (c) => {
    try {
      const all = inTrash();
      const pictures = new Map(broker.trashedMedia(me()).map((m) => [m.id, m]));
      const types = [...new Set(all.map((item) => item.type))].sort((a, b) =>
        kindsOf(a).localeCompare(kindsOf(b)),
      );
      const type = types.find((t) => t === c.req.query("type")) ?? "";
      const found = type ? all.filter((item) => item.type === type) : all;
      const step = 50;
      const shown = Math.max(Number.parseInt(c.req.query("shown") ?? "", 10) || step, step);
      const items = found.slice(0, shown);
      const left = (iso: string) => {
        const days = Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000);
        return days > 1 ? `${days} days left` : "Goes today";
      };
      return page(
        c,
        "Trash",
        html`<div class="page-head"><div><h1>Trash</h1>
            <p class="lede">What you delete stays here for ${trashDays} days, then it's deleted forever. Bringing a page or post back makes it a draft, so you choose when it goes live again. An image comes back to your library.</p></div></div>
          ${
            types.length > 1
              ? html`<nav class="chips" aria-label="Show"><a href="/admin/trash" ${type ? "" : html`aria-current="true"`}>All <b>${all.length}</b></a>${types.map(
                  (t) =>
                    html`<a href="/admin/trash?type=${t}" ${t === type ? html`aria-current="true"` : ""}>${kindsOf(t)} <b>${all.filter((item) => item.type === t).length}</b></a>`,
                )}</nav>`
              : ""
          }
          ${
            items.length
              ? html`<form method="post" action="/admin/trash" class="card flush">${hidden(c)}
                  <table class="table selectable trash-table">
                    <thead><tr><th class="pick"><label><input type="checkbox" data-select-all /> <span>Select all ${items.length} shown</span></label></th><th>Title</th><th>Kind</th><th>Deleted</th><th>Time left</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
                    <tbody>${items.map(
                      (item, i) => html`<tr id="n${i + 1}">
                        <td class="pick"><input type="checkbox" name="ids" value="${item.id}" aria-label="Select ${item.title || "(untitled)"}" /></td>
                        <td class="title">${pictures.has(item.id) ? html`<img class="trash-pic" src="${pictures.get(item.id)?.url}" alt="" loading="lazy" />` : ""}<strong>${item.title || "(untitled)"}</strong>${item.wasLive ? html` <span class="muted">Was live</span>` : ""}</td>
                        <td class="kind">${kindOf(item.type)}</td><td>${localTime(item.deletedAt)}</td><td>${left(item.goesAt)}</td>
                        <td class="trash-do"><button name="restore" value="${item.id}" aria-label="Restore ${item.title || "(untitled)"}">Restore</button>
                          <button class="danger" name="forever" value="${item.id}" aria-label="Delete forever: ${item.title || "(untitled)"}">Delete forever</button></td></tr>`,
                    )}</tbody>
                  </table>
                  <div class="bulk"><span>With selected</span>
                    <button name="restore" value="selected">Restore</button>
                    <button class="danger" name="forever" value="selected">Delete forever</button>
                    <span class="muted" role="status">${found.length === 1 ? "1 item" : `${found.length} items`}${items.length < found.length ? `, showing ${items.length}` : ""}</span></div></form>`
              : html`<section class="card empty"><p><strong>The trash is empty.</strong></p><p class="muted">When you delete a page, post or anything else, you can bring it back from here.</p></section>`
          }
          ${
            items.length < found.length
              ? html`<p class="pager"><a class="button" href="/admin/trash?${new URLSearchParams({ ...(type ? { type } : {}), shown: String(shown + step) }).toString()}#n${items.length + 1}">Load ${Math.min(step, found.length - items.length)} more</a></p>`
              : ""
          }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/trash", (c) => {
    const body = formData(c);
    const verb = body.restore ? "restore" : "forever";
    const one = String(body[verb] ?? "");
    const wanted = new Set(one === "selected" ? [body.ids ?? []].flat().map(String) : [one]);
    try {
      const items = inTrash().filter((item) => wanted.has(item.id));
      const [first] = items;
      if (!first) return c.redirect("/admin/trash", 303);
      const back = html`<p class="crumb"><a href="/admin/trash">← Trash</a></p>`;
      if (verb === "restore") {
        const notes: string[] = [];
        let done = 0;
        for (const item of items) {
          const name = item.title || "(untitled)";
          try {
            if (item.type === imageKind) {
              broker.untrashMedia(me(), item.id);
              done++;
              continue;
            }
            const { slug, moved } = broker.untrash(me(), item.id);
            done++;
            if (moved)
              notes.push(
                `${name}: its old address is in use, so it now has “${slug}”. You can change it.`,
              );
          } catch (err) {
            if (!isContentFlurryError(err)) throw err;
            notes.push(`${name} wasn't brought back. ${err.message} ${err.fix}`);
          }
        }
        if (!notes.length)
          return c.redirect(
            first.type === imageKind && items.length === 1
              ? `/admin/media/${first.id}?done=imageBack`
              : items.length === 1 && broker.may(me(), "write", { id: first.id })
                ? `/admin/edit/${first.id}?done=untrashed`
                : items.every((item) => item.type !== imageKind)
                  ? "/admin/trash?done=untrashed"
                  : "/admin/trash?done=imageBack",
            303,
          );
        return page(
          c,
          "Trash",
          html`${back}<h1>${done === 1 ? "1 item is back" : `${done} items are back`}</h1>
            <section class="card"><p>Good to know:</p><ul>${notes.map((n) => html`<li>${n}</li>`)}</ul></section>`,
        );
      }
      if (body.confirm !== "yes") {
        const what = items.length === 1 ? "this" : `these ${items.length} items`;
        return page(
          c,
          "Delete forever",
          html`${back}<h1>Delete ${what} forever?</h1>
            <section class="card"><ul>${items.map((item) => html`<li>${item.title || "(untitled)"} <span class="muted">${kindOf(item.type)}</span></li>`)}</ul>
              <p>Every version goes too, and this can't be undone.${items.some((item) => item.type === imageKind) ? " Earlier versions of pages that showed a deleted image have a gap there." : " Images stay in your library."} Backups made before now still have ${items.length === 1 ? "it" : "them"} until they're cleared out.</p>
              <form method="post" action="/admin/trash">${hidden(c)}<input type="hidden" name="confirm" value="yes" /><input type="hidden" name="forever" value="selected" />
                ${items.map((item) => html`<input type="hidden" name="ids" value="${item.id}" />`)}
                <div class="actions"><button class="danger">Delete forever</button><a class="button quiet" href="/admin/trash">Cancel</a></div></form></section>`,
        );
      }
      const ids = (images: boolean) =>
        items.filter((item) => (item.type === imageKind) === images).map((item) => item.id);
      broker.purgeMedia(me(), ids(true));
      broker.purge(me(), ids(false));
      return c.redirect("/admin/trash?done=purged", 303);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/trash/:id", (c) => {
    try {
      const doc = broker.get(me(), c.req.param("id"), { draft: true });
      broker.trash(me(), doc.id);
      return c.redirect(`/admin/content/${doc.type}?done=trashed`);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/claude", (c) => {
    const agent = broker.principal({
      id: options.agentId,
      kind: "agent",
      name: "Claude (desktop app)",
    });
    const manages = can(me(), "principals:manage");
    const asks = new Set(
      manages ? broker.sensitiveActions(me()).flatMap((x) => (x.asks ? [x.action] : [])) : [],
    );
    // Plugin data (subscribers and the like) isn't offered: agents can't touch it without a named grant.
    const publishable = Object.entries(broker.types).filter(
      ([t, d]) => d.kind === "collection" && !broker.isPrivateType(t),
    );
    // The roles it's kept within, if any.
    const within = agent.limits?.[0]?.roles;
    const roles = [
      ...(["editor", "author", "contributor", "viewer"] as Role[]),
      ...(manages ? broker.customRoles(me()).map((r) => r.id) : []),
    ];
    const allow = (permission: string, name: string, help: string) =>
      html`<label class="check"><input type="checkbox" name="allow" value="${permission}" ${agent.switchedOff?.includes(permission) ? "" : "checked"} /> <span><strong>${name}</strong> <span class="muted">${help}</span></span></label>`;
    return page(
      c,
      "Claude",
      html`<h1>What Claude can do</h1>
        ${agent.paused ? html`<p class="warning" role="status"><strong>Claude is paused.</strong> It can't read or change anything here until you let it carry on.</p>` : ""}
        <section class="card">
          <p>Claude works for whoever is asking, and can never do more than they can. These limits are Claude's own, so they hold whoever asks, including you. If you ask for something outside them, Claude is refused.</p>
          <p>Whatever you choose, Claude can never delete anything, manage people or roles, or do anything that asks for a passkey.</p>
          <form method="post" action="/admin/claude" class="access-form">
            ${hidden(c)}
            <fieldset class="checks described">
              <legend>What Claude can work with</legend>
              <label class="check"><input type="radio" name="reach" value="usual" ${within ? "" : "checked"} /> <span><strong>All your content</strong> <span class="muted">It reads everything and writes drafts, except for kinds you've kept from it in <a href="/admin/roles">Roles</a>.</span></span></label>
              <label class="check"><input type="radio" name="reach" value="roles" ${within ? "checked" : ""} /> <span><strong>Only what these roles allow</strong> <span class="muted">Claude stays inside them, as a person would. “Their own” means things Claude made.</span></span></label>
              <div class="limit-roles">
                ${roles.map((r) => html`<label class="check"><input type="checkbox" name="role" value="${r}" ${within?.includes(r) ? "checked" : ""} /> <span><strong>${roleName(r)}</strong> <span class="muted">${roleHelpOf(r)}</span></span></label>`)}
                <p class="muted">To open only some items or fields, <a href="/admin/roles">make a role of your own</a> for Claude. A role here only narrows: publishing still needs a tick below.</p>
              </div>
            </fieldset>
            <fieldset class="checks described">
              <legend>What else Claude can do</legend>
              ${allow("media:write", "Add images and describe them", "A new image stays private until a live page shows it. Describing one that's on a live page takes a tick below.")}
              ${allow("theme:propose", "Suggest design changes", "You look at each one before it's used.")}
              ${allow("plugin:propose", "Suggest plugins", "You approve each one before it runs.")}
              ${allow("admin:open", "Open this admin already signed in", `It opens in your browser, signed in as you. ${broker.ownerHasPasskey() ? "Off, it asks for your passkey." : "Add a passkey on your account page before you turn this off."}`)}
            </fieldset>
            <fieldset>
              <legend>Let Claude publish without asking you</legend>
              ${publishable.map(
                ([t]) =>
                  html`<label class="check"><input type="checkbox" name="publish" value="${t}" ${agent.grants?.includes(`content:publish:${t}`) ? "checked" : ""} /> ${label(t)}${asks.has(`content:publish:${t}`) ? html` <span class="muted">Asks for a passkey, so Claude can't</span>` : ""}</label>`,
              )}
            </fieldset>
            <p class="warning">If Claude reads a page or email with hidden instructions, it could publish something you didn't intend. Leave these off unless you check Claude's work anyway.</p>
            <button class="primary">Save</button>
          </form>
        </section>
        <section class="card">
          <h2>${agent.paused ? "Let Claude carry on" : "Pause Claude"}</h2>
          <p>${agent.paused ? "Claude gets back what you chose above. Anything it had scheduled stays cancelled." : "Stops Claude at once, and cancels anything it has scheduled. What it already made stays."}</p>
          <form method="post" action="/admin/claude/pause">${hidden(c)}<button name="paused" value="${agent.paused ? "no" : "yes"}">${agent.paused ? "Let Claude carry on" : "Pause Claude"}</button></form>
        </section>`,
    );
  });

  app.post("/admin/claude", (c) => {
    const body = formData(c);
    const allowed = listOf(body.allow);
    try {
      broker.setGrants(
        me(),
        options.agentId,
        listOf(body.publish)
          .filter((t) => broker.types[t])
          .map((t) => `content:publish:${t}`),
        body.reach
          ? {
              roles: body.reach === "roles" ? (listOf(body.role) as Role[]) : null,
              off: agentSwitches.filter((s) => !allowed.includes(s)),
            }
          : undefined,
      );
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/claude");
  });

  app.post("/admin/claude/pause", (c) => {
    try {
      broker.pauseAgent(me(), options.agentId, formData(c).paused !== "no");
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/claude");
  });

  // ---- Keys for outside tools. The same steps as inviting a person: name it, choose roles, see
  // what that adds up to, and get something to hand over once.
  const keyDays = [
    ["30", "30 days"],
    ["90", "90 days"],
    ["365", "One year"],
  ] as const;
  const keyPreview = (choice: { roles: readonly Role[]; publish: boolean }) =>
    html`<div data-access-preview aria-live="polite">${accessTable(broker.apiKeySummary(me(), choice), "this key")}</div>`;
  const keyChoice = (body: Record<string, unknown>) => ({
    roles: listOf(body.role) as Role[],
    publish: body.publish === "yes",
  });

  const keysPage = (c: Context, made?: { token: string; name: string }) => {
    const keys = broker.apiKeys(me());
    const hooks = broker.webhooks(me());
    return page(
      c,
      "Outside tools",
      html`${
        made
          ? html`<section class="card fresh-link"><h2>Copy the key for ${made.name}</h2>
            <p class="copy-row"><input readonly class="mono" value="${made.token}" aria-label="The key for ${made.name}" autocomplete="off" /><button type="button" class="primary" data-copy hidden>Copy key</button></p>
            <p class="muted">This is the only time it's shown. Paste it into the tool now. Anyone who has it can do what the key allows, so treat it like a password.</p></section>`
          : ""
      }
      <div class="page-head"><div><h1>Outside tools</h1>
        <p class="lede">Connect other apps and scripts to your site. A <strong>key</strong> lets a tool read and write here. A <strong>webhook</strong> tells a tool when something happens here.</p></div></div>
      <div class="tools-head"><h2>Keys</h2><a class="button" href="/admin/keys/new">Make a key</a></div>
      ${
        keys.length
          ? html`<section class="card"><ul class="rows key-rows">${keys.map(
              (
                k,
              ) => html`<li><div class="grow"><strong>${k.name}</strong> ${k.roles.map((r) => html`<span class="badge">${roleName(r)}</span> `)}${k.publish ? html`<span class="badge">Can publish</span> ` : ""}${k.stopped ? html`<span class="badge low">${k.stopped === "ended" ? "Ended" : "Stopped"}</span>` : ""}
                <p class="muted">${k.stopped === "maker" ? `${who(k.madeBy.id)} made it and can't sign in now, so it doesn't work.` : `${k.stopped ? "Ended" : "Ends"} ${shortDate(k.expiresAt).replace("Today", "today")}. ${k.lastUsedAt ? `Last used ${shortDate(k.lastUsedAt).replace("Today", "today")}.` : "Not used yet."} Made by ${k.madeBy.id === me().id ? "you" : k.madeBy.name}.`} The key ends in <span class="mono">${k.hint}</span>.</p></div>
                <form method="post" action="/admin/keys/${k.id}/end" data-confirm="${`End the key for ${k.name}? The tool using it stops working straight away.`}">${hidden(c)}<button aria-label="End key: ${k.name}">End key</button></form></li>`,
            )}</ul></section>`
          : html`<section class="card empty"><p><strong>No keys.</strong> Only your team and Claude can change content.</p></section>`
      }
      <div class="tools-head"><h2>Webhooks</h2><a class="button" href="/admin/webhooks/new">Add a webhook</a></div>
      ${
        hooks.length
          ? html`<section class="card"><ul class="rows key-rows">${hooks.map(
              (
                w,
              ) => html`<li><div class="grow"><a href="/admin/webhooks/${w.id}"><strong>${w.name}</strong></a> ${hookBadge(w)}
                <p class="muted">Tells ${hostOf(w.url)} about ${w.events.length === 1 ? "one thing" : `${w.events.length} things`}. ${w.last ? `Last sent ${when(w.last.at)}.` : "Nothing sent yet."}</p></div>
                <a class="button" href="/admin/webhooks/${w.id}" aria-label="Open ${w.name}">Open</a></li>`,
            )}</ul></section>`
          : html`<section class="card empty"><p><strong>No webhooks.</strong> Add one to post to a chat, rebuild another site or start an automation when you publish.</p></section>`
      }
      <section class="card"><h2>Using a key</h2>
        <p>The tool sends its key with every request. To check that one works:</p>
        <pre tabindex="0"><code>curl -H "Authorization: Bearer YOUR_KEY" ${originOf(c)}/api/v1/me</code></pre>
        <p class="muted"><a href="https://contentflurry.com/guides/web-api">Read the guide to the web API</a></p></section>
      <section class="card"><h2>Connecting an AI agent</h2>
        <p>Claude Code, Codex, VS Code and others can work on your site with a key of their own. Give them this address and the key. In Claude Code:</p>
        <pre tabindex="0"><code>claude mcp add --transport http my-site ${originOf(c)}/mcp --header "Authorization: Bearer YOUR_KEY"</code></pre>
        <p class="muted"><a href="https://contentflurry.com/guides/ai-agents">How to connect each one</a></p></section>`,
    );
  };

  app.get("/admin/keys", (c) => {
    try {
      return keysPage(c);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/keys/new", (c) => {
    try {
      const start = { roles: ["contributor"] as Role[], publish: false };
      const roles = [
        ...(["editor", "author", "contributor", "viewer"] as Role[]),
        ...broker.customRoles(me()).map((r) => r.id),
      ];
      return page(
        c,
        "Make a key",
        html`<p class="crumb"><a href="/admin/keys">← Outside tools</a></p>
        <div class="page-head"><div><h1>Make a key</h1>
          <p class="lede">Use one key for each tool, so you can end one without stopping the rest.</p></div></div>
        <form method="post" action="/admin/keys" class="access-form with-preview" data-key-form><div class="card">
            ${hidden(c)}
            <label>Which tool is it for? <input name="name" required maxlength="60" placeholder="Sign-up form" /></label>
            <fieldset class="checks described choices"><legend>What it can work with</legend>
              ${roles.map((r) => html`<label class="check"><input type="checkbox" name="role" value="${r}" ${start.roles.includes(r) ? "checked" : ""} /> <span><strong>${roleName(r)}</strong> <span class="muted">${roleHelpOf(r)}</span></span></label>`)}
              <p class="muted">Whatever its roles say, a key never deletes, and it publishes only if you allow that below. “Their own” means things this key made. To open only some items or fields, <a href="/admin/roles?new">make a role for it</a>.</p>
            </fieldset>
            <fieldset class="checks described"><legend>Publishing</legend>
              <label class="check"><input type="checkbox" name="publish" value="yes" /> <span><strong>Let it publish without asking</strong> <span class="muted">Off, what it writes waits as a draft for someone to look at. On, it publishes where its roles allow.</span></span></label>
            </fieldset>
            <label>Ends after <select name="days">${keyDays.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></label>
            <p class="muted">Every key ends, so a forgotten one can't stay open. You can make a new one at any time.</p>
</div>
<aside class="card can-preview"><h2>What this key can do</h2>${keyPreview(start)}<p class="muted">It can never do more than you can, and it stops if you lose your access.</p></aside>
<div class="actions"><button class="primary">Make key</button><a class="button quiet" href="/admin/keys">Cancel</a></div>
</form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/keys/preview", (c) => {
    try {
      return c.html(keyPreview(keyChoice(formData(c))), 200, { "Cache-Control": "no-store" });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/keys", (c) => {
    const body = formData(c);
    const name = String(body.name ?? "").trim();
    try {
      const token = broker.createApiKey(me(), {
        name,
        ...keyChoice(body),
        days: Number(body.days),
      });
      c.header("Cache-Control", "no-store");
      return keysPage(c, { token, name });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/keys/:id/end", (c) => {
    try {
      broker.endApiKey(me(), c.req.param("id"));
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/keys");
  });

  // ---- Webhooks: what to tell another tool, and what became of each message.
  const hostOf = (url: string) => new URL(url).host;
  const hookBadge = (w: Webhook) =>
    w.stopped
      ? html`<span class="badge low">${w.stopped === "paused" ? "Paused" : "Stopped"}</span>`
      : w.last?.status === "waiting"
        ? html`<span class="badge">Sending</span>`
        : "";
  const eventName = (event: string) =>
    event === "webhook.test"
      ? "Test message"
      : (webhookEvents[event as WebhookEvent]?.label ?? event);
  const hookForm = (c: Context, w?: Webhook) => {
    const chosen = w?.events ?? ["content.published"];
    const areas = [...new Set(Object.values(webhookEvents).map((e) => e.area))];
    return html`<form method="post" action="/admin/webhooks" class="access-form hook-form"><div class="card">
      ${hidden(c)}${w ? html`<input type="hidden" name="id" value="${w.id}" />` : ""}
      <label>Which tool is it for? <input name="name" required maxlength="60" placeholder="Team chat" value="${w?.name ?? ""}" /></label>
      <label>Where to send it <input name="url" type="url" required maxlength="2000" placeholder="https://" pattern="https://.*" title="An address that starts with https://" autocomplete="off" spellcheck="false" value="${w?.url ?? ""}" aria-describedby="hook-url-help" /></label>
      <p class="muted" id="hook-url-help">The tool gives you this address, often under “webhook” in its settings. Keep it private.</p>
      <fieldset class="checks described"><legend>Tell it when</legend>
        ${areas.map(
          (area) =>
            html`<h3>${area}</h3>${Object.entries(webhookEvents)
              .filter(([, e]) => e.area === area)
              .map(
                ([id, e]) =>
                  html`<label class="check"><input type="checkbox" name="event" value="${id}" ${chosen.includes(id as WebhookEvent) ? "checked" : ""} /> <span><strong>${e.label}</strong> <span class="muted">${e.help}</span></span></label>`,
              )}`,
        )}
      </fieldset>
      <p class="muted">Each message says what happened and to which item. It never includes what you wrote, or anyone's name.</p>
      </div><div class="actions"><button class="primary">${w ? "Save" : "Add webhook"}</button>${w ? "" : html`<a class="button quiet" href="/admin/keys">Cancel</a>`}</div></form>`;
  };

  const hookPage = (c: Context, id: string, fresh = false) => {
    const w = broker.webhook(me(), id);
    const sent = broker.webhookDeliveries(me(), id);
    const stopped = {
      paused: "It's paused, so it isn't told about anything.",
      failing:
        "We stopped sending, because it hadn't answered for a day. Check the address, send a test, then start it again.",
      gone: "We stopped sending, because it answered that this address is no longer used. Get a new address from the tool.",
      maker: `${who(w.madeBy.id)} set it up and can't manage the site now. Check the address is one you trust, then save it to start it again.`,
    };
    const result = (d: Delivery) =>
      d.status === "sent"
        ? html`<span class="badge">Arrived</span>`
        : d.status === "failed"
          ? html`<span class="badge low">Didn't arrive</span> <span class="muted">${d.problem}.</span>`
          : html`<span class="badge">Waiting</span> <span class="muted">${d.problem ? `${d.problem}. Next try ${localTime(d.nextAt ?? d.at)}.` : "It goes out in a few seconds."}</span>`;
    return page(
      c,
      w.name,
      html`${
        fresh
          ? html`<section class="card fresh-link"><h2>Copy the signing secret</h2>
            <p class="copy-row"><input readonly class="mono" value="${webhookSecret(secret, id)}" aria-label="The signing secret for ${w.name}" autocomplete="off" /><button type="button" class="primary" data-copy hidden>Copy secret</button></p>
            <p class="muted">This is the only time it's shown. If the tool asks for a secret, paste it there, so it can check that messages really come from your site. If it doesn't ask, you don't need it.</p></section>`
          : ""
      }
      <p class="crumb"><a href="/admin/keys">← Outside tools</a></p>
      <div class="page-head"><div><h1>${w.name} ${hookBadge(w)}</h1>
        <p class="lede">${w.stopped ? stopped[w.stopped] : `Tells ${hostOf(w.url)} when something happens.`}</p></div>
        ${w.stopped === "maker" ? "" : html`<form method="post" action="/admin/webhooks/${id}/test">${hidden(c)}<button class="primary">Send a test</button></form>`}</div>
      <section class="card"><h2>Recent messages</h2>
        ${
          sent.length
            ? html`<ul class="list">${sent.map(
                (
                  d,
                ) => html`<li><div><strong>${eventName(d.event)}</strong> <span class="muted">${localTime(d.at)}</span><p>${result(d)}</p></div>
                ${d.status === "failed" && w.stopped !== "maker" && d.event !== "webhook.test" ? html`<form method="post" action="/admin/webhooks/${id}/resend">${hidden(c)}<button name="message" value="${d.id}" aria-label="Send “${eventName(d.event)}” again">Send again</button></form>` : ""}</li>`,
              )}</ul><p class="muted">Kept for ${keepDeliveryDays} days. One that doesn't arrive is tried again for about a day.</p>`
            : html`<p class="muted">Nothing yet. Send a test to check that it works.</p>`
        }</section>
      <h2>What it sends</h2>
      ${hookForm(c, w)}
      <section class="card"><h2>${w.stopped ? "Start or remove it" : "Pause or remove it"}</h2>
        <p class="muted">What happens while it's paused isn't sent later. Removing it also removes its list of messages.</p>
        <div class="actions">${w.stopped === "maker" ? "" : html`<form method="post" action="/admin/webhooks/${id}/pause">${hidden(c)}<button name="paused" value="${w.stopped ? "no" : "yes"}">${w.stopped ? "Start again" : "Pause"}</button></form>`}
        <form method="post" action="/admin/webhooks/${id}/remove" data-confirm="${`Remove the webhook ${w.name}? The tool stops hearing from your site.`}">${hidden(c)}<button class="danger">Remove</button></form></div></section>`,
    );
  };

  app.get("/admin/webhooks/new", (c) => {
    try {
      broker.webhooks(me());
      return page(
        c,
        "Add a webhook",
        html`<p class="crumb"><a href="/admin/keys">← Outside tools</a></p>
        <div class="page-head"><div><h1>Add a webhook</h1>
          <p class="lede">Your site sends a short message to the tool each time something you choose happens. <a href="https://contentflurry.com/guides/webhooks">Read the guide to webhooks</a></p></div></div>
        ${hookForm(c)}`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/webhooks/:id", (c) => {
    try {
      return hookPage(c, c.req.param("id"));
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/webhooks", (c) => {
    const body = formData(c);
    const id = body.id ? String(body.id) : undefined;
    try {
      const saved = broker.saveWebhook(me(), {
        ...(id ? { id } : {}),
        name: String(body.name ?? ""),
        url: String(body.url ?? ""),
        events: listOf(body.event),
      });
      if (id) return c.redirect(`/admin/webhooks/${saved}`);
      c.header("Cache-Control", "no-store");
      return hookPage(c, saved, true);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/webhooks/:id/:action", async (c) => {
    const id = c.req.param("id");
    const body = formData(c);
    try {
      switch (c.req.param("action")) {
        case "test":
          broker.testWebhook(me(), id);
          await options.sendWebhook?.(id);
          break;
        case "resend":
          broker.resendDelivery(me(), id, String(body.message ?? ""));
          await options.sendWebhook?.(id);
          break;
        case "pause":
          broker.pauseWebhook(me(), id, body.paused !== "no");
          break;
        case "remove":
          broker.removeWebhook(me(), id);
          return c.redirect("/admin/keys");
        default:
          return c.notFound();
      }
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(`/admin/webhooks/${id}`);
  });

  // ---- Email: the mail account the site sends through, and what it tells the owner.
  const siteTitle = () => String(broker.query(me(), "site", { limit: 1 })[0]?.data.title ?? "");
  const siteName = (c: Context) => siteTitle() || new URL(originOf(c)).host;
  const mailOn = () => (options.sendMail && manages() ? broker.mailSettings(me()) : null);
  const mailForm = (c: Context) => {
    const m = broker.mailSettings(me());
    const known = m && mailProviders.find((p) => p.host === m.host && p.port === m.port);
    const chosen = m ? (known?.id ?? "other") : "";
    const topics = m?.topics ?? (Object.keys(mailTopics) as string[]);
    return html`<form method="post" action="/admin/email" class="access-form hook-form mail-form">${hidden(c)}
      <div class="card"><h2>Your mail account</h2>
        <p class="muted">Use an address you already have. Your site signs in to it to send, the way a mail app does.</p>
        <label>Who is it with? <select name="provider" required>
          <option value="" ${chosen ? "" : "selected"} disabled>Choose one</option>
          ${mailProviders.map((p) => html`<option value="${p.id}" ${p.id === chosen ? "selected" : ""}>${p.name}</option>`)}
          <option value="other" ${chosen === "other" ? "selected" : ""}>Another provider</option></select></label>
        <div class="mail-other">
          <p class="muted">Look for “SMTP” in your provider's help. Services made for sending, such as Postmark or Amazon SES, work too. Outlook.com and Hotmail don't let other apps sign in with a password, so they can't be used here.</p>
          <label>Mail server <input name="host" maxlength="253" placeholder="smtp.example.com" autocomplete="off" spellcheck="false" value="${known ? "" : (m?.host ?? "")}" /></label>
          <label>Port <input name="port" type="number" min="1" max="65535" value="${known ? 465 : (m?.port ?? 465)}" aria-describedby="mail-port" /></label>
          <p class="muted" id="mail-port">465 or 587. The connection is always encrypted.</p>
          <label>User name, if it isn't your address <input name="username" maxlength="254" autocomplete="off" spellcheck="false" value="${!known && m && m.username !== m.fromAddress ? m.username : ""}" /></label>
        </div>
        <label>Email address <input name="from" type="email" required maxlength="254" autocomplete="off" placeholder="you@example.com" value="${m?.fromAddress ?? ""}" /></label>
        ${mailProviders.map((p) => html`<p class="mail-hint" data-for="${p.id}">${p.hint}</p>`)}
        <label>Password <input name="password" type="password" ${m ? "" : "required"} maxlength="1000" autocomplete="new-password" aria-describedby="mail-password" /></label>
        <p class="muted" id="mail-password">${m ? "Leave it empty to keep the one you saved. " : ""}It's stored locked, and never shown again.</p>
        <label>Name people see <input name="name" maxlength="100" value="${m ? m.fromName : siteTitle()}" /></label>
      </div>
      <div class="card"><h2>Messages for you</h2>
        <label>Where to send them <input name="to" type="email" maxlength="254" autocomplete="off" placeholder="The same address" value="${m && m.notifyTo !== m.fromAddress ? m.notifyTo : ""}" /></label>
        <fieldset class="checks described"><legend>Tell me when</legend>
          ${Object.entries(mailTopics).map(
            ([id, t]) =>
              html`<label class="check"><input type="checkbox" name="topic" value="${id}" ${topics.includes(id) ? "checked" : ""} /> <span><strong>${t.label}</strong> <span class="muted">${t.help}</span></span></label>`,
          )}
        </fieldset>
        <p class="muted">If a lot happens at once, you get one email about all of it.</p>
      </div>
      <div class="actions"><button class="primary">Save and send a test</button><a class="button quiet" href="/admin/email">Cancel</a></div></form>`;
  };

  const testMail = (c: Context, to: string) =>
    options.sendMail?.({
      to,
      subject: `Email works on ${siteName(c)}`,
      paragraphs: [
        `This is a test from ${siteName(c)}. Your site can now email invites, and tell you when something needs you.`,
      ],
      link: { label: "Open your site's admin", url: `${originOf(c)}/admin` },
    });

  app.get("/admin/email", (c) => {
    if (!options.sendMail) return c.notFound();
    try {
      const m = broker.mailSettings(me());
      if (!m)
        return page(
          c,
          "Email",
          html`<div class="page-head"><div><h1>Email</h1>
            <p class="lede">Your site doesn't send email yet. Everything else works without it.</p></div></div>
            <section class="card"><h2>What it adds</h2>
              <ul><li>Invites and sign-in links can go straight to the person, instead of you copying the link.</li>
              <li>You hear when a draft is waiting, a plugin has a message, someone gets access, or something stops working.</li></ul>
              <p class="muted">It sends through a mail account you already have. ContentFlurry never sees your mail, and messages have no tracking. <a href="https://contentflurry.com/guides/email">Read the guide to email</a></p>
              <div class="actions"><a class="button primary" href="/admin/email/edit">Set up email</a></div></section>`,
        );
      const tested = c.req.query("tested") !== undefined;
      const topics = Object.entries(mailTopics).filter(([id]) => m.topics.some((t) => t === id));
      return page(
        c,
        "Email",
        html`<div class="page-head"><div><h1>Email ${m.problem ? html`<span class="badge low">Not working</span>` : ""}</h1>
          <p class="lede">Your site sends as ${m.fromName ? `${m.fromName}, ` : ""}${m.fromAddress}.</p></div>
          <form method="post" action="/admin/email/test">${hidden(c)}<button>Send a test</button></form></div>
        ${
          m.problem
            ? html`<section class="card error" role="alert"><h2>The last message didn't go out</h2><p>${m.problem}.</p>
                <p class="muted">What's waiting for you is tried again for ${keepMailDays} days.</p>
                <div class="actions"><a class="button primary" href="/admin/email/edit">Change the settings</a></div></section>`
            : tested
              ? html`<section class="card" role="status"><h2>We sent a test to ${m.notifyTo}</h2><p>Check that it arrived. If it isn't there in a few minutes, look in your spam folder, and mark it as not spam.</p></section>`
              : ""
        }
        <section class="card"><div class="card-head"><h2>How it's set up</h2><a class="button" href="/admin/email/edit">Change</a></div>
          <dl class="facts mail-facts"><dt>Mail server</dt><dd>${m.host}</dd>
            <dt>Last sent</dt><dd>${m.sentAt ? localTime(m.sentAt) : "Nothing yet"}</dd>
            <dt>Messages for you go to</dt><dd>${m.notifyTo}</dd>
            <dt>You hear when</dt><dd>${topics.length ? html`<ul>${topics.map(([, t]) => html`<li>${t.label}</li>`)}</ul>` : "Never. Nothing is ticked."}</dd></dl></section>
        <section class="card"><h2>Turn it off</h2>
          <p class="muted">Deletes the saved account and anything waiting to be sent. You can still copy invite links yourself.</p>
          <div class="actions">${button(c, "/admin/email/off", "Turn email off", "danger", "Turn email off? The saved mail account is deleted from your site.")}</div></section>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // Confirming comes before the form. If it runs out while someone fills it in, `hold` keeps it.
  const editMail = (c: Context) => {
    if (!options.sendMail) return c.notFound();
    try {
      broker.mayChangeMail(me());
      const m = broker.mailSettings(me());
      return page(
        c,
        "Set up email",
        html`<p class="crumb"><a href="/admin/email">← Email</a></p>
          <div class="page-head"><div><h1>${m ? "Change email" : "Set up email"}</h1></div></div>
          ${mailForm(c)}`,
      );
    } catch (err) {
      return fail(c, err);
    }
  };
  app.get("/admin/email/edit", editMail);
  app.post("/admin/email/edit", editMail);

  app.post("/admin/email", async (c) => {
    if (!options.sendMail) return c.notFound();
    const body = formData(c);
    const text = (name: string) => (typeof body[name] === "string" ? (body[name] as string) : "");
    const known = mailProviders.find((p) => p.id === text("provider"));
    try {
      broker.saveMail(me(), secret, {
        host: known?.host ?? text("host"),
        port: known?.port ?? Number(text("port")),
        username: known ? "" : text("username"),
        password: known?.spaced ? text("password").replace(/\s+/g, "") : text("password"),
        fromAddress: text("from"),
        fromName: text("name"),
        notifyTo: text("to"),
        topics: listOf(body.topic),
      });
      await testMail(c, broker.mailSettings(me())?.notifyTo ?? "");
      return c.redirect("/admin/email?tested", 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-AUTH008")
        return confirmFirst(c, err, { hold: true });
      return fail(c, err);
    }
  });

  app.post("/admin/email/:action", async (c) => {
    if (!options.sendMail) return c.notFound();
    try {
      const m = broker.mailSettings(me());
      if (!m) return c.redirect("/admin/email", 303);
      if (c.req.param("action") === "off") {
        broker.removeMail(me());
        return c.redirect("/admin/email", 303);
      }
      if (c.req.param("action") !== "test") return c.notFound();
      await testMail(c, m.notifyTo);
      return c.redirect("/admin/email?tested", 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  // ---- Cloudflare: copies of pages near visitors (D-129).
  const showCdn = (c: Context, look?: string) =>
    page(
      c,
      "Cloudflare",
      cdnPage({
        host: new URL(originOf(c)).host,
        problem: broker.cdn(me())?.problem ?? null,
        look,
        hidden: hidden(c),
        off: button(
          c,
          "/admin/cdn/off",
          "Turn it off",
          "danger",
          "Turn it off? Every copy Cloudflare has is cleared, and the saved token is deleted from your site.",
        ),
      }),
    );
  app.get("/admin/cdn", (c) => {
    if (!options.cdn) return c.notFound();
    try {
      return broker.cdn(me()) ? showCdn(c) : page(c, "Cloudflare", cdnIntro);
    } catch (err) {
      return fail(c, err);
    }
  });
  const editCdn = (c: Context, problem?: string, zone?: string) => {
    if (!options.cdn) return c.notFound();
    try {
      broker.mayChangeCdn(me());
      const now = broker.cdn(me());
      return page(
        c,
        "Set up Cloudflare",
        cdnForm({
          zone: zone ?? now?.zone ?? "",
          saved: now !== null,
          problem,
          hidden: hidden(c),
        }),
        problem ? 400 : 200,
      );
    } catch (err) {
      return fail(c, err);
    }
  };
  app.get("/admin/cdn/edit", (c) => editCdn(c));
  app.post("/admin/cdn/edit", (c) => editCdn(c));
  app.post("/admin/cdn", async (c) => {
    if (!options.cdn) return c.notFound();
    const body = formData(c);
    const typed = { zone: String(body.zone ?? ""), token: String(body.token ?? "") };
    try {
      const account = broker.cdnToTry(me(), secret, typed);
      const problem = await options.cdn.clear(account);
      if (problem) return editCdn(c, `${problem}.`, typed.zone);
      broker.saveCdn(me(), secret, account);
      return c.redirect("/admin/cdn", 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-AUTH008")
        return confirmFirst(c, err, { hold: true });
      if (isContentFlurryError(err) && err.code === "CF-CDN001")
        return editCdn(c, err.message, typed.zone);
      return fail(c, err);
    }
  });
  app.post("/admin/cdn/:action", async (c) => {
    const { cdn } = options;
    if (!cdn) return c.notFound();
    try {
      if (!broker.cdn(me())) return c.redirect("/admin/cdn", 303);
      const action = c.req.param("action");
      if (action === "check") {
        const look = await cdn.look(`${originOf(c)}/`);
        return look.problem
          ? page(
              c,
              "Cloudflare",
              html`<p class="crumb"><a href="/admin/cdn">← Cloudflare</a></p><section class="card error" role="alert"><h1>We couldn't open your site from outside</h1><p>${look.problem}.</p>
                <p>We tried ${originOf(c)}. This works only once your site is online, at the address visitors use.</p></section>`,
              400,
            )
          : showCdn(c, look.found);
      }
      if (action !== "off" && action !== "clear") return c.notFound();
      // It reads the token at once. With the settings gone before it asks, no page is kept after that.
      const clearing = cdn.clear();
      if (action === "off") broker.removeCdn(me());
      const problem = await clearing;
      const title = action === "off" ? "Cloudflare is off" : "Every copy was cleared";
      return page(
        c,
        "Cloudflare",
        html`<p class="crumb"><a href="/admin/cdn">← Cloudflare</a></p><section class="card" role="status"><h1>${problem && action === "clear" ? "The copies weren't cleared" : title}</h1>
          ${
            problem
              ? html`<p>${problem}. Copies that Cloudflare already has are gone within an hour by themselves.</p>`
              : action === "off"
                ? html`<p>Visitors get every page from your own server again. You can delete the rule and the token in Cloudflare.</p>`
                : html`<p>The next visitor to each page gets it fresh from your server.</p>`
          }</section>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // ---- Plugins: the owner sees each permission in plain words and approves exactly that list.
  const versionList = (
    c: Context,
    name: string,
    list: ReturnType<typeof broker.pluginVersions>,
    canGoBack: boolean,
  ) =>
    list.length || canGoBack
      ? html`<details class="plugin-versions"${list.some((v) => v.status === "proposed") ? html` open` : ""}>
          <summary>Versions (${list.length})</summary>
          <ul class="plain">${list.map(
            (v) => html`<li>
              <strong>${v.note}</strong> ${v.status === "active" ? html`<span class="badge">In use</span>` : v.status === "proposed" ? html`<span class="badge">New</span>` : ""}
              <span class="muted">${who(v.createdBy)} · ${when(v.createdAt)}</span>
              <a href="/admin/plugins/versions/${v.id}">See the code</a>
              ${v.status === "active" ? "" : html`<form method="post" action="/admin/plugins/${name}/use" class="inline">${hidden(c)}<button name="version" value="${v.id}">Use this version</button></form>`}
            </li>`,
          )}</ul>
          ${canGoBack ? html`<form method="post" action="/admin/plugins/${name}/use" class="inline">${hidden(c)}<button name="version" value="original">Go back to the original</button></form>` : ""}
        </details>`
      : "";

  app.get("/admin/plugins/versions/:id", (c) => {
    let version: ReturnType<typeof broker.pluginVersion>;
    try {
      version = broker.pluginVersion(me(), c.req.param("id"));
    } catch (err) {
      return fail(c, err);
    }
    return page(
      c,
      `Plugin ${version.name}`,
      html`<h1>${version.name}: ${version.note}</h1>
        <p class="muted">${who(version.createdBy)} · ${when(version.createdAt)} · <a href="/admin/plugins">Back to Plugins</a></p>
        ${Object.entries(version.files).map(([path, text]) => html`<section class="card"><h2><code>${path}</code></h2><pre tabindex="0"><code>${text}</code></pre></section>`)}`,
    );
  });

  app.post("/admin/plugins/:name/use", async (c) => {
    const choice = String(formData(c).version ?? "");
    try {
      await broker.usePluginVersion(
        me(),
        c.req.param("name"),
        choice === "original" ? null : choice,
      );
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/plugins");
  });

  const pluginLabel = (name: string) => options.pluginShelf?.entry(name)?.label ?? name;
  const shown = (c: Context) => [formData(c).permission ?? []].flat().map(String);
  const permissionFields = (list: readonly string[]) =>
    list.map((x) => html`<input type="hidden" name="permission" value="${x}" />`);

  /** Where a plugin that shows on one page can be seen, or what's missing. */
  const pluginPlace = (name: string) => {
    const where = options.pluginShelf?.entry(name)?.page;
    if (!where) return "";
    const found = where.slugs.map((slug) => broker.bySlug(me(), "page", slug)).find(Boolean);
    const route = broker.types.page?.route;
    if (found?.slug && route) {
      const path = route.replace(":slug", found.slug);
      return html`<p>It shows on <a href="${path}" target="_blank" rel="noopener">${path}</a>.</p>`;
    }
    return html`<p class="warning"><strong>It needs a page to show on.</strong> Publish a page with the address <code>${where.slugs[0]}</code>, and the form appears on it. <a href="/admin/new/page">New page</a></p>`;
  };

  /** What plugins can show in the text of a page, for the editor. `name` is how the text says it. */
  const textPieces = () => {
    const all = options.plugins?.textPieces() ?? [];
    return all.map((x) => ({
      name: textPieceName(x, all),
      label: [pluginLabel(x.plugin), x.piece.label].filter(Boolean).join(": "),
      on: options.plugins?.isActive(x.plugin) ?? false,
    }));
  };

  const themePlaces = () => options.site?.places?.() ?? [];
  /** The pieces of plugins that are on, each with its name and whether visitors can see it. */
  const placed = () => {
    const places = themePlaces();
    return (options.plugins?.pieces() ?? [])
      .filter((x) => options.plugins?.isActive(x.plugin))
      .map((x) => ({
        ...x,
        label: [pluginLabel(x.plugin), x.piece.label].filter(Boolean).join(": "),
        shows: places.some((p) => p.id === x.place),
      }));
  };
  /** Pieces the owner didn't hide, that the theme has no place for. */
  const homeless = () => placed().filter((x) => x.place !== null && !x.shows);
  const missingPlaces = (pieces: ReturnType<typeof placed>) => {
    const names = [...new Set(pieces.map((x) => `“${placeLabel(x.place ?? "")}”`))];
    return `Your theme has no place called ${andList(names)}.`;
  };
  /** Where a plugin shows, in a sentence, with a link to change it. */
  const whereItShows = (name: string) => {
    const mine = placed().filter((x) => x.plugin === name);
    if (!mine.length) return "";
    const at = mine.filter((x) => x.shows).map((x) => placeLabel(x.place ?? "", themePlaces()));
    const lost = mine.find((x) => x.place !== null && !x.shows);
    return html`<p${lost ? html` class="warning"` : ""}>${
      at.length
        ? html`Its place is <strong>${andList(at)}</strong>.`
        : lost
          ? html`<strong>It isn't showing.</strong> ${missingPlaces([lost])}`
          : "You've hidden it from your pages."
    } <a href="/admin/places" aria-label="Change where ${pluginLabel(name)} shows">Change</a></p>`;
  };

  // Where plugins show (D-122): the theme says where the places are, the owner says what goes in each.
  app.get("/admin/places", (c) => {
    if (!manages() || !options.plugins || !options.site?.places) return c.notFound();
    const places = themePlaces();
    const pieces = placed();
    const moved = pieces.find((x) => `${x.plugin}/${x.slot}` === c.req.query("moved"));
    const row = (x: (typeof pieces)[number], i: number, all: typeof pieces) => {
      const choices = places.filter(
        (p) => p.id !== x.place && (!x.piece.places || [...x.piece.places, x.slot].includes(p.id)),
      );
      const id = `to-${x.plugin}-${x.slot.replaceAll(".", "-")}`;
      const only = options.pluginShelf?.entry(x.plugin)?.page;
      return html`<li${x === moved ? html` class="just-moved"` : ""}>
        <div class="grow"><strong>${x.label}</strong>
          ${x.place !== null && !x.shows ? html`<br /><span class="warning">Your theme has no “${placeLabel(x.place)}”. Pick another place, or hide it. It comes back by itself if you switch to a theme that has one.</span>` : ""}
          ${only ? html`<br /><span class="muted">Only on your ${only.title.toLowerCase()} page</span>` : ""}
        </div>
        <form method="post" action="/admin/places" class="inline actions">${hidden(c)}<input type="hidden" name="plugin" value="${x.plugin}" /><input type="hidden" name="slot" value="${x.slot}" />
          ${
            x.shows && all.length > 1
              ? html`<button name="go" value="up" class="quiet" aria-label="Move ${x.label} up" title="Move up" ${i === 0 ? "disabled" : ""}>↑</button><button name="go" value="down" class="quiet" aria-label="Move ${x.label} down" title="Move down" ${i === all.length - 1 ? "disabled" : ""}>↓</button>`
              : ""
          }
          <label class="visually-hidden" for="${id}">Where ${x.label} shows</label>
          <select id="${id}" name="place">${choices.map((p) => html`<option value="${p.id}">${p.label}</option>`)}${x.place !== null ? html`<option value="">Nowhere (hide it)</option>` : ""}</select>
          <button name="go" value="move" aria-label="Move ${x.label} there">Move</button>
        </form>
      </li>`;
    };
    const group = (heading: string, list: typeof pieces, empty: string) =>
      html`<section class="card place"><h2>${heading}</h2>${list.length ? html`<ul class="list">${list.map(row)}</ul>` : html`<p class="muted">${empty}</p>`}</section>`;
    const design = broker.query(me(), "design", { drafts: true, limit: 1 })[0] ?? null;
    // One that everyone can open, since the preview shows what a visitor gets.
    const newest = broker
      .query(me(), "post", { orderBy: ["publishedAt", "desc"], limit: 20 })
      .find((d) => d.audience === "everyone");
    const article =
      (newest?.slug && broker.types.post?.route?.replace(":slug", newest.slug)) || null;
    const see = c.req.query("see") === "home" || !article ? "home" : "article";
    const at = see === "home" ? "/" : (article ?? "/");
    return page(
      c,
      "Plugin places",
      html`<div class="page-head"><div><h1>Plugin places</h1>
          <p class="lede">${places.length ? `Your theme has ${places.length === 1 ? "one place" : `${places.length} places`} where plugins can show. Choose what goes in each. Changes are live straight away.` : "Your theme has no places for plugins yet. Ask Claude to add some, or switch to a theme that has them."}</p></div></div>
        ${moved ? html`<section class="card theme-updated" role="status"><h2>${moved.place === null ? `${moved.label} is hidden` : `${moved.label} is moved`}</h2><p>${moved.place === null ? "It's off your pages, except where someone put it in the text of one. Nothing it collected is lost. Move it to a place to show it again." : html`Its place is now <strong>${placeLabel(moved.place, places)}</strong>.`}</p></section>` : ""}
        ${
          pieces.length
            ? html`<div class="places-grid"><div>
              ${places.map((p) =>
                group(
                  p.label,
                  pieces.filter((x) => x.place === p.id),
                  "Nothing here, and visitors see no gap.",
                ),
              )}
              ${group(
                "Not showing",
                pieces.filter((x) => !x.shows),
                "Every plugin that has something to show is in a place above.",
              )}
            </div>
            <section class="card places-preview"><h2>${see === "home" ? "Your home page" : "Your newest article"}</h2>
              <iframe title="${see === "home" ? "Your home page" : "Your newest article"}" src="${designPreviewSrc(design)}&amp;_path=${encodeURIComponent(at)}"></iframe>
              <div class="actions">${article ? html`<a class="button" href="/admin/places?see=${see === "home" ? "article" : "home"}">${see === "home" ? "Show an article" : "Show the home page"}</a>` : ""}<a class="button" href="${at}" target="_blank" rel="noopener">Open it</a></div>
            </section></div>`
            : html`<section class="card"><h2>No plugin shows on your pages yet</h2><p>When you add one that does, such as a newsletter signup, you choose its place here.</p><div class="actions"><a class="button primary" href="/admin/plugins">See the plugins</a></div></section>`
        }`,
      200,
      true,
    );
  });

  app.post("/admin/places", (c) => {
    if (!manages() || !options.plugins || !options.site?.places) return c.notFound();
    const body = formData(c);
    const which = { plugin: String(body.plugin ?? ""), slot: String(body.slot ?? "") };
    if (!placed().some((x) => x.plugin === which.plugin && x.slot === which.slot))
      return c.notFound();
    const go = body.go === "up" || body.go === "down" ? body.go : null;
    try {
      options.plugins.movePiece(
        me(),
        which,
        go ?? { place: String(body.place ?? "") || null },
        themePlaces(),
      );
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(
      `/admin/places?moved=${encodeURIComponent(`${which.plugin}/${which.slot}`)}`,
      303,
    );
  });

  app.get("/admin/plugins", async (c) => {
    const shelf = options.pluginShelf;
    const list = options.plugins?.list() ?? [];
    const errors = options.pluginErrors?.() ?? [];
    let versions: ReturnType<typeof broker.pluginVersions>;
    let offers: Awaited<ReturnType<PluginShelf["offers"]>>;
    try {
      versions = broker.pluginVersions(me());
      offers = (await shelf?.offers(me())) ?? [];
    } catch (err) {
      return fail(c, err);
    }
    const installed = new Set(list.map((p) => p.plugin.info.name));
    // A built-in plugin that was removed is offered again below instead.
    const newPlugins = [...new Set(versions.map((v) => v.name))].filter(
      (n) =>
        !installed.has(n) &&
        (!shelf?.entry(n) || versions.some((v) => v.name === n && v.status === "proposed")),
    );
    const name = c.req.query("plugin") ?? "";
    const label = pluginLabel(name);
    const done = c.req.query("done");
    const said =
      done === "added" && installed.has(name)
        ? {
            title: `${label} is on`,
            text: missingServices(name).length
              ? `It still needs ${missingServices(name)[0]}. Choose Add it below.`
              : pluginPlace(name) ||
                whereItShows(name) ||
                "It works in the background. There's nothing new to see on your pages.",
          }
        : done === "updated" && installed.has(name)
          ? {
              title: `${label} is updated`,
              text: "Your site uses the new version now. If something looks wrong, choose Go back below.",
            }
          : done === "checked" && installed.has(name)
            ? shelf?.update(me(), name)
              ? { title: `There's a new version of ${label}`, text: "See the update below." }
              : { title: `${label} is up to date`, text: "npm has no newer version." }
            : done === "removed" && !installed.has(name)
              ? {
                  title: `${label} is removed`,
                  text: "It's off your site. What it collected is kept, and is still listed under Plugins.",
                }
              : null;
    return page(
      c,
      "Plugins",
      html`<h1>Plugins</h1>
        <p class="muted">Plugins run in a sandbox: they can only do what you approve here, and one that keeps failing is turned off on its own.</p>
        ${said ? html`<section class="card theme-updated" role="status"><h2>${said.title}</h2>${typeof said.text === "string" ? html`<p>${said.text}</p>` : said.text}</section>` : ""}
        ${errors.map((e) => html`<section class="card error"><p>${e}</p></section>`)}
        ${newPlugins.map((n) => {
          const mine = versions.filter((v) => v.name === n);
          const fresh = mine.some((v) => v.status === "proposed");
          return html`<section class="card">
            <h2>${n} <span class="badge">${fresh ? "New from Claude" : "Removed"}</span></h2>
            <p class="muted">${fresh ? "Claude wrote this plugin. Use a version to install it; it then asks for your approval before it runs." : "This plugin is off your site. Use a version to add it again."}</p>
            ${versionList(c, n, mine, false)}
          </section>`;
        })}
        ${list.length || errors.length || newPlugins.length || offers.length ? "" : html`<section class="card"><p>No plugins yet. Add a plugin folder to <code>plugins</code> in contentflurry.config.ts, or ask Claude to write one.</p></section>`}
        ${list.map(({ plugin, state, unapproved, asks }) => {
          const { name, version, description, permissions } = plugin.info;
          const label = pluginLabel(name);
          const mine = versions.filter((v) => v.name === name);
          const live = mine.find((v) => v.status === "active");
          const ready = shelf?.update(me(), name);
          const folder = options.pluginHasFolder?.(name) ?? false;
          const source = shelf?.npmSource(name);
          const stuck = broker.pluginProblems(me()).find((x) => x.plugin === name);
          const nextRuns = broker.pluginNextRuns(me(), name);
          const status =
            state.status === "disabled"
              ? "Off"
              : state.status === "pending" || unapproved.length
                ? "Waiting for your approval"
                : "On";
          return html`<section class="card" id="plugin-${name}">
            <h2>${label} <span class="muted">${version}</span> <span class="badge">${status}</span></h2>
            <p>${description}</p>
            ${source ? html`<p class="muted">From npm: ${npmLink(source.package)}</p>` : ""}
            ${status === "On" && !(done === "added" && c.req.query("plugin") === name) ? html`${pluginPlace(name)}${whereItShows(name)}` : ""}
            ${
              ready
                ? html`<div class="plugin-ready"><div class="grow"><strong>${ready.to ? `Version ${ready.to}` : "A new version"} is ready.</strong> ${ready.releases[0]?.changes[0] ?? ""}</div><a class="button primary" href="/admin/plugins/update/${name}">See the update</a></div>`
                : ""
            }
            <p><strong>It asks to:</strong></p>
            <ul>${asks.length ? asks.map((a, i) => html`<li>${a}${unapproved.includes(permissions[i] ?? "") && state.status !== "pending" ? html` <em>(new)</em>` : ""}</li>`) : html`<li>Nothing beyond its own data</li>`}</ul>
            ${status === "On" && missingServices(name).length ? html`<div class="plugin-ready"><div class="grow"><strong>It needs ${missingServices(name)[0]}.</strong> Until you add it, part of it doesn't work.</div><a class="button primary" href="/admin/plugins/${name}/settings#services">Add it</a></div>` : ""}
            ${state.lastError ? html`<p class="muted">Last problem: ${state.lastError}</p>` : ""}
            ${nextRuns.length ? html`<p class="muted">Runs next: ${nextRuns.map((r) => localTime(r.at)).join(", ")}</p>` : ""}
            ${
              stuck
                ? html`<div class="plugin-ready"><div class="grow"><strong>It couldn't finish ${stuck.count === 1 ? "something" : `${stuck.count} things`}.</strong> ${stuck.problem}</div>
                  <form method="post" action="/admin/plugins/${name}/problems" class="inline actions">${hidden(c)}${status === "On" ? html`<button name="action" value="again" aria-label="Try again for ${label}">Try again</button>` : ""}<button name="action" value="dismiss" class="quiet" aria-label="Dismiss ${label}'s problem">Dismiss</button></form></div>`
                : ""
            }
            ${live && live.createdBy !== me().id && live.createdBy.startsWith("agent:") ? html`<p class="muted">Running a version Claude wrote.</p>` : ""}
            ${versionList(c, name, mine, Boolean(plugin.version) && folder)}
            <div class="actions">
              <form method="post" action="/admin/plugins/${name}" class="inline">
                ${hidden(c)}
                ${
                  state.status === "active" && !unapproved.length
                    ? html`<button name="action" value="off" aria-label="Turn off ${label}">Turn off</button>`
                    : html`<button class="primary" name="action" value="approve" aria-label="Approve and turn on ${label}">Approve and turn on</button>`
                }
              </form>
              ${hasSettings(name) || hasServices(name) ? html`<a class="button" href="/admin/plugins/${name}/settings" aria-label="${label} settings">Settings</a>` : ""}
              ${live?.replaces ? html`<form method="post" action="/admin/plugins/${name}/use" class="inline" data-confirm="Go back to ${label} as it was before the update? You can update again at any time." data-confirm-action="Go back">${hidden(c)}<button name="version" value="${live.replaces}" aria-label="Go back to ${label} before the update">Go back</button></form>` : ""}
              ${source && shelf?.offersNpm && !ready ? html`<form method="post" action="/admin/plugins/npm/check" class="inline" data-busy="Asking npm…">${hidden(c)}<button name="plugin" value="${name}" aria-label="Check for a new version of ${label}">Check for a new version</button></form>` : ""}
              ${folder || !shelf ? "" : html`<form method="post" action="/admin/plugins/${name}/remove" class="inline" data-confirm="Remove ${label} from your site? What it collected is kept, and you can add it again at any time." data-confirm-action="Remove">${hidden(c)}<button class="quiet" aria-label="Remove ${label}">Remove</button></form>`}
            </div>
          </section>`;
        })}
        ${
          offers.length
            ? html`<h2 class="section-head">Add a plugin</h2>
              <p class="muted">These come with ContentFlurry. Need something else? Ask Claude to write it.</p>
              <ul class="theme-gallery">${offers.map(
                (o) =>
                  html`<li class="card plugin-offer"><h3>${o.label}</h3><p class="muted">${o.blurb}</p><div class="actions"><a class="button" href="/admin/plugins/add/${o.id}" aria-label="Add ${o.label}">Add</a></div></li>`,
              )}</ul>`
            : ""
        }
        ${
          shelf?.offersNpm
            ? html`<section class="card"><h2>Add a plugin from npm</h2>
              <p>Anyone can publish a plugin on npm, a public library of code. <a href="https://www.npmjs.com/search?q=keywords:contentflurry-plugin" target="_blank" rel="noopener noreferrer">Browse ContentFlurry plugins on npm</a>, then copy the name of the one you want.</p>
              ${npmForm(c)}</section>`
            : ""
        }`,
    );
  });

  const npmLink = (name: string) =>
    html`<a href="https://www.npmjs.com/package/${name}" target="_blank" rel="noopener noreferrer">${name}</a>`;
  const whoMadeIt = (
    offer: { package: string; version: string; about: NpmOffer["about"] },
    what: string,
  ) => html`${offer.about.deprecated ? html`<section class="card must-choose"><h2>Its maker says not to use it any more</h2><p>${offer.about.deprecated}</p></section>` : ""}
        <section class="card"><h2>Who made it</h2>
          <ul>
            <li>${npmLink(offer.package)}, version ${offer.version}</li>
            ${offer.about.publisher ? html`<li>Published by <strong>${offer.about.publisher}</strong> on npm</li>` : ""}
            ${offer.about.license ? html`<li>License: ${offer.about.license}</li>` : ""}
            <li>${offer.about.repository ? html`<a href="${offer.about.repository}" target="_blank" rel="noopener noreferrer">Its source code</a>` : "It doesn't say where its source code is"}</li>
          </ul>
          <p class="warning"><strong>ContentFlurry didn't check this ${what}.</strong> Add it only if you trust the people who made it.</p>
        </section>`;
  const npmForm = (c: Context, typed = "") =>
    html`<form method="post" action="/admin/plugins/npm/look" data-busy="Asking npm…">${hidden(c)}
      <label for="npm-package">Name on npm</label>
      <div class="copy-row"><input id="npm-package" name="package" value="${typed}" required maxlength="300" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="contentflurry-plugin-guestbook" /><button class="primary">Look it up</button></div>
      <p class="muted">You see what it does and may do before anything is added. npm sees your server's address, and nothing about you or your visitors.</p></form>`;

  // A plugin from npm: look it up, see what it does, then add exactly that version (D-105).
  app.post("/admin/plugins/npm/look", async (c) => {
    const shelf = options.pluginShelf;
    if (!shelf?.offersNpm) return c.notFound();
    const typed = String(formData(c).package ?? "");
    try {
      const name = await shelf.look(me(), typed);
      return c.redirect(`/admin/plugins/npm/look?package=${encodeURIComponent(name)}`, 303);
    } catch (err) {
      if (!isContentFlurryError(err) || !err.code.startsWith("CF-PLG")) return fail(c, err);
      return page(
        c,
        "Add a plugin from npm",
        html`<p><a href="/admin/plugins">← Plugins</a></p><h1>Add a plugin from npm</h1>
          <section class="card error" role="alert"><h2>${err.message}</h2><p>${err.fix}</p><p class="muted">Code ${err.code}</p></section>
          <section class="card">${npmForm(c, typed)}</section>`,
        400,
      );
    }
  });

  app.get("/admin/plugins/npm/look", async (c) => {
    let offer: NpmOffer | null;
    try {
      offer = (await options.pluginShelf?.npmOffer(me(), c.req.query("package") ?? "")) ?? null;
    } catch (err) {
      return fail(c, err);
    }
    if (!offer) return c.redirect("/admin/plugins");
    const keeps = offer.types.map((t) => t.replaceAll("_", " "));
    return page(
      c,
      `Add ${offer.name}`,
      html`<p><a href="/admin/plugins">← Plugins</a></p>
        <div class="page-head"><div><h1>Add ${offer.name}</h1><p class="lede">${offer.description}</p></div></div>
        ${offer.problem ? html`<section class="card error" role="alert"><h2>It can't be added to your site</h2><p>It can't be added because ${offer.problem}. Nothing on your site changed.</p></section>` : ""}
        ${whoMadeIt(offer, "plugin")}
        <section class="card"><h2>What it may do</h2>
          <ul>${offer.asks.map((a) => html`<li>${a}</li>`)}
            ${keeps.length ? html`<li>Keep its own list of ${andList(keeps)} on your site. You find it under Plugins. Claude can't see it unless you allow that.</li>` : ""}
            <li>Show things on your pages, where your theme has a place for them, and receive forms that visitors send</li></ul>
          <p class="muted">It can't do anything else. It runs in a sandbox, with no access to your files, passwords or other sites.</p>
          ${
            offer.problem
              ? html`<div class="actions"><a class="button" href="/admin/plugins">Back to Plugins</a></div>`
              : html`<form method="post" action="/admin/plugins/npm/add">${hidden(c)}${permissionFields(offer.permissions)}<input type="hidden" name="package" value="${offer.package}" /><input type="hidden" name="version" value="${offer.version}" />
            <div class="actions"><button class="primary">Add and turn on</button><a class="button" href="/admin/plugins">Cancel</a></div></form>`
          }
        </section>`,
    );
  });

  app.post("/admin/plugins/npm/add", async (c) => {
    const shelf = options.pluginShelf;
    if (!shelf?.offersNpm) return c.notFound();
    const body = formData(c);
    try {
      const name = await shelf.addFromNpm(
        me(),
        String(body.package ?? ""),
        String(body.version ?? ""),
        shown(c),
      );
      return c.redirect(`/admin/plugins?done=added&plugin=${encodeURIComponent(name)}`, 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/plugins/npm/check", async (c) => {
    const shelf = options.pluginShelf;
    if (!shelf?.offersNpm) return c.notFound();
    const name = String(formData(c).plugin ?? "");
    try {
      await shelf.checkNpm(me(), name);
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(`/admin/plugins?done=checked&plugin=${encodeURIComponent(name)}`, 303);
  });

  // What a plugin does and may do, before anything happens.
  app.get("/admin/plugins/add/:name", async (c) => {
    let offer: Awaited<ReturnType<PluginShelf["offers"]>>[number] | undefined;
    try {
      offer = (await options.pluginShelf?.offers(me()))?.find((o) => o.id === c.req.param("name"));
    } catch (err) {
      return fail(c, err);
    }
    if (!offer) return c.redirect("/admin/plugins");
    const keeps = offer.types.map((t) => plural(t).toLowerCase());
    return page(
      c,
      `Add ${offer.label}`,
      html`<p><a href="/admin/plugins">← Plugins</a></p>
        <div class="page-head"><div><h1>Add ${offer.label}</h1><p class="lede">${offer.blurb}</p></div></div>
        <section class="card"><h2>What it may do</h2>
          <ul>${offer.asks.map((a) => html`<li>${a}</li>`)}
            ${keeps.length ? html`<li>Keep its own list of ${andList(keeps)} on your site. You find it under Plugins. Claude can't see it unless you allow that.</li>` : ""}</ul>
          <p class="muted">It can't do anything else. It runs in a sandbox, with no access to your files, passwords or other sites.</p>
          ${broker.mailSettings(me()) || !offer.permissions.includes("email:send") || !options.sendMail ? "" : html`<p class="warning">Your site can't send email yet, so you'll find new messages under Plugins only. <a href="/admin/email">Set up email</a></p>`}
          ${pluginPlace(offer.id)}
          <form method="post" action="/admin/plugins/add/${offer.id}">${hidden(c)}${permissionFields(offer.permissions)}
            <div class="actions"><button class="primary">Add and turn on</button><a class="button" href="/admin/plugins">Cancel</a></div></form>
        </section>`,
    );
  });

  app.post("/admin/plugins/add/:name", async (c) => {
    const name = c.req.param("name");
    if (!options.pluginShelf) return c.notFound();
    try {
      await options.pluginShelf.add(me(), name, shown(c));
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(`/admin/plugins?done=added&plugin=${encodeURIComponent(name)}`, 303);
  });

  app.get("/admin/plugins/update/:name", async (c) => {
    const name = c.req.param("name");
    const shelf = options.pluginShelf;
    let u: ReturnType<PluginShelf["update"]>;
    let asks: { permission: string; asks: string }[];
    try {
      u = shelf?.update(me(), name) ?? null;
      if (!shelf || !u) return c.redirect("/admin/plugins");
      asks = await shelf.newPermissions(me(), name, u.clash);
    } catch (err) {
      return fail(c, err);
    }
    const form = (text: string, kind: string, plain: boolean, ask = "") =>
      html`<form method="post" action="/admin/plugins/update/${name}" class="inline" ${ask ? html`data-confirm="${ask}" data-confirm-action="${text}"` : ""}>${hidden(c)}${permissionFields(asks.map((a) => a.permission))}<input type="hidden" name="version" value="${u.to ?? ""}" />${plain ? html`<input type="hidden" name="plain" value="1" />` : ""}<button class="${kind}">${text}</button></form>`;
    const without = form(
      "Update without Claude's changes",
      "",
      true,
      "Use the new version without Claude's changes? The plugin as it is now is kept, so you can go back.",
    );
    return page(
      c,
      `Update ${u.label}`,
      html`<p><a href="/admin/plugins">← Plugins</a></p>
        <div class="page-head"><div><h1>Update ${u.label}</h1>
          <p class="lede">${u.to ? `${u.from ? `From version ${u.from} to ${u.to}` : `The new version is ${u.to}`}. ` : ""}What it collected stays, and you can go back at any time.</p></div></div>
        <section class="card"><h2>What's new</h2>
          ${
            u.releases.length
              ? u.releases.map(
                  (r) =>
                    html`${u.releases.length > 1 ? html`<h3>${r.version}</h3>` : ""}<ul>${r.changes.map((x) => html`<li>${x}</li>`)}</ul>`,
                )
              : html`<p>The plugin doesn't say what changed.</p>`
          }
        </section>
        <section class="card ${asks.length ? "must-choose" : ""}"><h2>What it may do</h2>
          ${asks.length ? html`<p>The new version also asks to:</p><ul>${asks.map((a) => html`<li><strong>${a.asks}</strong></li>`)}</ul><p class="muted">Updating allows this too.</p>` : html`<p>The same as now. It asks for nothing new.</p>`}
        </section>
        ${
          u.clash
            ? html`<section class="card must-choose"><h2>Claude's changes don't fit the new version</h2><p>Claude changed this plugin for you, in the same places as the new version. You can update without those changes, then ask Claude to make them again. The plugin as it is now is kept, so you can go back to it.</p></section>`
            : u.changed
              ? html`<section class="card"><h2>Claude's changes come along</h2><p>Claude changed this plugin for you. Those changes and what's new are in different places, so you keep both.</p></section>`
              : ""
        }
        <div class="actions">${u.clash ? without : html`${form(asks.length ? "Allow and update" : "Update", "primary", false)}${u.changed ? without : ""}`}<a class="button" href="/admin/plugins">Not now</a></div>`,
    );
  });

  app.post("/admin/plugins/update/:name", async (c) => {
    const name = c.req.param("name");
    if (!options.pluginShelf) return c.notFound();
    const body = formData(c);
    const version = typeof body.version === "string" ? body.version : undefined;
    try {
      await options.pluginShelf.applyUpdate(me(), name, body.plain === "1", shown(c), version);
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(`/admin/plugins?done=updated&plugin=${encodeURIComponent(name)}`, 303);
  });

  app.post("/admin/plugins/:name/remove", async (c) => {
    const name = c.req.param("name");
    if (!options.pluginShelf) return c.notFound();
    try {
      await options.pluginShelf.remove(me(), name);
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(`/admin/plugins?done=removed&plugin=${encodeURIComponent(name)}`, 303);
  });

  const hasServices = (name: string) =>
    Boolean(options.plugins?.has(name)) &&
    Object.keys(options.plugins?.status(name).plugin.info.services ?? {}).length > 0;
  /** What the owner still has to fill in before a plugin can contact its services, in words. */
  const missingServices = (name: string): string[] =>
    options.plugins?.reachesOut && hasServices(name)
      ? options.plugins
          .services(me(), name)
          .filter((s) => !s.ready)
          .map((s) => (s.host ? `a key for ${s.host}` : `the address of its ${s.service} service`))
      : [];

  /** Where a plugin sends things: what's still needed, the owner's keys, and its latest requests (D-117). */
  const servicesCards = (c: Context, name: string, problem?: { service: string; text: string }) => {
    const host = options.plugins;
    if (!host || !hasServices(name)) return "";
    if (!host.reachesOut)
      return html`<section class="card" id="services"><h2>Outside services</h2><p>This plugin contacts outside services, which is turned off on this site.</p></section>`;
    const calls = broker.pluginCalls(me(), name);
    return html`<section class="card" id="services"><h2>Outside services</h2>
      <p class="muted">The plugin can contact these and nothing else. It never sees your keys: ContentFlurry adds them, and only for the address they belong to.</p>
      ${host.services(me(), name).map((s) => {
        const wrong = problem?.service === s.service ? problem.text : "";
        const id = `service-${s.service}`;
        return html`<form method="post" action="/admin/plugins/${name}/services/${s.service}" class="service" autocomplete="off">${hidden(c)}
          <h3>${s.asksHost ? s.service : s.host} <span class="badge">${s.ready ? "Ready" : s.host ? "Needs a key" : "Needs an address"}</span></h3>
          <p class="muted">The plugin says this is to: “${s.why}”</p>
          ${wrong ? html`<p class="warning" role="alert">${wrong}</p>` : ""}
          ${s.asksHost ? html`<label for="${id}-host">Address</label>${s.help ? html`<p class="muted" id="${id}-help">${s.help}</p>` : ""}<input id="${id}-host" name="host" value="${s.host ?? ""}" placeholder="api.example.com" required spellcheck="false" autocapitalize="none" ${s.help ? html`aria-describedby="${id}-help"` : ""} />` : ""}
          ${s.key ? html`<label for="${id}-key">${s.key.label}</label>${s.key.url ? html`<p class="muted">Find it at <a href="${s.key.url}" target="_blank" rel="noopener noreferrer">${s.key.url}</a></p>` : ""}<input id="${id}-key" type="password" name="key" autocomplete="off" spellcheck="false" placeholder="${s.key.saved ? "Saved. Type a new one to replace it" : ""}" ${s.key.saved ? "" : "required"} />` : ""}
          ${s.asksHost || s.key ? html`<div class="actions"><button class="${s.ready ? "" : "primary"}" aria-label="Save ${s.asksHost ? s.service : s.host}">Save</button></div>` : ""}
        </form>`;
      })}</section>
      <section class="card"><h2>Latest requests</h2>
      <p class="muted">Kept for ${keepCallDays} days. What was sent isn't kept, since it could be about someone.</p>
      ${
        calls.length
          ? html`<div class="table-wrap"><table><thead><tr><th>When</th><th>Address</th><th>Result</th></tr></thead><tbody>${calls.map(
              (x) =>
                html`<tr><td>${when(x.at)}</td><td>${x.method} ${x.host}</td><td>${x.problem ?? (x.status === null ? "No answer yet" : `${x.status >= 200 && x.status < 300 ? "Worked" : x.status === 401 || x.status === 403 ? "Refused. Check the key" : "Didn't work"} (${x.status})`)}</td></tr>`,
            )}</tbody></table></div>`
          : html`<p>None yet.</p>`
      }</section>`;
  };

  // What the owner can change about a plugin without touching its code (D-103).
  const pluginSettingsPage = (
    c: Context,
    name: string,
    {
      sent,
      problems = [],
      service,
    }: {
      sent?: Record<string, unknown>;
      problems?: string[];
      service?: { service: string; text: string };
    } = {},
  ) => {
    // Asks the broker first: only people who manage plugins see this.
    broker.pluginVersions(me());
    const { plugin } = (options.plugins as PluginHost).status(name);
    const declared = plugin.info.settings;
    const saved = broker.pluginSettings(name);
    const label = pluginLabel(name);
    const done = problems.length || service ? undefined : c.req.query("done");
    const action = `/admin/plugins/${name}/settings`;
    return page(
      c,
      `${label} settings`,
      html`<p><a href="/admin/plugins">← Plugins</a></p>
        <div class="page-head"><div><h1>${label} settings</h1><p class="lede">Changes show on your site as soon as you save.</p></div></div>
        ${done ? html`<section class="card theme-updated" role="status"><h2>${done === "original" ? "Back to the original settings" : done === "service" ? "Saved" : "Settings saved"}</h2>${done === "service" ? html`<p>${missingServices(name).length ? `It still needs ${missingServices(name)[0]}.` : `${label} has what it needs to contact its services.`}</p>` : pluginPlace(name) || html`<p>Your site uses them now.</p>`}</section>` : ""}
        ${problems.length ? html`<section class="card error" role="alert"><h2>Nothing is saved yet</h2><ul>${problems.map((x) => html`<li>${x}</li>`)}</ul></section>` : ""}
        ${
          hasSettings(name)
            ? html`<section class="card"><form method="post" action="${action}">${hidden(c)}
          ${settingsPicker(declared, sent ?? saved)}
          <div class="actions"><button class="primary">Save settings</button><a class="button" href="/admin/plugins">Cancel</a></div></form></section>`
            : ""
        }
        ${servicesCards(c, name, service)}
        ${
          Object.keys(saved).length
            ? html`<form method="post" action="${action}" data-confirm="Put every setting of ${label} back to how it came? What you typed here is lost." data-confirm-action="Use the original settings">${hidden(c)}<input type="hidden" name="reset" value="1" /><button class="quiet">Use the original settings</button></form>`
            : ""
        }`,
      problems.length || service ? 400 : 200,
    );
  };
  const hasSettings = (name: string) =>
    Boolean(options.plugins?.has(name)) &&
    Object.keys(options.plugins?.status(name).plugin.info.settings ?? {}).length > 0;
  app.get("/admin/plugins/:name/settings", (c) => {
    const name = c.req.param("name");
    if (!hasSettings(name) && !hasServices(name)) return c.notFound();
    try {
      return pluginSettingsPage(c, name);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/plugins/:name/settings", (c) => {
    const name = c.req.param("name");
    if (!options.plugins || !hasSettings(name)) return c.notFound();
    const body = formData(c);
    const reset = body.reset === "1";
    try {
      const declared = options.plugins.status(name).plugin.info.settings;
      const sent = reset ? {} : sentOptions(declared, body);
      const problems = options.plugins.saveSettings(me(), name, sent);
      if (problems.length) return pluginSettingsPage(c, name, { sent, problems });
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(
      `/admin/plugins/${name}/settings?done=${reset ? "original" : "settings"}`,
      303,
    );
  });

  app.post("/admin/plugins/:name/services/:service", (c) => {
    const { name, service } = c.req.param();
    if (!options.plugins || !hasServices(name)) return c.notFound();
    const body = formData(c);
    try {
      const [text] = options.plugins.saveService(me(), name, service, {
        host: String(body.host ?? ""),
        key: String(body.key ?? ""),
      });
      if (text) return pluginSettingsPage(c, name, { service: { service, text } });
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(`/admin/plugins/${name}/settings?done=service`, 303);
  });

  app.post("/admin/plugins/:name/problems", (c) => {
    const again = formData(c).action === "again";
    try {
      broker.settlePluginProblems(me(), c.req.param("name"), again);
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(`/admin/plugins?done=${again ? "tryingAgain" : "dismissed"}`, 303);
  });

  app.post("/admin/plugins/:name", (c) => {
    const name = c.req.param("name");
    if (!options.plugins?.has(name)) return c.notFound();
    const status = options.plugins.status(name);
    const action = String(formData(c).action ?? "");
    try {
      if (action === "approve")
        broker.approvePlugin(me(), status.plugin.info.name, status.plugin.info.permissions);
      else if (action === "off") broker.disablePlugin(me(), status.plugin.info.name);
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/plugins");
  });

  // Clear a theme's saved settings, so it starts from its defaults next time. Publishes straight
  // away unless the design has unpublished changes, which keep waiting for the owner.
  app.post("/admin/theme/settings/:theme/erase", (c) => {
    const theme = c.req.param("theme");
    try {
      const doc = broker.query(me(), "design", { drafts: true, limit: 1 })[0];
      const all = doc?.data.themeSettings;
      if (doc && all && typeof all === "object" && Object.hasOwn(all, theme)) {
        const next = { ...(all as Data) };
        delete next[theme];
        const pending = Boolean(doc.draftVersionId);
        if (!pending)
          broker.confirmBefore(me(), ["content:publish:design"], "change the live design");
        broker.updateDraft(
          me(),
          doc.id,
          { themeSettings: next },
          { baseVersionId: doc.versionId, message: "Erased a theme's settings" },
        );
        if (!pending) broker.publish(me(), doc.id);
      }
      return c.redirect("/admin/theme?done=erased");
    } catch (err) {
      return fail(c, err);
    }
  });

  // What the live theme works best with, and whether the site has it. Nothing is added for the
  // owner: types come from the site's config, and plugins need their approval (D-054).
  const themeSuggestions = () => {
    const wants = options.site?.recommends?.() ?? { types: [], plugins: [] };
    if (!wants.types.length && !wants.plugins.length) return "";
    const plugins = options.plugins?.list() ?? [];
    const items = [
      ...wants.types.map((t) => {
        const has = Boolean(broker.types[t.id]);
        return {
          ...t,
          has,
          next: has
            ? "Set up"
            : html`Not set up yet. Ask Claude to add a “${t.label}” content type, or add <code>${t.id}</code> to your site's config.`,
        };
      }),
      ...wants.plugins.map((p) => {
        const found = plugins.find((s) => s.plugin.info.name === p.id);
        const has = found?.state.status === "active";
        return {
          ...p,
          has,
          next: has
            ? "Installed and running"
            : found
              ? html`Installed but not running. <a href="/admin/plugins">Review it in Plugins</a>`
              : options.pluginShelf?.entry(p.id)
                ? html`Comes with ContentFlurry. <a href="/admin/plugins/add/${p.id}">See what it does and add it</a>`
                : html`Not installed. Ask Claude to propose it; you approve what it may do in <a href="/admin/plugins">Plugins</a>.`,
        };
      }),
    ];
    return html`<section class="card suggestions">
      <h2>This theme works best with</h2>
      <ul class="list">${items.map(
        (i) => html`<li>
          <span class="badge ${i.has ? "published" : "draft"}">${i.has ? "Ready" : "Suggested"}</span>
          <div class="grow"><strong>${i.label}</strong>${i.why ? html` <span class="muted">· ${i.why}</span>` : ""}<br /><span class="muted">${i.next}</span></div>
        </li>`,
      )}</ul>
      <p class="muted">Your site works without these. The theme only suggests them; nothing is added unless you add it.</p>
    </section>`;
  };

  app.get("/admin/theme", (c) => {
    const versions = broker.themeVersions(me());
    const live = versions.find((v) => v.status === "active");
    const gallery = options.themes?.gallery?.(me()) ?? [];
    const current = gallery.find((t) => t.inUse);
    const custom = Boolean(live) && !current;
    const fromNpm = Boolean(broker.activeTheme()?.source);
    const newer = options.themes?.update?.(me()) ?? null;
    // Versions with nothing of Claude's in them are the theme as it comes, which is in the gallery.
    const asItComes = (v: (typeof versions)[number]) =>
      v.note.startsWith("Switched to ") ||
      (v.replaces &&
        !v.createdBy.startsWith("agent:") &&
        !v.note.endsWith(", with Claude's changes"));
    const edits = versions.filter((v) => !asItComes(v));
    const design = broker.query(me(), "design", { drafts: true, limit: 1 })[0];
    const saved = new Set(themesWithSettings(design?.data));
    const offersSettings = Object.keys(declaredOptions()).length > 0;
    const others = gallery.filter((t) => !t.inUse);
    const shot = (src: string, name: string, href: string) =>
      html`<a class="theme-shot" href="${href}" target="_blank" rel="noopener" aria-label="Preview ${name} on your site">
        <iframe src="${src}" title="${name} on your home page" loading="lazy" tabindex="-1" aria-hidden="true"></iframe>
      </a>`;
    return page(
      c,
      "Theme",
      html`<div class="page-head"><div><h1>Theme</h1>
          <p class="lede">How your whole site looks. Each theme keeps its own settings, and switching keeps all your content.</p></div></div>
        ${
          c.req.query("done") === "theme-updated" && live?.replaces
            ? html`<section class="card theme-updated" role="status"><h2>Your theme is updated</h2><p>${live.note}. Visitors see it now. If something looks wrong, choose <strong>Go back</strong> below.</p></section>`
            : ""
        }
        ${
          fromNpm && c.req.query("done") === "theme-checked" && !newer
            ? html`<section class="card theme-updated" role="status"><h2>${current?.name ?? "Your theme"} is up to date</h2><p>npm has no newer version.</p></section>`
            : c.req.query("done") === "theme-removed"
              ? html`<section class="card theme-updated" role="status"><h2>The theme is removed</h2><p>Your settings for it are kept. To use it again, look it up below.</p></section>`
              : ""
        }
        ${
          newer
            ? html`<section class="card theme-update">
                <div class="grow"><h2>${newer.name}${newer.to ? ` ${newer.to}` : ""} is ready</h2>
                <p>${newer.releases[0]?.changes[0] ?? "There's a newer version of the theme your site uses."}</p></div>
                <a class="button primary" href="/admin/theme/update">See the update</a>
              </section>`
            : ""
        }
        <section class="card current-theme">
          ${shot(options.site ? designPreviewSrc(design ?? null) : "/", current?.name ?? "Your theme", "/")}
          <div class="theme-info">
            <p class="eyebrow">Current theme</p>
            <h2>${current?.name ?? "Your theme, changed by Claude"}</h2>
            <p class="muted">${current?.blurb ?? live?.note ?? ""}</p>
            ${current?.npm ? html`<p class="muted">From npm: ${npmLink(current.npm.package)}, version ${current.npm.version}</p>` : ""}
            <div class="actions">
              ${offersSettings ? html`<a class="button primary" href="/admin/singleton/design">Customize</a>` : html`<span class="muted">This theme has no settings to change.</span>`}
              <a class="button" href="/" target="_blank" rel="noopener">View site</a>
              ${options.themes?.offersNpm && fromNpm && !newer ? html`<form method="post" action="/admin/theme/npm/check" class="inline" data-busy="Asking npm…">${hidden(c)}<button>Check for a new version</button></form>` : ""}
            </div>
            ${live?.replaces ? html`<div class="theme-undo muted"><span>Updated ${when(live.createdAt)}</span> ${button(c, `/admin/theme/${live.replaces}`, "Go back", "", "Go back to the theme as it was before the update? You can update again at any time.")}</div>` : ""}
          </div>
        </section>
        ${
          manages() && homeless().length
            ? html`<section class="card must-choose"><h2>${andList(homeless().map((x) => x.label))} ${homeless().length === 1 ? "isn't" : "aren't"} showing</h2><p>${missingPlaces(homeless())} Nothing is lost.</p><div class="actions"><a class="button primary" href="/admin/places">Choose a place</a></div></section>`
            : ""
        }
        ${themeSuggestions()}
        ${
          others.length
            ? html`<h2 class="section-head">Other themes</h2>
            <ul class="theme-gallery">
              ${others.map((t) => {
                const has = t.settingsId ? saved.has(t.settingsId) : false;
                return html`<li class="card theme-card">
                  ${shot(`/admin/theme/gallery/${t.id}/preview`, t.name, `/admin/theme/gallery/${t.id}/preview`)}
                  <div class="theme-info">
                    <h3>${t.name}</h3>
                    <p class="muted">${t.blurb}</p>
                    ${t.npm ? html`<p class="muted">From npm: ${npmLink(t.npm.package)}</p>` : ""}
                    ${has ? html`<p class="saved-note"><span class="badge draft">Your settings are saved</span> They come back if you switch to it.</p>` : ""}
                    <div class="actions">
                      <a class="button" href="/admin/theme/gallery/${t.id}/preview" target="_blank" rel="noopener">Preview</a>
                      <form method="post" action="/admin/theme/gallery/${t.id}" class="inline" data-confirm="Switch your site to ${t.name}? Your posts, pages and menus stay as they are${has ? ", and your saved settings for it come back" : ""}. You can switch back at any time." data-confirm-action="Use ${t.name}">${hidden(c)}<button class="primary">Use this theme</button></form>
                      ${has ? html`<form method="post" action="/admin/theme/settings/${t.settingsId}/erase" class="inline" data-confirm="Erase your settings for ${t.name}? It will use its defaults if you switch to it. You can still restore them from the design's history." data-confirm-action="Erase settings">${hidden(c)}<button class="quiet">Erase settings</button></form>` : ""}
                      ${t.npm ? html`<form method="post" action="/admin/theme/npm/remove" class="inline" data-confirm="Remove ${t.name} from your themes? Your settings for it are kept, and you can add it again by its name." data-confirm-action="Remove ${t.name}">${hidden(c)}<button class="quiet" name="package" value="${t.npm.package}" aria-label="Remove ${t.name}">Remove</button></form>` : ""}
                    </div>
                  </div>
                </li>`;
              })}
            </ul>`
            : ""
        }
        ${
          options.themes?.offersNpm
            ? html`<section class="card"><h2>Get a theme from npm</h2>
              <p>Anyone can publish a theme on npm, a public library of code. <a href="https://www.npmjs.com/search?q=keywords:contentflurry-theme" target="_blank" rel="noopener noreferrer">Browse ContentFlurry themes on npm</a>, then copy the name of the one you want.</p>
              ${npmThemeForm(c)}</section>`
            : ""
        }
        ${custom ? html`<p class="notice">Your site is using a version of its theme that Claude changed: ${live?.note}.</p>` : ""}
        <section class="card">
          <h2>Changes from Claude</h2>
          <p class="muted">When Claude changes your theme's code, each change is kept here as a version. Nothing changes on your site until you switch to it.</p>
          ${
            edits.length
              ? html`<ul class="list">${edits.map(
                  (v) => html`<li>
                    <div class="grow"><strong>${v.note}</strong> ${v.status === "active" ? html`<span class="badge published">In use</span>` : v.status === "proposed" ? html`<span class="badge scheduled">New</span>` : ""}
                    <br /><span class="muted">${who(v.createdBy)} · ${when(v.createdAt)}</span></div>
                    <a class="button" href="/admin/theme/${v.id}/preview" target="_blank" rel="noopener">Preview</a>
                    ${v.status === "active" ? "" : button(c, `/admin/theme/${v.id}`, "Use this version", "primary")}
                  </li>`,
                )}</ul>`
              : html`<p>None yet. Ask Claude to change something about how your site looks.</p>`
          }
        </section>`,
      200,
      true,
    );
  });

  const npmThemeForm = (c: Context, typed = "") =>
    html`<form method="post" action="/admin/theme/npm/look" data-busy="Asking npm…">${hidden(c)}
      <label for="npm-theme">Name on npm</label>
      <div class="copy-row"><input id="npm-theme" name="package" value="${typed}" required maxlength="300" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="contentflurry-theme-harbor" /><button class="primary">Look it up</button></div>
      <p class="muted">You see your own site in it before anything changes for visitors. npm sees your server's address, and nothing about you or your visitors.</p></form>`;

  // A theme from npm: look it up, see the site in it, then use exactly that version (D-121).
  app.post("/admin/theme/npm/look", async (c) => {
    const themes = options.themes;
    if (!themes?.offersNpm || !themes.look) return c.notFound();
    const typed = String(formData(c).package ?? "");
    try {
      const found = await themes.look(me(), typed);
      return c.redirect(`/admin/theme/npm/look?${new URLSearchParams({ ...found })}`, 303);
    } catch (err) {
      if (!isContentFlurryError(err) || !err.code.startsWith("CF-THM")) return fail(c, err);
      return page(
        c,
        "Get a theme from npm",
        html`<p><a href="/admin/theme">← Theme</a></p><h1>Get a theme from npm</h1>
          <section class="card error" role="alert"><h2>${err.message}</h2><p>${err.fix}</p><p class="muted">Code ${err.code}</p></section>
          <section class="card">${npmThemeForm(c, typed)}</section>`,
        400,
      );
    }
  });

  app.get("/admin/theme/npm/look", (c) => {
    let offer: NpmThemeOffer | null;
    try {
      offer =
        options.themes?.npmOffer?.(
          me(),
          c.req.query("package") ?? "",
          c.req.query("version") ?? "",
        ) ?? null;
    } catch (err) {
      return fail(c, err);
    }
    if (!offer) return c.redirect("/admin/theme");
    const { name, package: pkg, version } = offer;
    const preview = `/admin/theme/npm/preview?${new URLSearchParams({ package: pkg, version })}`;
    const usable = !offer.problem && !offer.inUse;
    return page(
      c,
      `Use ${name}`,
      html`<p><a href="/admin/theme">← Theme</a></p>
        <div class="page-head"><div><h1>${name}</h1><p class="lede">${offer.description}</p></div></div>
        ${offer.problem ? html`<section class="card error" role="alert"><h2>Your site can't use it</h2><p>It can't be used because ${offer.problem}. Nothing on your site changed.</p></section>` : ""}
        ${offer.inUse ? html`<section class="card"><h2>Your site uses this theme already</h2><p>When there's a newer version, the <a href="/admin/theme">Theme</a> page offers it as an update.</p></section>` : ""}
        <section class="card current-theme">
          <a class="theme-shot" href="${preview}" target="_blank" rel="noopener" aria-label="Preview ${name} on your site">
            <iframe src="${preview}" title="${name} on your home page" loading="lazy" tabindex="-1" aria-hidden="true"></iframe>
          </a>
          <div class="theme-info">
            <p class="eyebrow">Preview</p>
            <h2>Your site in ${name}</h2>
            ${offer.inUse ? "" : html`<p class="muted">Visitors still see your site as it is now.</p>`}
            <div class="actions"><a class="button" href="${preview}" target="_blank" rel="noopener">Open preview</a></div>
          </div>
        </section>
        ${whoMadeIt(offer, "theme")}
        <section class="card"><h2>What it can do</h2>
          <ul>
            <li>Decide everything visitors see on your pages, words and links included</li>
            <li>Read everything you publish, pages for members too</li>
            <li>Show pictures and players from other sites, which then see your visitors' addresses</li>
          </ul>
          <p class="muted">It can't see drafts, your files, passwords, or who your visitors and members are. It runs in a sandbox, and can't change your content.</p>
          ${
            usable
              ? html`<form method="post" action="/admin/theme/npm/use">${hidden(c)}<input type="hidden" name="package" value="${pkg}" /><input type="hidden" name="version" value="${version}" />
            <div class="actions"><button class="primary">Use this theme</button><a class="button" href="/admin/theme">Cancel</a></div></form>
            <p class="muted">Your posts, pages and menus stay as they are, and you can switch back at any time.</p>`
              : html`<div class="actions"><a class="button" href="/admin/theme">Back to Theme</a></div>`
          }
        </section>`,
      200,
      true,
    );
  });

  app.post("/admin/theme/npm/use", async (c) => {
    const themes = options.themes;
    if (!themes?.offersNpm || !themes.useFromNpm) return c.notFound();
    const body = formData(c);
    try {
      await themes.useFromNpm(me(), String(body.package ?? ""), String(body.version ?? ""));
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme", 303);
  });

  app.post("/admin/theme/npm/check", async (c) => {
    const themes = options.themes;
    if (!themes?.offersNpm || !themes.checkNpm) return c.notFound();
    try {
      await themes.checkNpm(me());
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme-checked", 303);
  });

  app.post("/admin/theme/npm/remove", (c) => {
    if (!options.themes?.removeNpm) return c.notFound();
    try {
      options.themes.removeNpm(me(), String(formData(c).package ?? ""));
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme-removed", 303);
  });

  app.get("/admin/theme/npm/preview", async (c) => {
    if (!options.themes?.previewNpm) return c.notFound();
    const at = { package: c.req.query("package") ?? "", version: c.req.query("version") ?? "" };
    const path = c.req.query("path") ?? "/";
    let result: { status: number; html?: string };
    try {
      result = await options.themes.previewNpm(
        me(),
        at.package,
        at.version,
        path.startsWith("/") ? path : "/",
      );
    } catch (err) {
      return fail(c, err);
    }
    const body = (result.html ?? "").replaceAll(
      'href="/_theme/styles.css"',
      `href="/admin/theme/npm/styles.css?${new URLSearchParams(at).toString().replaceAll("&", "&amp;")}"`,
    );
    return c.html(body, result.status as 200, {
      "Content-Security-Policy": previewCsp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });

  app.get("/admin/theme/npm/styles.css", (c) => {
    if (!options.themes?.npmCss) return c.notFound();
    try {
      const css = options.themes.npmCss(
        me(),
        c.req.query("package") ?? "",
        c.req.query("version") ?? "",
      );
      return c.body(css, 200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-store",
      });
    } catch {
      return c.notFound();
    }
  });

  app.get("/admin/theme/fonts/:from/:name", (c) => {
    let font: Buffer | undefined;
    try {
      font = options.themes?.previewFont?.(me(), c.req.param("from"), c.req.param("name"));
    } catch {
      return c.notFound();
    }
    if (!font) return c.notFound();
    return c.body(new Uint8Array(font), 200, {
      "Content-Type": "font/woff2",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    });
  });

  app.post("/admin/theme/gallery/:id", async (c) => {
    if (!options.themes?.switchTo) return c.notFound();
    try {
      await options.themes.switchTo(me(), c.req.param("id"));
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme");
  });

  app.get("/admin/theme/gallery/:id/preview", async (c) => {
    if (!options.themes?.previewEntry) return c.notFound();
    const id = c.req.param("id");
    const path = c.req.query("path") ?? "/";
    let result: { status: number; html?: string };
    try {
      result = await options.themes.previewEntry(me(), id, path.startsWith("/") ? path : "/");
    } catch (err) {
      return fail(c, err);
    }
    const body = (result.html ?? "").replaceAll(
      'href="/_theme/styles.css"',
      `href="/admin/theme/gallery/${encodeURIComponent(id)}/styles.css"`,
    );
    return c.html(body, result.status as 200, {
      "Content-Security-Policy": previewCsp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });

  app.get("/admin/theme/gallery/:id/styles.css", (c) => {
    if (!options.themes?.entryCss) return c.notFound();
    try {
      return c.body(options.themes.entryCss(me(), c.req.param("id")), 200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-store",
      });
    } catch {
      return c.notFound();
    }
  });

  // Updating the theme in use: what's new, how it looks on this site, and what happens to changes
  // Claude made. Nothing changes for visitors until the button is pressed.
  const askClaude =
    "My site's theme has a newer version. Please update it and keep the changes you made, then tell me how to look at it.";
  app.get("/admin/theme/update", (c) => {
    let u: ReturnType<NonNullable<ThemePreviews["update"]>>;
    try {
      u = options.themes?.update?.(me()) ?? null;
    } catch (err) {
      return fail(c, err);
    }
    if (!u) return c.redirect("/admin/theme");
    const { name, from, to, releases, changed, clashes } = u;
    const stuck = clashes.length > 0;
    const preview = `/admin/theme/update/preview${stuck ? "?plain=1" : ""}`;
    const form = (label: string, kind: string, plain: boolean, ask = "") =>
      html`<form method="post" action="/admin/theme/update" class="inline" data-busy="Updating your theme…" ${ask ? html`data-confirm="${ask}" data-confirm-action="${label}"` : ""}>${hidden(c)}<input type="hidden" name="version" value="${to ?? ""}" />${plain ? html`<input type="hidden" name="plain" value="1" />` : ""}<button class="${kind}">${label}</button></form>`;
    const without = form(
      "Update without Claude's changes",
      "",
      true,
      "Use the new version without Claude's changes? Your theme as it is now is kept, so you can go back.",
    );
    return page(
      c,
      `Update ${name}`,
      html`<p><a href="/admin/theme">← Theme</a></p>
        <div class="page-head"><div><h1>Update ${name}</h1>
          <p class="lede">${to ? `${from ? `From version ${from} to ${to}` : `The new version is ${to}`}. ` : ""}Your posts, pages, menus and theme settings stay as they are, and you can go back at any time.</p></div></div>
        <section class="card"><h2>What's new</h2>
          ${
            releases.length
              ? releases.map(
                  (r) =>
                    html`${releases.length > 1 ? html`<h3>${r.version}</h3>` : ""}<ul>${r.changes.map((x) => html`<li>${x}</li>`)}</ul>`,
                )
              : html`<p>The theme doesn't say what changed. Look at the preview to compare it with your site.</p>`
          }
        </section>
        ${
          changed && !stuck
            ? html`<section class="card"><h2>Claude's changes come along</h2><p>Claude changed this theme for you. Those changes and what's new are in different places, so you keep both. The preview shows them together.</p><div class="actions"><span class="muted">Something not right in the preview?</span> ${without}</div></section>`
            : ""
        }
        ${
          stuck
            ? html`<section class="card must-choose"><h2>Claude's changes need a hand</h2>
              <p>Claude changed this theme for you, and those changes can't be combined with the new version automatically. This is about ${clashes.length === 1 ? "one file" : `${clashes.length} files`}: ${clashes.map((f, i) => html`${i ? ", " : ""}<code>${f}</code>`)}.</p>
              <h3>To keep Claude's changes</h3>
              <p>Ask Claude to combine them. Copy this into Claude:</p>
              <p class="copy-row"><input readonly value="${askClaude}" aria-label="What to ask Claude" /><button type="button" class="primary" data-copy hidden>Copy</button></p>
              <p class="muted">The result shows up on the <a href="/admin/theme">Theme</a> page under “Changes from Claude”, where you can preview it and choose <strong>Use this version</strong>.</p>
              <h3>To go on without them</h3>
              <p>Use the new version as it comes, shown below. Your theme with Claude's changes is kept, so you can go back to it.</p>
            </section>`
            : ""
        }
        <section class="card current-theme">
          <a class="theme-shot" href="${preview}" target="_blank" rel="noopener" aria-label="Preview the new version on your site">
            <iframe src="${preview}" title="The new version on your home page" loading="lazy" tabindex="-1" aria-hidden="true"></iframe>
          </a>
          <div class="theme-info">
            <p class="eyebrow">Preview</p>
            <h2>Your site with ${name}${to ? ` ${to}` : ""}</h2>
            <p class="muted">${stuck ? "Without Claude's changes. " : ""}Visitors still see your site as it is now.</p>
            <div class="actions">
              ${stuck ? without : form("Update theme", "primary", false)}
              <a class="button" href="${preview}" target="_blank" rel="noopener">Open preview</a>
            </div>
          </div>
        </section>`,
      200,
      true,
    );
  });

  app.post("/admin/theme/update", async (c) => {
    if (!options.themes?.applyUpdate) return c.notFound();
    const body = await c.req.parseBody();
    try {
      await options.themes.applyUpdate(
        me(),
        body.plain === "1",
        typeof body.version === "string" ? body.version : undefined,
      );
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme-updated");
  });

  app.get("/admin/theme/update/preview", async (c) => {
    if (!options.themes?.previewUpdate) return c.notFound();
    const plain = c.req.query("plain") === "1";
    const path = c.req.query("path") ?? "/";
    let result: { status: number; html?: string };
    try {
      result = await options.themes.previewUpdate(me(), plain, path.startsWith("/") ? path : "/");
    } catch (err) {
      return fail(c, err);
    }
    const body = (result.html ?? "").replaceAll(
      'href="/_theme/styles.css"',
      `href="/admin/theme/update/styles.css${plain ? "?plain=1" : ""}"`,
    );
    return c.html(body, result.status as 200, {
      "Content-Security-Policy": previewCsp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });

  app.get("/admin/theme/update/styles.css", (c) => {
    if (!options.themes?.updateCss) return c.notFound();
    try {
      return c.body(options.themes.updateCss(me(), c.req.query("plain") === "1"), 200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-store",
      });
    } catch {
      return c.notFound();
    }
  });

  app.post("/admin/theme/original", (c) => {
    try {
      broker.useTheme(me(), null);
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme");
  });

  app.post("/admin/theme/:id", (c) => {
    try {
      broker.useTheme(me(), c.req.param("id"));
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme");
  });

  app.get("/admin/theme/:id/preview", async (c) => {
    if (!options.themes) return c.notFound();
    const id = c.req.param("id");
    const path = c.req.query("path") ?? "/";
    let result: { status: number; html?: string };
    try {
      result = await options.themes.preview(me(), id, path.startsWith("/") ? path : "/");
    } catch (err) {
      return fail(c, err);
    }
    // Point the page at this version's styles instead of the live theme's.
    const body = (result.html ?? "").replaceAll(
      'href="/_theme/styles.css"',
      `href="/admin/theme/${encodeURIComponent(id)}/styles.css"`,
    );
    return c.html(body, result.status as 200, {
      "Content-Security-Policy": previewCsp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });

  // The home page (or another path) with design settings that aren't saved yet. The settings come
  // in the address and only reach the page through designCss, which keeps known colors and fonts.
  const declaredOptions = () => options.site?.options?.() ?? {};
  const currentThemeId = () => options.site?.themeId?.() ?? "site";
  const currentThemeName = () =>
    options.themes?.gallery?.(me()).find((t) => t.inUse)?.name ?? "your theme";
  // Only the theme's own settings (`opt_<name>`) travel in the preview's address.
  const optionQuery = (q: Record<string, string[] | undefined>) =>
    new URLSearchParams(
      Object.entries(q)
        .filter(([k]) => k.startsWith("opt_"))
        .flatMap(([k, vs]) => (vs ?? []).map((v) => [k, v] as [string, string])),
    );
  app.get("/admin/design/preview", async (c) => {
    if (!options.site) return c.notFound();
    const q = c.req.queries();
    const path = q._path?.[0]?.startsWith("/") ? q._path[0] : "/";
    const result = options.site.renderWithDesign
      ? await options.site.renderWithDesign(path, { options: themeOptionsFrom(q) })
      : await options.site.render(path);
    const body = (result.html ?? "").replaceAll(
      'href="/_theme/tokens.css"',
      `href="/admin/design/tokens.css?${optionQuery(q).toString().replaceAll("&", "&amp;")}"`,
    );
    return c.html(body, result.status as 200, {
      "Content-Security-Policy": previewCsp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      // The address carries the form, so it must not be passed on to images the page loads.
      "Referrer-Policy": "no-referrer",
    });
  });
  app.get("/admin/design/tokens.css", (c) =>
    c.body(designCss({ options: themeOptionsFrom(c.req.queries()) }, declaredOptions()), 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-store",
    }),
  );

  app.get("/admin/theme/:id/styles.css", (c) => {
    if (!options.themes) return c.notFound();
    try {
      return c.body(options.themes.css(me(), c.req.param("id")), 200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-store",
      });
    } catch {
      return c.notFound();
    }
  });

  // Where each kind of page lives. One box per kind, with a real address under it.
  const addressesPage = (c: Context, sent: Record<string, unknown> = {}, problem?: unknown) => {
    const moved = c.req.query("moved");
    const rows = broker.addresses(me()).map(({ type, prefix }) => {
      const value = typeof sent[type] === "string" ? String(sent[type]) : prefix;
      const example =
        broker.query(me(), type, { limit: 1 })[0]?.slug ??
        `my-${singular(type).replace(/ /g, "-")}`;
      return html`<div class="field">
        <label for="at-${type}">${plural(type)}</label>
        <input id="at-${type}" name="${type}" value="${value}" maxlength="60" autocapitalize="none" autocomplete="off" spellcheck="false" aria-describedby="now-${type}" />
        <small id="now-${type}" class="muted">Now: <code>/${prefix ? `${prefix}/` : ""}${example}</code></small>
      </div>`;
    });
    return page(
      c,
      "Addresses",
      html`<div class="page-head"><div><h1>Addresses</h1>
        <p class="lede">Choose the word that comes first in each kind of address. Pages are always at the top, like <code>/about</code>.</p></div></div>
        ${moved !== undefined ? html`<p class="notice" role="status">Saved. ${Number(moved) ? `${countOf(Number(moved), "page")} moved, and the old addresses redirect.` : ""}</p>` : ""}
        ${problem ? html`<section class="card error" role="alert">${isContentFlurryError(problem) ? html`<h2>${problem.message}</h2><p>${problem.fix}</p>` : "That didn't work. Try again."}</section>` : ""}
        <section class="card"><form method="post" action="/admin/addresses">
          ${hidden(c)}
          ${rows}
          <p class="muted">Leave one empty to put it at the top too. Everything moves as soon as you save, and old addresses redirect, so links and search results keep working.</p>
          <button class="primary">Save addresses</button>
        </form></section>`,
      problem ? 400 : 200,
    );
  };
  app.get("/admin/addresses", (c) => {
    try {
      return addressesPage(c);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/addresses", (c) => {
    const body = formData(c);
    const wanted = Object.fromEntries(
      broker
        .addresses(me())
        .flatMap(({ type }) =>
          typeof body[type] === "string" ? [[type, String(body[type])]] : [],
        ),
    );
    try {
      const { moved } = broker.setAddresses(me(), wanted);
      return c.redirect(`/admin/addresses?moved=${moved}`, 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code.startsWith("CF-RED"))
        return addressesPage(c, body, err);
      return fail(c, err);
    }
  });

  // What has to be right before something goes live. One card per kind of page, one box per rule.
  const ruleWords: Partial<Record<PublishRule, readonly [title: string, hint: string]>> = {
    pictures: [
      "Every picture has a description",
      "For people who can't see it, and for search engines.",
    ],
    links: [
      "Links to your own site work",
      "Two new pages that link to each other can't both go first, so add one of those links later.",
    ],
    headings: [
      "Headings don't skip a level",
      "People who use screen readers find their way by them.",
    ],
    title: [
      "The title isn't too long",
      "Search engines show about 60 letters. A shorter title for search results is fine too.",
    ],
    summary: ["There's a summary", "Lists and search results show it."],
  };
  app.get("/admin/rules", (c) => {
    if (!broker.maySetPublishRules(me()))
      return fail(
        c,
        new ContentFlurryError("CF-AUTH007", {
          principal: me().name,
          action: "choose what has to be right before publishing",
          reason: "only people who manage the site can",
        }),
      );
    const on = broker.publishRules();
    const box = (type: string, rule: PublishRule, title: string, hint = "") =>
      html`<label class="check"><input type="checkbox" name="${type}" value="${rule}" ${on[type]?.includes(rule) ? "checked" : ""} /><span>${title}${hint ? html` <small class="muted">${hint}</small>` : ""}</span></label>`;
    const cards = Object.entries(broker.types).flatMap(([type, def]) => {
      const rules = rulesFor(def);
      if (!rules.length) return [];
      const fields = rules.filter((r) => r.startsWith("filled:"));
      return [
        html`<section class="card"><h2>${plural(type)}</h2>
          <input type="hidden" name="_types" value="${type}" />
          ${rules.filter((r) => !r.startsWith("filled:")).map((r) => box(type, r, ruleWords[r]?.[0] ?? r, ruleWords[r]?.[1]))}
          ${fields.length ? html`<fieldset><legend>Always filled in</legend>${fields.map((r) => box(type, r, fieldLabel(def, r.slice(7))))}</fieldset>` : ""}
        </section>`,
      ];
    });
    return page(
      c,
      "Before publishing",
      html`<div class="page-head"><div><h1>Before publishing</h1>
        <p class="lede">Choose what has to be right before something goes live. Until it is, nobody can publish it: not you, not Claude, and not on a schedule.</p></div></div>
        ${c.req.query("done") ? html`<p class="notice" role="status">Saved. These count from the next time something is published.</p>` : ""}
        ${ownRulesCard(c)}
        <h2>Ready-made</h2>
        <form method="post" action="/admin/rules">${hidden(c)}
          ${cards}
          <p class="muted">What's on your site now stays as it is. What you don't tick is still suggested while someone writes.</p>
          <button class="primary">Save rules</button>
        </form>`,
    );
  });
  // Rules put together by hand: "when this, that must be so".
  const ruleTypes = () =>
    roleTypes().filter(([t]) =>
      Object.values(broker.types[t]?.fields ?? {}).some((f) => ruleOps(f).length),
    );
  const sayOwnRule = (r: OwnRule): string => {
    const def = broker.types[r.type];
    if (!def)
      return `A rule about ${label(r.type).toLowerCase()}, which your site doesn't have any more.`;
    const said = ruleSentence(r, {
      types: broker.types,
      nameOf: (type, id) =>
        broker.types[type] ? broker.choices(me(), type, [id])[0]?.name : undefined,
    });
    return `${typeName(r.type)}: ${said.startsWith("When") ? `w${said.slice(1)}` : said}`;
  };
  const ownRulesCard = (c: Context) => {
    const all = broker.ownRules(me());
    const ideas = all.filter((r) => r.waiting);
    const rules = all.filter((r) => !r.waiting);
    const whose = (from: string) => (from === "agent" ? "Claude" : `The ${from} plugin`);
    const act = (
      r: { id: string },
      said: string,
      to: string,
      text: string,
      kind = "",
      confirm = "",
    ) =>
      html`<form method="post" action="/admin/rules/own/${encodeURIComponent(r.id)}/${to}" class="inline">${hidden(c)}<button class="small ${kind}" aria-label="${text}: ${said}" ${confirm ? html`data-confirm="${confirm}"` : ""}>${text}</button></form>`;
    return html`<section class="card"><h2>Your own rules</h2>
      <p class="muted">Such as “when a post is in Reviews, the cover must be filled in”.</p>
      ${
        ideas.length
          ? html`<h3 class="rule-ideas">Suggested</h3><ul class="checks own-rules">${ideas.map(
              (r) => {
                const said = sayOwnRule(r);
                const edit = `/admin/rules/own?id=${encodeURIComponent(r.id)}`;
                return html`<li><div class="grow"><strong>${said}</strong><span class="muted">${whose(r.from ?? "agent")} suggests this. It doesn't count yet.</span></div>
                <div class="actions">${r.broken ? html`<a class="button small primary" href="${edit}" aria-label="Fill in: ${said}">Fill in</a>` : html`${act(r, said, "on", "Turn on", "primary")}<a class="button small" href="${edit}" aria-label="Change: ${said}">Change</a>`}
                ${act(r, said, "off", "No thanks")}</div></li>`;
              },
            )}</ul>`
          : ""
      }
      ${
        rules.length
          ? html`<ul class="checks own-rules">${rules.map((r) => {
              const said = sayOwnRule(r);
              return html`<li><div class="grow"><strong>${said}</strong>
                ${r.broken ? html`<span class="warning">It doesn't count any more: ${r.broken}.</span>` : r.on ? "" : html`<span class="muted">Off</span>`}${r.from ? html`<span class="muted">${whose(r.from)} suggested it.</span>` : ""}</div>
                <div class="actions">${broker.types[r.type] ? html`<a class="button small" href="/admin/rules/own?id=${r.id}" aria-label="Change: ${said}">Change</a>` : ""}
                ${r.on ? act(r, said, "off", "Turn off") : r.broken ? "" : act(r, said, "on", "Turn on")}
                ${r.on ? "" : act(r, said, "deleted", "Delete", "danger", "Delete this rule?")}</div></li>`;
            })}</ul>`
          : ""
      }
      <form method="get" action="/admin/rules/own" class="filters"><label>Make a rule for
        <select name="type">${ruleTypes().map(([t, name]) => html`<option value="${t}" ${t === "post" ? "selected" : ""}>${name}</option>`)}</select></label>
        <button>Choose what it asks for</button></form>
    </section>`;
  };
  const ownRuleFrom = (body: ReturnType<typeof formData>): OwnRule => {
    const type = String(body.type ?? "");
    const fields = ruleFields(broker.types, type, broker.roleTypes());
    const read = (pre: string) => [
      ...fields.flatMap(({ path, field }) => readCondition(path, field, body, pre)),
      ...[body[`${pre}more`] ?? []].flat().map((w) => JSON.parse(String(w)) as RuleCondition),
    ];
    return { type, when: read("when_"), must: read("must_"), any: body.any === "1" };
  };
  const ownRulePage = (c: Context, rule: OwnRule, id = "", problem = "") => {
    const name = typeName(rule.type);
    const lower = name.toLowerCase();
    const def = broker.types[rule.type];
    const fields = ruleFields(broker.types, rule.type, broker.roleTypes());
    // "Author: Bio" is the bio of the post's author.
    const titleOf = (path: string, to?: string) => {
      const [via = "", name = ""] = path.split(".");
      return to
        ? `${fieldName(rule.type, via)}: ${fieldName(to, name)}`
        : fieldName(rule.type, path);
    };
    const part = (pre: "when_" | "must_", list: RuleCondition[], none: string) => {
      const first = new Map<string, RuleCondition>();
      const more = list.filter((w) => first.has(w.field) || !first.set(w.field, w));
      return html`${fields.map(({ path, field, to }) =>
        conditionInput(rule.type, path, field, first.get(path), {
          pre,
          none,
          ops: ruleOps(field),
          title: titleOf(path, to),
          than: def && !to ? ruleThan(def, path) : [],
        }),
      )}
        ${more.map((w) => html`<label class="inline"><input type="checkbox" name="${pre}more" value="${JSON.stringify(w)}" checked /> ${sayOwnRule({ type: rule.type, when: [], must: [w] })}</label>`)}`;
    };
    return page(
      c,
      `A rule for ${lower}`,
      html`<p class="crumb"><a href="/admin/rules">← Before publishing</a></p>
        <div class="page-head"><div><h1>A rule for ${lower}</h1>
          <p class="lede">Choose what has to be right, and when it counts.</p></div></div>
        ${problem ? html`<section class="card error" role="alert"><h2>This rule isn't saved yet</h2><p>${problem}</p></section>` : ""}
        <form method="post" action="/admin/rules/own" class="some-form with-preview" data-rule-form="/admin/rules/own/preview">
          ${hidden(c)}<input type="hidden" name="type" value="${rule.type}" />${id ? html`<input type="hidden" name="id" value="${id}" />` : ""}
          <div class="some-parts">
            <section class="card"><h2>What must be right</h2>
              <div class="conditions" data-conditions="Add something it must have ">${part("must_", rule.must, "Not asked for")}</div>
              <label class="check"><input type="checkbox" name="any" value="1" ${rule.any ? "checked" : ""} /> One of these is enough</label></section>
            <section class="card"><h2>When it counts</h2>
              <p class="muted">Leave this empty to ask it of all ${lower}. With more than one, all must be true.</p>
              <div class="conditions" data-conditions>${part("when_", rule.when, "Anything")}</div></section>
          </div>
          <aside class="card can-preview"><h2>In plain words</h2><div data-access-preview aria-live="polite"><p>${sayOwnRule(rule)}</p></div>
            <p class="muted">Nobody can publish past it, you included. You can turn it off at any time.</p></aside>
          <div class="actions"><button class="primary">Save and turn on</button><a class="button quiet" href="/admin/rules">Cancel</a></div>
        </form>`,
      problem ? 422 : 200,
    );
  };
  app.get("/admin/rules/own", (c) => {
    try {
      const id = c.req.query("id");
      const saved = broker.ownRules(me()).find((r) => r.id === id);
      const type = saved?.type ?? c.req.query("type") ?? "";
      if ((id && !saved) || !ruleTypes().some(([t]) => t === type)) return c.notFound();
      return ownRulePage(c, saved ?? { type, when: [], must: [] }, saved?.id);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/rules/own/preview", (c) => {
    try {
      broker.ownRules(me());
      const rule = ownRuleFrom(formData(c));
      return c.html(html`<div data-access-preview><p>${sayOwnRule(rule)}</p></div>`, 200, {
        "Cache-Control": "no-store",
      });
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/rules/own", (c) => {
    const body = formData(c);
    const id = typeof body.id === "string" ? body.id : undefined;
    try {
      const rule = ownRuleFrom(body);
      try {
        broker.saveOwnRule(me(), rule, id);
      } catch (err) {
        // Stay on the page, with everything as it was chosen.
        if (isContentFlurryError(err) && err.code === "CF-DOC013" && broker.types[rule.type])
          return ownRulePage(c, rule, id, `${err.message} ${err.fix}`);
        throw err;
      }
      return c.redirect("/admin/rules?done=1", 303);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/rules/own/:id/:to{on|off|deleted}", (c) => {
    try {
      broker.setOwnRule(me(), c.req.param("id"), c.req.param("to") as "on" | "off" | "deleted");
      return c.redirect("/admin/rules?done=1", 303);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/rules", (c) => {
    const body = formData(c);
    const list = (v: unknown) => [v ?? []].flat().map(String);
    try {
      broker.setPublishRules(
        me(),
        Object.fromEntries(list(body._types).map((type) => [type, list(body[type])])),
      );
      return c.redirect("/admin/rules?done=1", 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  const importForm = (c: Context, url = "") => html`<section class="card">
      <form method="post" action="/admin/import" data-busy="Copying the site. This can take a minute or two…">
        ${hidden(c)}
        <label for="url">Address of your WordPress site</label>
        <input id="url" name="url" type="url" required placeholder="https://example.com" value="${url}" />
        <label class="check"><input type="checkbox" name="publish" value="1" checked /> Publish what's published on the old site</label>
        <label class="check"><input type="checkbox" name="comments" value="1" checked /> Bring its comments: the name each person gave, what they wrote and when. No email addresses or profile pictures</label>
        <p class="muted">Copies posts, pages, categories, tags, authors, images and the site title through WordPress's public API.
          A new site keeps your old addresses, like /articles/my-post. Any that change redirect to the new ones.
          Running it again only adds what's new.
          It can take a minute for a large site.</p>
        <button class="primary">Import</button>
      </form>
    </section>`;

  app.get("/admin/import", (c) =>
    can(me(), "content:write:*") && can(me(), "media:write") && can(me(), "redirects:write")
      ? page(c, "Import", html`<h1>Import from WordPress</h1>${importForm(c)}`)
      : notFor(c, "import a site", "content:write:*"),
  );

  // The owner's first visit: a passkey, then moving in, then the site's name. Each step can be skipped,
  // and nothing is kept about which were: Home offers whatever is still missing.
  const welcomeSteps = ["Your passkey", "Your content", "Your site"];
  const welcomePage = (c: Context, step: number, body: Html, status = 200) =>
    page(
      c,
      welcomeSteps[step - 1] ?? "Welcome",
      html`<div class="welcome">
        <p class="welcome-mark"><span class="mark" aria-hidden="true"></span>ContentFlurry</p>
        <ol class="welcome-steps" aria-label="Setting up">${welcomeSteps.map((s, i) => html`<li ${i + 1 === step ? html`aria-current="step"` : ""} class="${i + 1 < step ? "done" : ""}">${s}</li>`)}</ol>
        ${body}
      </div>`,
      status,
      false,
      step === 1 ? "passkey" : false,
      false,
    );
  const moveIn = (c: Context, url = "", problem?: unknown) =>
    welcomePage(
      c,
      2,
      html`<section class="card">
        <h1>Are you moving from WordPress?</h1>
        <p>ContentFlurry can copy your posts, pages, images and menu. It only reads your old site, so nothing there changes, and your pages keep their addresses.</p>
        ${problem ? html`<p class="warning" role="alert">${isContentFlurryError(problem) ? `${problem.message} ${problem.fix}` : "That didn't work. Try again."}</p>` : ""}
        <form method="post" action="/admin/import" data-busy="Copying your site. This can take a minute or two…">
          ${hidden(c)}
          <input type="hidden" name="welcome" value="1" />
          <label for="url">Address of your WordPress site</label>
          <input id="url" name="url" type="url" required placeholder="https://example.com" value="${url}" />
          <label class="check"><input type="checkbox" name="publish" value="1" checked /> Publish what's published there. Leave it out to check everything as drafts first.</label>
          <label class="check"><input type="checkbox" name="comments" value="1" checked /> Bring its comments, with the names people gave. No email addresses.</label>
          <button class="primary">Copy my site</button>
        </form>
      </section>
      <p class="welcome-skip"><a class="button" href="/admin/welcome?step=3">No, start with an empty site</a></p>`,
      problem ? 400 : 200,
    );

  app.get("/admin/welcome", (c) => {
    const p = me();
    if (p.role !== "owner") return c.redirect("/admin");
    const site = broker.query(p, "site", { drafts: true, limit: 1 })[0];
    const hasKey = broker.passkeys(p).length > 0;
    // Someone coming back to a site that's set up, such as after losing a passkey, goes straight there.
    if (!c.req.query("step") && site)
      return c.redirect(hasKey ? "/admin" : "/admin/account?welcome=1");
    const step = Number(c.req.query("step")) || (hasKey ? 2 : 1);
    if (step === 1)
      return welcomePage(
        c,
        1,
        html`<section class="card" data-passkey-area>
          <h1>Welcome. First, let's make sure you can get back in.</h1>
          <p>A passkey signs you in with your fingerprint, your face or this device's PIN. There's no password to remember, and nothing that can be stolen from your site.</p>
          ${
            hasKey
              ? html`<p class="notice">You have a passkey. You can go on.</p>`
              : html`<form data-passkey-register hidden>
                ${hidden(c)}
                <input type="hidden" name="next" value="/admin/welcome" />
                <input type="hidden" name="name" value="${device(c) || "This device"}" />
                <button class="primary">Add a passkey</button>
              </form>
              <p class="muted" data-passkey-status role="status"></p>`
          }
        </section>
        <p class="welcome-skip"><a class="button" href="/admin/welcome?step=2">${hasKey ? "Next" : "Do this later"}</a></p>`,
      );
    if (step === 2) return moveIn(c);
    if (step === 3) {
      const field = (name: string) => broker.types.site?.fields[name] as FieldDef;
      return welcomePage(
        c,
        3,
        html`<section class="card">
          <h1>${site ? "Check your site's details" : "What's your site called?"}</h1>
          <form method="post" action="/admin/welcome">
            ${hidden(c)}
            ${fieldInput("title", field("title"), site?.data.title)}
            ${fieldInput("tagline", field("tagline"), site?.data.tagline)}
            <div class="field"><label for="f-timezone">Time zone</label>${zonePicker("f-timezone", "timezone", site?.data.timezone, true)}
              <p class="muted">${String(site?.data.timezone ?? "").startsWith("Etc/") ? "From your old site. Search for your city instead, so daylight saving is right." : "Decides the day shown on a post, and the times you see here."}</p></div>
            ${fieldInput("hideFromSearch", field("hideFromSearch"), site?.data.hideFromSearch)}
            ${
              options.updates
                ? html`<input type="hidden" name="updatesAsked" value="1" /><label class="check"><input type="checkbox" name="updates" value="1" ${broker.updateCheck(p).wanted ? "checked" : ""} /> Tell me when there's a new version of ContentFlurry</label>
                  <p class="muted">We recommend it, because security fixes arrive this way. Once a day your site asks npm, where ContentFlurry is published, for the newest version number. Nothing about you or your visitors is sent, but npm sees your server's address.</p>`
                : ""
            }
            <button class="primary">Finish</button>
          </form>
        </section>
        <p class="welcome-skip"><a class="button" href="/admin/welcome?step=4">Do this later</a></p>`,
      );
    }
    const posts = broker.browse(p, "post", { pageSize: 1 }).total;
    const next = (href: string, name: string, text: string) =>
      html`<li><div><strong>${name}</strong> <span class="muted">${text}</span></div><a class="button" href="${href}">Open</a></li>`;
    return page(
      c,
      site ? "You're set up" : "Finding your way around",
      html`<div class="page-head"><div><h1>${site ? "You're set up" : "Finding your way around"}</h1><p class="lede">Here's where things are. Everything stays a draft until you publish it, and you can undo any change from its history.</p></div></div>
        <section class="card"><h2>Good places to start</h2><ul class="list attention">
          ${posts ? next("/admin/compare", "Compare with your old site", "See each old page beside its new one.") : next("/admin/new/post", "Write your first post", "Under Content, with your pages, images and menus.")}
          ${next("/admin/theme", "Choose how it looks", "Under Design: themes, colors and fonts, with a live preview.")}
          ${next("/admin/singleton/navigation", posts ? "Check your menu" : "Make a menu", "The links at the top of your site.")}
          ${next("/admin/claude", "Decide what Claude can do", "It can only make drafts until you say otherwise.")}
          ${next("/admin/area/settings", "Look through the settings", "Addresses, search engines, email and more.")}
        </ul></section>
        <p><a class="button primary" href="/admin">Go to your site's Home</a> <a class="button" href="/" target="_blank" rel="noopener">View your site</a></p>`,
    );
  });
  app.post("/admin/welcome", (c) => {
    const p = me();
    const def = broker.types.site;
    if (!def) return c.notFound();
    try {
      const body = formData(c);
      const all = readFields(def, body);
      const data = Object.fromEntries(
        ["title", "tagline", "timezone", "hideFromSearch"].map((n) => [n, all[n]]),
      );
      const now = broker.query(p, "site", { drafts: true, limit: 1 })[0];
      const saved = now
        ? broker.updateDraft(p, now.id, data, { baseVersionId: now.versionId })
        : broker.createDraft(p, "site", data);
      if (saved.draftVersionId) broker.publish(p, saved.id);
      if (options.updates && body.updatesAsked === "1") {
        broker.setUpdateCheck(p, body.updates === "1");
        if (body.updates === "1") void options.updates.check();
      }
      return c.redirect("/admin/welcome?step=4", 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/import", async (c) => {
    const body = formData(c);
    const welcome = body.welcome === "1";
    const url = String(body.url ?? "");
    let report: ImportReport;
    try {
      if (body.publish === "1")
        broker.confirmBefore(
          me(),
          Object.keys(broker.types).map((t) => `content:publish:${t}`),
          "publish what's imported",
        );
      report = await importWordPress(broker, me(), url, {
        publish: body.publish === "1",
        comments: body.comments === "1",
      });
    } catch (err) {
      if (welcome && isContentFlurryError(err) && err.code.startsWith("CF-IMP"))
        return moveIn(c, url, err);
      return fail(c, err);
    }
    const rows = (
      ["posts", "pages", "comments", "authors", "categories", "tags", "images"] as const
    ).map((k) => {
      const n = report.counts[k];
      return html`<li><span>${label(k)}</span><span class="muted">${n.created} added${n.alreadyImported ? `, ${n.alreadyImported} already here` : ""}${n.failed ? `, ${n.failed} failed` : ""}</span></li>`;
    });
    return page(
      c,
      "Import finished",
      html`<h1>Imported ${report.site.title || report.site.url}</h1>
        <section class="card">
          <ul class="list">${rows}</ul>
          <p>${report.published} items published. ${report.redirects} old addresses now redirect to the new ones.</p>
          ${welcome ? html`<p><a class="button primary" href="/admin/welcome?step=3">Next: check your site's details</a></p>` : ""}
          <p><a href="/" target="_blank" rel="noopener">View your site</a> · <a href="/admin/compare">Compare it with the old site</a> · <a href="/admin">Review drafts</a></p>
        </section>
        ${
          report.notes.length
            ? html`<section class="card"><h2>Worth knowing</h2><ul>${report.notes.map((n) => html`<li>${n}</li>`)}</ul></section>`
            : ""
        }`,
    );
  });

  // Side by side: the old site on the left, this site on the right. Old addresses redirect here,
  // so both frames load the same old path.
  app.get("/admin/compare", (c) => {
    const p = me();
    const source = broker.importSources(p).find((s) => s.startsWith("wordpress:"));
    if (!source) {
      return page(
        c,
        "Compare",
        html`<h1>Compare with your old site</h1>
          <section class="card"><p>Import a site first, then compare its pages with this one here.</p>
          <p><a class="button" href="/admin/import">Import from WordPress</a></p></section>`,
      );
    }
    const oldBase = `https://${source.slice("wordpress:".length)}`;
    const oldPathOf = new Map<string, string>();
    for (const r of broker.redirects(p)) if (!oldPathOf.has(r.to)) oldPathOf.set(r.to, r.from);
    const latest = broker.query(p, "post", { orderBy: ["publishedAt", "desc"], limit: 1 })[0];
    const category = broker.query(p, "category", { limit: 1 })[0];
    const about =
      broker.query(p, "page", { limit: 20 }).find((d) => d.slug === "about") ??
      broker.query(p, "page", { limit: 1 })[0];
    const urlOf = (type: string, slug: string | null) =>
      (broker.types[type]?.route ?? "").replace(":slug", slug ?? "");
    const choices = [
      { label: "Home", path: "/" },
      ...(latest ? [{ label: "Newest post", path: urlOf("post", latest.slug) }] : []),
      ...(category ? [{ label: "A category", path: urlOf("category", category.slug) }] : []),
      ...(about
        ? [{ label: String(about.data.title ?? "A page"), path: urlOf("page", about.slug) }]
        : []),
    ];
    const asked = c.req.query("path");
    const path = asked && /^\/(?!\/)[^\s]*$/.test(asked) ? asked : "/";
    const oldPath = oldPathOf.get(path) ?? path;
    return page(
      c,
      "Compare",
      html`<h1>Compare with your old site</h1>
        <nav class="tabs" aria-label="Pages to compare">
          ${choices.map((ch) => html`<a href="/admin/compare?path=${encodeURIComponent(ch.path)}" ${ch.path === path ? html`aria-current="page"` : ""}>${ch.label}</a>`)}
          <form method="get" action="/admin/compare" class="inline"><input name="path" value="${path}" aria-label="Address on this site" /><button>Compare</button></form>
        </nav>
        <div class="compare">
          <figure><figcaption>Old site · <a href="${oldBase}${oldPath}" target="_blank" rel="noopener noreferrer">${oldBase}${oldPath}</a></figcaption>
            <iframe src="${oldBase}${oldPath}" title="Old site" referrerpolicy="no-referrer" sandbox="allow-same-origin allow-scripts"></iframe></figure>
          <figure><figcaption>New site · <a href="${path}" target="_blank" rel="noopener">${path}</a></figcaption>
            <iframe src="${path}" title="New site"></iframe></figure>
        </div>`,
      200,
      true,
    );
  });

  // Who did what, and every sign-in and refused request, filtered by person, kind and date.
  const activityFilter = (c: Context) => {
    const person = c.req.query("person") ?? "";
    const kind = (["security", "changes"] as const).find((k) => k === c.req.query("kind"));
    const day = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
    const from = day(c.req.query("from"));
    const to = day(c.req.query("to"));
    const until = to ? new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString() : "";
    return {
      query: { person, kind: kind ?? "", from, to },
      filter: {
        ...(person ? { principalId: person } : {}),
        ...(kind ? { kind } : {}),
        ...(from ? { since: `${from}T00:00:00.000Z` } : {}),
        ...(until ? { until } : {}),
      },
    };
  };
  const nameOf = (id: string, people: { id: string; name: string }[]) =>
    people.find((p) => p.id === id)?.name ?? who(id);
  const kindLabel = (action: string) =>
    action.startsWith("signin.failed")
      ? ["Failed sign-in", "failed"]
      : action.startsWith("signin")
        ? ["Sign-in", "signin"]
        : action === "signout" || action === "person.signOut"
          ? ["Sign-out", "signin"]
          : action.startsWith("request.")
            ? ["Refused", "failed"]
            : ["Change", ""];

  // For the owner only: the broker refuses everyone else, admins included.
  app.get("/admin/errors", (c) => {
    try {
      const all = broker.errors(me());
      if (!all) return c.notFound();
      const search = (c.req.query("q") ?? "").trim().slice(0, 200);
      const q = search.toLowerCase();
      const found = all.filter(
        (e) =>
          !q ||
          [e.what, e.error, e.where ?? "", e.plugin ?? "", ...e.references].some((t) =>
            t.toLowerCase().includes(q),
          ),
      );
      return page(
        c,
        "Errors",
        html`<div class="page-head"><div><h1>Errors</h1>
            <p class="lede">What went wrong on the server. Only you can see this. Errors are kept for ${keepErrorDays} days after they last happened, up to 100 different ones, and aren't in backups.</p></div>
            ${all.length ? button(c, "/admin/errors/clear", "Clear all", "", "Clear every error in this list? The server log keeps its own copy.") : ""}</div>
          ${
            all.length
              ? html`<form method="get" class="toolbar" role="search">
                <label class="search">${icon("Search")}<span class="visually-hidden">Search</span><input type="search" name="q" value="${search}" placeholder="Search, or paste a reference" aria-label="Search errors, or paste a reference" /></label>
                <button>Search</button>${search ? html`<a class="button quiet" href="/admin/errors">Show all</a>` : ""}
              </form>`
              : ""
          }
          ${
            found.length
              ? found.map(
                  (e) => html`<section class="card error-entry">
                    <h2>${e.what}</h2>
                    <p class="error-text">${e.error || "No message"}</p>
                    <p class="muted">${e.count === 1 ? `Happened once, ${when(e.last)}` : `Happened ${e.count} times, last ${when(e.last)}, first ${when(e.first)}`}${e.where ? html` · <code>${e.where}</code>` : ""}${e.plugin ? ` · Plugin ${e.plugin}` : ""}</p>
                    ${e.references.length ? html`<p class="muted">${e.references.length === 1 ? "Reference" : "Latest references"} ${e.references.slice(0, q ? 20 : 3).join(", ")}</p>` : ""}
                    ${e.stack ? html`<details ${found.length === 1 ? "open" : ""}><summary>Technical details</summary><pre tabindex="0">${e.stack}</pre></details>` : ""}
                  </section>`,
                )
              : html`<section class="card empty"><p><strong>${search ? "Nothing matches." : "No errors."}</strong></p><p class="muted">${search ? "It may have been cleared, or be older than the list goes back. The server log may still have it." : "If something goes wrong, you'll find it here."}</p></section>`
          }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/errors/clear", (c) => {
    try {
      broker.clearErrors(me());
      return c.redirect("/admin/errors?done=errors-cleared");
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/activity", (c) => {
    const { query, filter } = activityFilter(c);
    const step = 100;
    const shown = Math.min(
      Math.max(Number.parseInt(c.req.query("shown") ?? "", 10) || step, step),
      5000,
    );
    const { entries, total } = broker.activity(me(), { ...filter, limit: shown });
    const people = can(me(), "principals:manage") ? broker.people(me()) : [];
    const params = (more: Record<string, string>) => {
      const q = new URLSearchParams({ ...query, ...more });
      for (const [k, v] of [...q]) if (!v) q.delete(k);
      return q.toString();
    };
    const failed = broker
      .activity(me(), {
        kind: "security",
        since: new Date(now() - 86_400_000).toISOString(),
        limit: 1000,
      })
      .entries.filter(
        (e) => e.action === "signin.failed" || e.action.startsWith("request."),
      ).length;
    return page(
      c,
      "Activity",
      html`<div class="page-head"><div><h1>Activity</h1>
          <p class="lede">Every change, sign-in and refused request, kept for ${broker.keepActivityDays} days. Addresses are shortened. <a href="/admin/privacy">What this site keeps about people</a></p></div>
          <a class="button" href="/admin/activity.csv?${params({})}" download>Download CSV</a></div>
        ${failed ? html`<p class="notice">${failed} failed sign-in${failed === 1 ? "" : "s"} or refused request${failed === 1 ? "" : "s"} in the last 24 hours. <a href="/admin/activity?kind=security">Show them</a></p>` : ""}
        <form method="get" class="toolbar filters" aria-label="Filter activity">
          <label>Kind <select name="kind">
            <option value="">Everything</option>
            <option value="security" ${query.kind === "security" ? "selected" : ""}>Sign-ins and refused requests</option>
            <option value="changes" ${query.kind === "changes" ? "selected" : ""}>Changes</option>
          </select></label>
          ${
            people.length
              ? html`<label>Person <select name="person">
                <option value="">Everyone</option>
                ${people.map((p) => html`<option value="${p.id}" ${query.person === p.id ? "selected" : ""}>${nameOf(p.id, people)}</option>`)}
                <option value="${options.agentId}" ${query.person === options.agentId ? "selected" : ""}>Claude</option>
              </select></label>`
              : ""
          }
          <label>From <input type="date" name="from" value="${query.from}" /></label>
          <label>To <input type="date" name="to" value="${query.to}" /></label>
          <button>Filter</button>
          ${query.kind || query.person || query.from || query.to ? html`<a class="button quiet" href="/admin/activity">Clear</a>` : ""}
        </form>
        <section class="card">
          ${
            entries.length
              ? html`<div class="table-wrap"><table class="table activity">
                <thead><tr><th>When</th><th>Who</th><th>What</th><th>Where from</th></tr></thead>
                <tbody>${entries.map((e) => {
                  const [label, tone] = kindLabel(e.action);
                  return html`<tr>
                    <td class="muted nowrap">${when(e.at)}</td>
                    <td>${nameOf(e.principalId, people)}${e.forId ? html` <span class="muted">for ${nameOf(e.forId, people)}</span>` : ""}</td>
                    <td>${tone || label !== "Change" ? html`<span class="badge ${tone === "failed" ? "low" : "draft"}">${label}</span> ` : ""}${e.summary}</td>
                    <td class="muted">${e.ip ?? ""}</td>
                  </tr>`;
                })}</tbody>
              </table></div>
              ${entries.length < total ? html`<p class="pager"><a class="button" href="/admin/activity?${params({ shown: String(shown + step) })}">Load ${Math.min(step, total - entries.length)} more</a></p>` : ""}`
              : html`<p class="muted">Nothing matches these filters.</p>`
          }
        </section>`,
    );
  });

  // The same entries as a spreadsheet, for keeping or for investigating a problem elsewhere.
  // Needs a page type with a rich text body, which a site can leave out of its config.
  const canStartNotice = () =>
    broker.types.page?.fields.body?.kind === "richText" && can(me(), "content:write:page");

  app.post("/admin/privacy/notice", (c) => {
    if (!canStartNotice()) return c.notFound();
    try {
      const site = broker.query(me(), "site", { limit: 1 })[0]?.data;
      const draft = broker.createDraft(
        me(),
        "page",
        {
          title: "Privacy",
          body: markdownToDoc(
            privacyNotice({
              name: String(site?.title ?? ""),
              activityDays: broker.keepActivityDays,
              sessionDays,
              memberSessionDays: broker.members.settings() ? memberSessionDays : null,
              comments: broker.comments.settings() !== null,
              plugins: can(me(), "principals:manage")
                ? broker
                    .plugins(me())
                    .filter((p) => p.status === "active")
                    .map(({ name }) => ({
                      name,
                      hosts: contacts().find((x) => x.plugin === pluginLabel(name))?.hosts ?? [],
                    }))
                : [],
            }),
          ),
        },
        { message: "Started from the privacy notice" },
      );
      return c.redirect(`/admin/edit/${draft.id}`, 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  // ContentFlurry's own version. The site looks for a newer one only if someone turned that on, or
  // presses the button.
  const newRelease = () => {
    if (!options.updates) return null;
    const running = options.updates.version;
    const { latest } = broker.updateCheck(me());
    if (!latest || !olderVersion(running, latest.version)) return null;
    const releases = latest.releases.filter((r) => olderVersion(running, r.version));
    return { ...latest, releases, security: releases.some((r) => r.security) };
  };
  app.get("/admin/updates", (c) => {
    if (!options.updates) return c.notFound();
    const { version, install, updater } = options.updates;
    let now: UpdateCheck;
    try {
      now = broker.updateCheck(me());
    } catch (err) {
      return fail(c, err);
    }
    const next = newRelease();
    const oldNode = next?.node && olderVersion(process.versions.node, next.node) ? next.node : null;
    const { doing, last } = updater?.status() ?? { doing: null, last: null };
    if (doing) {
      // Works without a script. While the site switches, this request simply waits for the new version.
      c.header("Refresh", "3; url=/admin/updates");
      const step = (name: string, state: "done" | "now" | "later") =>
        html`<li class="${state}" ${state === "now" ? html`aria-current="step"` : ""}>${name}</li>`;
      const switching = doing.step === "switching";
      return page(
        c,
        "Updating",
        html`<section class="card" role="status"><h1>Updating to ContentFlurry ${doing.version}</h1>
          <p>This usually takes a minute or two. Your site stays online. You can leave this page; the update goes on.</p>
          <ol class="update-progress">
            ${step("Download the new version", switching ? "done" : "now")}
            ${step("Make a backup, switch over and check your pages", switching ? "now" : "later")}
          </ol></section>`,
      );
    }
    const manual =
      next &&
      html`<ol class="update-steps">
          <li>Make a backup and download it, under <a href="/admin/backups">Backups</a>. An update can change the database so that an older version can't open it.</li>
          <li>In a terminal on the server, in your site's folder, run:
            <div class="copy-row"><input readonly class="mono" value="${install} contentflurry@${next.version}" aria-label="The command that installs the new version" /><button type="button" class="primary" data-copy hidden>Copy</button></div></li>
          <li>Stop your site and start it again. This page then says ${next.version}.</li>
        </ol>
        <p class="muted">If your site is deployed from GitHub, do step 2 on your own computer instead, then push the change and deploy. <a href="https://contentflurry.com/guides/install" target="_blank" rel="noopener noreferrer">The guide</a> has more.</p>`;
    return page(
      c,
      "Updates",
      html`<div class="page-head"><div><h1>Updates</h1>
          <p class="lede">Your site runs ContentFlurry ${version}.</p></div></div>
        ${
          last?.ok && last.version === version && Date.now() - Date.parse(last.at) < 86_400_000
            ? html`<section class="card theme-updated" role="status"><h2>Your site now runs ContentFlurry ${version}</h2><p>Updated from ${last.from}, ${when(last.at)}. Your pages were checked and still open. A backup from just before is under <a href="/admin/backups">Backups</a>.</p></section>`
            : last && !last.ok && next
              ? html`<section class="card error" role="alert"><h2>The update to ${last.version} didn't work</h2><p>${last.problem}. Your site ${last.backup ? "went back to" : "still runs"} ${version}, and nothing was lost. (${when(last.at)})</p><p>You can try again. If it keeps happening, look at <a href="/admin/errors">Errors</a>, or <a href="https://github.com/codingfriend1/contentflurry/issues" target="_blank" rel="noopener noreferrer">tell us about it on GitHub</a>.</p></section>`
              : ""
        }
        ${now.problem ? html`<p class="warning" role="status">The last check didn't work: ${now.problem}. ${now.wanted ? "Your site tries again every hour." : "Try again in a while."}</p>` : ""}
        ${
          next
            ? html`<section class="card theme-update"><div class="grow"><h2>ContentFlurry ${next.version} is ready</h2>
                <p>${next.security ? html`<strong>It fixes a security problem, so update soon.</strong>` : "Your site keeps working as it is until you update."}</p></div></section>
              <section class="card"><h2>What's new</h2>
                ${
                  next.releases.length
                    ? next.releases.map(
                        (r) =>
                          html`<h3>${r.version}${r.security ? html` <span class="badge scheduled">Security fix</span>` : ""}</h3><ul>${r.changes.map((x) => html`<li>${x}</li>`)}</ul>`,
                      )
                    : html`<p>This version doesn't say what changed. <a href="https://github.com/codingfriend1/contentflurry/commits/main" target="_blank" rel="noopener noreferrer">See every change on GitHub</a>.</p>`
                }
              </section>
              <section class="card"><h2>How to update</h2>
                ${oldNode ? html`<p class="warning">This version needs Node.js ${oldNode} or newer, and your server has ${process.versions.node}. <a href="https://nodejs.org/en/download" target="_blank" rel="noopener noreferrer">Get a newer Node.js</a> first, or choose it in your host's settings.</p>` : ""}
                ${
                  updater && !oldNode
                    ? html`<p>Your site makes a backup, installs the new version and checks that your pages still open. If they don't, it goes back to ${version} by itself. Visitors may wait a few seconds while it switches.</p>
                      <form method="post" action="/admin/updates/install" data-busy="Starting…">${hidden(c)}<input type="hidden" name="version" value="${next.version}" /><button class="primary">Update to ${next.version}</button></form>
                      <details class="update-manual"><summary>Update it yourself instead</summary>${manual}</details>`
                    : manual
                }
              </section>`
            : now.latest && now.checkedAt
              ? html`<section class="card"><h2>You have the newest version</h2><p class="muted">Checked ${when(now.checkedAt)}.</p></section>`
              : ""
        }
        <section class="card"><h2>Check for new versions</h2>
          <p>${now.wanted ? html`<strong>On.</strong> Your site looks once a day, and Home tells you when there's something new.` : html`<strong>Off.</strong> Your site doesn't look by itself. We recommend turning it on, because security fixes arrive this way.`}</p>
          <p class="muted">Your site asks npm, where ContentFlurry is published, for the newest version number. Nothing about you or your visitors is sent, but npm sees your server's address. Nothing is installed until you say so.</p>
          <div class="actions">
            <form method="post" action="/admin/updates/check" class="inline">${hidden(c)}<button class="${now.wanted ? "" : "primary"}" name="on" value="${now.wanted ? "0" : "1"}">${now.wanted ? "Turn off" : "Turn on"}</button></form>
            <form method="post" action="/admin/updates/now" class="inline" data-busy="Asking npm…">${hidden(c)}<button>Check now</button></form>
          </div>
        </section>`,
    );
  });
  app.post("/admin/updates/install", (c) => {
    const updater = options.updates?.updater;
    if (!options.updates || !updater) return c.notFound();
    const version = String(formData(c).version ?? "");
    try {
      if (!updater.status().doing) {
        broker.mayUpdate(me(), version, options.updates.version);
        updater.start(me(), version);
      }
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/updates", 303);
  });
  app.post("/admin/updates/check", async (c) => {
    if (!options.updates) return c.notFound();
    const body = formData(c);
    const on = body.on === "1";
    try {
      broker.setUpdateCheck(me(), on);
    } catch (err) {
      return fail(c, err);
    }
    if (on) await options.updates.check();
    return c.redirect(
      body.from === "home" && !newRelease() ? "/admin?done=updated" : "/admin/updates",
      303,
    );
  });
  app.post("/admin/updates/now", async (c) => {
    if (!options.updates) return c.notFound();
    try {
      broker.updateCheck(me());
    } catch (err) {
      return fail(c, err);
    }
    await options.updates.check();
    return c.redirect("/admin/updates", 303);
  });

  /** Plugins that are on and the addresses they can contact, for the privacy page. */
  const contacts = () =>
    can(me(), "principals:manage") && options.plugins?.reachesOut
      ? options.plugins.active().flatMap(({ info }) => {
          const hosts = (options.plugins?.services(me(), info.name) ?? []).flatMap(
            (s) => s.host ?? [],
          );
          return hosts.length ? [{ plugin: pluginLabel(info.name), hosts }] : [];
        })
      : [];
  app.get("/admin/privacy", (c) => {
    const kept = (text: string) =>
      text
        .replace("{sessionDays}", String(sessionDays))
        .replace("{endedKeyDays}", String(endedKeyDays))
        .replace("{mailDays}", String(keepMailDays))
        .replace("{jobDays}", String(keepJobDays))
        .replace("{removedCommentDays}", String(removedCommentDays))
        .replace("{unjoinedDays}", String(unjoinedDays))
        .replace("{memberSessionDays}", String(memberSessionDays))
        .replace("{codeMinutes}", String(codeMinutes))
        .replace("{activityDays}", String(broker.keepActivityDays));
    return page(
      c,
      "Privacy",
      html`<div class="page-head"><div><h1>Privacy</h1>
          <p class="lede">Everything this site keeps about people, why, and for how long.</p></div></div>
        <section class="card">
          <h2>People who sign in</h2>
          <ul class="list">${personalData.map(
            (d) =>
              html`<li><div><strong>${d.what}</strong><div>${d.why}</div><div class="muted">Kept: ${kept(d.kept)}</div></div></li>`,
          )}</ul>
          <p class="muted">There are no passwords. ${can(me(), "principals:manage") ? html`Download or erase someone's data in <a href="/admin/people">People</a>.` : html`Download your own data on <a href="/admin/account">your account page</a>.`}</p>
        </section>
        <section class="card">
          <h2>Visitors</h2>
          <p>ContentFlurry sets no cookies for visitors, has no tracking, and loads nothing from other companies by itself. Plugins, and videos or other embeds you add to a page, can change that.</p>
          ${contacts().length ? html`<p>These plugins send things to other companies. If it's about your visitors, say so in your privacy notice:</p><ul>${contacts().map((x) => html`<li><strong>${x.plugin}</strong>: ${x.hosts.join(", ")}</li>`)}</ul>` : ""}
          ${
            canStartNotice()
              ? html`<p>Most privacy laws ask you to tell visitors what you keep. This starts a draft page that matches your site. Fill in the parts in [square brackets], check it fits the laws where you are, then publish it.</p>
                ${button(c, "/admin/privacy/notice", "Start a privacy notice")}`
              : ""
          }
        </section>
        <section class="card">
          <h2>Cookies in the admin</h2>
          <ul class="list">
            <li><div><strong>Sign-in</strong><div>Keeps you signed in.</div><div class="muted">Kept: ${sessionDays} days, or until you sign out</div></div></li>
            <li><div><strong>Passkey check</strong><div>Links a passkey request to its answer.</div><div class="muted">Kept: 5 minutes</div></div></li>
          </ul>
        </section>
        <section class="card">
          <h2>Copies outside the database</h2>
          <ul class="list">
            <li><div><strong>Backups</strong><div>Hold everything above, as it was that day.</div><div class="muted">Kept: daily ones for a week, then one a week for four weeks. Ones you make by hand stay until you delete them.</div></div></li>
            <li><div><strong>Server logs</strong><div>Each request, with a shortened address and the id of who was signed in.</div><div class="muted">Kept: as long as your hosting company keeps them</div></div></li>
          </ul>
        </section>`,
    );
  });

  const csv = (c: Context, name: string, rows: string[][]) => {
    // Quote every cell, and defuse cells a spreadsheet would run as a formula.
    const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replaceAll('"', '""')}"`;
    return c.body(rows.map((r) => r.map(cell).join(",")).join("\r\n"), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}-${new Date(now()).toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    });
  };

  app.get("/admin/activity.csv", (c) => {
    const { filter } = activityFilter(c);
    const { entries } = broker.activity(me(), { ...filter, limit: 10_000 });
    const people = can(me(), "principals:manage") ? broker.people(me()) : [];
    const rows = [
      ["time", "person", "for", "action", "summary", "target", "address"],
      ...entries.map((e) => [
        e.at,
        nameOf(e.principalId, people),
        e.forId ? nameOf(e.forId, people) : "",
        e.action,
        e.summary,
        e.target,
        e.ip ?? "",
      ]),
    ];
    return csv(c, "activity", rows);
  });

  // ---------- images ----------

  // The same checks as the Publish tab, over everything that's live.
  app.get("/admin/fixes", async (c) => {
    const found: { doc: Doc; checks: ContentCheck[] }[] = [];
    let looked = 0;
    const states: LinkStates = new Map();
    const titleOf = (doc: Doc) =>
      String(doc.data[broker.types[doc.type]?.title ?? "title"] ?? doc.slug ?? "") || "Untitled";
    // shortcut: every live page is read each time, up to this many. Past it, keep results instead.
    const most = 2000;
    try {
      for (const [type, def] of workTypes()) {
        if (!def.route) continue;
        const access = broker.fieldAccess(me(), { type });
        for (let after = ""; looked < most; ) {
          const docs = broker.query(me(), type, { after, limit: 200 });
          looked += docs.length;
          for (const doc of docs) {
            const checks = checkContent(broker, me(), doc, options.publicUrl, states).filter(
              (k) => gettingInTheWay(k) && (!("field" in k) || covers(access.read, k.field)),
            );
            if (checks.length) found.push({ doc, checks });
          }
          after = docs.at(-1)?.id ?? "";
          if (docs.length < 200) break;
          // Let visitors' pages through in between.
          await new Promise((next) => setImmediate(next));
        }
      }
    } catch (err) {
      return fail(c, err);
    }
    const step = 50;
    const show = Math.min(Math.max(Number(c.req.query("show")) || step, step), most);
    const line = (checks: ContentCheck[]) => {
      const pictures = checks.filter(
        (k) => k.what === "picture" || k.what === "chosen-picture",
      ).length;
      const headings = checks.filter((k) => k.what === "heading").length;
      return html`<ul class="fixes">
        ${checks.map((k) => (k.what === "link" ? html`<li>“${k.text || k.href}” links to <span class="mono">${k.href}</span>, ${k.leads === "draft" ? "which isn't published" : "which doesn't exist"}</li>` : k.what === "button" ? html`<li>${k.text ? `The button “${k.text}”` : "A button"} has no address</li>` : k.what === "plugin" ? html`<li>${pluginLabel(k.plugin)} is in the text, but that plugin isn't on</li>` : ""))}
        ${pictures ? html`<li>${pictures === 1 ? "A picture has" : `${pictures} pictures have`} no description</li>` : ""}
        ${headings ? html`<li>${headings === 1 ? "A heading skips" : `${headings} headings skip`} a level</li>` : ""}
      </ul>`;
    };
    return page(
      c,
      "Worth fixing",
      html`<div class="page-head"><div><h1>Worth fixing</h1>
          <p class="lede">What gets in a reader's way on the pages that are live now. Links to other sites aren't tested.</p></div></div>
        ${
          found.length
            ? html`<p class="muted">${found.length} of ${looked} live ${looked === 1 ? "page" : "pages"}.</p>
              <ul class="checks card">${found.slice(0, show).map(
                (
                  { doc, checks },
                  i,
                ) => html`<li id="f${i + 1}"><div class="grow"><strong>${titleOf(doc)}</strong>${line(checks)}
                  ${doc.draftVersionId ? html`<span class="muted">Has changes that aren't published yet, which may fix this.</span>` : ""}</div>
                  <a class="button small" href="/admin/edit/${doc.id}" aria-label="Fix ${titleOf(doc)}">Fix</a></li>`,
              )}</ul>
              ${found.length > show ? html`<p class="pager"><a class="button" data-swap href="/admin/fixes?show=${show + step}#f${show + 1}">Load ${Math.min(step, found.length - show)} more</a></p>` : ""}
              <p class="muted">In the editor, the Publish tab shows each one with how to fix it.</p>`
            : html`<section class="card"><p class="checks-fine">${icon("Check")} ${looked ? `Nothing to fix on ${looked === 1 ? "your live page" : `your ${looked} live pages`}.` : "Nothing is live yet. Once you publish something, it's checked here."}</p></section>`
        }
        ${looked >= most ? html`<p class="notice">Only the first ${most} pages were checked.</p>` : ""}`,
    );
  });

  // The image library. Works as plain links and forms; the page script (client/library.ts) turns
  // it into a photo wall with details beside it, uploads by dropping, and a chooser for the editor.
  const mayAddImages = () => can(me(), "media:write");
  const imageTypes = "image/png,image/jpeg,image/gif,image/webp,image/avif";

  /** A picture on the wall. The browser picks a small copy, and its size keeps the place free. */
  const tile = (m: Media, i: number, picks: boolean) =>
    html`<li id="m${i + 1}"><a class="tile" href="/admin/media/${m.id}" data-image="${JSON.stringify(imageJson(m))}">
      <img src="${m.url}" ${m.srcset ? html`srcset="${m.srcset}" sizes="18rem"` : ""} ${m.width && m.height ? html`width="${m.width}" height="${m.height}"` : ""} alt="" loading="lazy" decoding="async" />
      <span class="tile-name">${m.alt.trim() || m.filename}</span>
      ${m.alt.trim() ? "" : html`<span class="tile-flag">No description</span>`}
    </a>${picks ? html`<label class="tile-pick"><input type="checkbox" name="ids" value="${m.id}" /><span class="visually-hidden">Choose ${m.alt.trim() || m.filename}</span></label>` : ""}</li>`;

  /** What the page script needs to put a picture in a post. */
  const imageJson = (m: Media) => ({
    id: m.id,
    url: m.url,
    alt: m.alt,
    caption: m.caption,
    filename: m.filename,
    mime: m.mime,
  });

  /** The library, with the same search and folder. Only known settings are passed on. */
  const imagesAddress = (view: Record<string, string>) => {
    const query = new URLSearchParams(
      ["q", "missing", "unused", "folder", "loose", "shown", "done"].flatMap((key) =>
        view[key] ? [[key, view[key]]] : [],
      ),
    ).toString();
    return `/admin/media${query ? `?${query}` : ""}`;
  };

  app.get("/admin/media", (c) => {
    const q = c.req.query("q") ?? "";
    const missing = c.req.query("missing") === "alt";
    const unused = c.req.query("unused") === "1";
    const picks = mayAddImages();
    const folders = broker.mediaFolders(me());
    const named = folders.filter((f) => f.name);
    const folder = named.find((f) => f.name === c.req.query("folder"))?.name ?? "";
    const loose = !folder && c.req.query("loose") === "1";
    const step = 60;
    const shown = Math.min(
      Math.max(Number.parseInt(c.req.query("shown") ?? "", 10) || step, step),
      1000,
    );
    const { items, total } = broker.listMedia(me(), {
      search: q,
      missingAlt: missing,
      unused,
      ...(folder || loose ? { folder } : {}),
      limit: shown,
    });
    const all = broker.listMedia(me(), { limit: 1 }).total;
    const noAlt = broker.listMedia(me(), { missingAlt: true, limit: 1 }).total;
    const filtered = Boolean(q || missing || unused);
    const address = (with_: Record<string, string>) =>
      imagesAddress({
        q,
        missing: missing ? "alt" : "",
        unused: unused ? "1" : "",
        folder,
        loose: loose ? "1" : "",
        ...with_,
      });
    const chip = (name: string, count: number, on: boolean, to: Record<string, string>) =>
      html`<a data-swap href="${address({ folder: "", loose: "", ...to })}" ${on ? html`aria-current="true"` : ""}>${name} <b>${count}</b></a>`;
    // Newest first, under the month they were added.
    const zone = clockZone();
    const monthOf = (m: Media) =>
      new Date(m.createdAt).toLocaleDateString("en", {
        month: "long",
        year: "numeric",
        timeZone: zone,
      });
    const months: { name: string; items: { m: Media; i: number }[] }[] = [];
    for (const [i, m] of items.entries()) {
      const name = monthOf(m);
      if (months.at(-1)?.name !== name) months.push({ name, items: [] });
      months.at(-1)?.items.push({ m, i });
    }
    return page(
      c,
      "Images",
      html`<div class="library" data-library>
        <div class="page-head"><h1>Images</h1>
          ${
            mayAddImages()
              ? html`<form method="post" action="/admin/media/upload" enctype="multipart/form-data" class="upload" data-upload>
                  ${hidden(c)}${folder ? html`<input type="hidden" name="folder" value="${folder}" />` : ""}
                  <label class="button primary upload-pick">${icon("Add")}<span>Add images</span><input type="file" name="files" accept="${imageTypes}" multiple required /></label>
                  <button class="upload-send">Upload</button>
                </form>`
              : ""
          }
        </div>
        <div class="library-bar"><form method="get" action="/admin/media" class="toolbar" role="search" data-instant aria-label="Find images">
          <label class="search">${icon("Search")}<span class="visually-hidden">Search</span><input type="search" name="q" value="${q}" placeholder="Search by name, description or caption" /></label>
          <label class="toggle"><input type="checkbox" name="missing" value="alt" ${missing ? "checked" : ""} /> No description${noAlt ? html` <span class="muted">${noAlt}</span>` : ""}</label>
          <label class="toggle"><input type="checkbox" name="unused" value="1" ${unused ? "checked" : ""} /> Not on any page</label>
          <input type="hidden" name="folder" value="${folder}" /><input type="hidden" name="loose" value="${loose ? "1" : ""}" />
          <button class="apply">Apply</button>
          ${filtered ? html`<a class="clear" href="/admin/media">Clear</a>` : ""}
        </form>
          <fieldset class="segmented tile-size" data-tile-size hidden><legend class="visually-hidden">Size of the pictures</legend>
            ${[
              ["small", "Small"],
              ["medium", "Medium"],
              ["large", "Large"],
            ].map(
              ([v, l]) =>
                html`<label><input type="radio" name="_size" value="${v}" ${v === "medium" ? "checked" : ""} /><span>${l}</span></label>`,
            )}
          </fieldset>
        </div>
        <ul class="uploads" data-uploads hidden></ul>
        <div class="library-main">
          <div data-results>
            ${
              named.length
                ? html`<nav class="chips folders" aria-label="Folders">${chip("All", all, !folder && !loose, {})}${named.map((f) => chip(f.name, f.count, f.name === folder, { folder: f.name }))}${chip("In no folder", folders.find((f) => !f.name)?.count ?? 0, loose, { loose: "1" })}</nav>`
                : ""
            }
            ${
              folder && picks
                ? html`<details class="folder-name"><summary>Rename this folder</summary>
                    <form method="post" action="/admin/media/folder" class="inline">${hidden(c)}<input type="hidden" name="from" value="${folder}" />
                      <label>New name <input name="to" value="${folder}" maxlength="60" required /></label><button>Rename</button></form></details>`
                : ""
            }
            ${
              items.length
                ? html`<form method="post" action="/admin/media/bulk">${hidden(c)}<input type="hidden" name="view" value="${address({ shown: shown > step ? String(shown) : "" }).split("?")[1] ?? ""}" />
                  ${
                    picks
                      ? html`<div class="pick-bar" role="group" aria-label="With the chosen images"><strong data-picked role="status">Chosen images</strong>
                          <label><span class="visually-hidden">Folder</span><input name="folder" list="image-folders" maxlength="60" placeholder="Folder, such as Food" autocomplete="off" required /></label><datalist id="image-folders">${named.map((f) => html`<option value="${f.name}"></option>`)}</datalist>
                          <button name="action" value="move">Move to folder</button>
                          ${folder ? html`<button name="action" value="out" formnovalidate>Take out of ${folder}</button>` : ""}
                          <button name="action" value="delete" class="danger" formnovalidate>Delete</button>
                          <button type="button" class="quiet" data-pick-none hidden>Choose none</button></div>`
                      : ""
                  }
                  <p class="muted" role="status">${total === 1 ? "1 image" : `${total} images`}${items.length < total ? `, showing ${items.length}` : ""}</p>
                  ${months.map((g) => html`<section class="month"><h2>${g.name}</h2><ul class="wall">${g.items.map(({ m, i }) => tile(m, i, picks))}</ul></section>`)}
                  ${items.length < total ? html`<p class="pager"><a class="button" data-swap href="${address({ shown: String(shown + step) })}#m${items.length + 1}">Load ${Math.min(step, total - items.length)} more</a></p>` : ""}</form>`
                : html`<div class="library-empty">${
                    all
                      ? missing && !q && !unused && !folder && !loose
                        ? html`<h2>Every image has a description</h2><p>That helps people who can't see them.</p>`
                        : html`<h2>No images match</h2><p>Try fewer words, or <a href="/admin/media">see all ${all}</a>.</p>`
                      : html`<h2>Your pictures go here</h2><p>${mayAddImages() ? "Drop some anywhere on this page, or choose Add images. Up to 25 MB each." : "Nobody has added any yet."}</p>`
                  }</div>`
            }
          </div>
          <aside class="library-details" data-panel tabindex="-1" aria-label="Image details" hidden></aside>
        </div>
      </div>`,
    );
  });

  app.post("/admin/media/upload", (c) => {
    const files = [formData(c).files ?? []].flat().filter((f): f is File => typeof f !== "string");
    const asJson = c.req.header("accept") === "application/json";
    return (async () => {
      const added: (ReturnType<typeof imageJson> & { already: boolean })[] = [];
      const failed: { name: string; why: string }[] = [];
      const before = new Set<string>();
      const { folder } = formData(c);
      for (const file of files) {
        try {
          const started = new Date().toISOString();
          const m = broker.addMedia(me(), {
            bytes: new Uint8Array(await file.arrayBuffer()),
            filename: file.name,
          });
          // The same picture twice is one image in the library, so say it was there.
          added.push({ ...imageJson(m), already: m.createdAt < started || before.has(m.id) });
          before.add(m.id);
          // One that was here already stays in the folder it's in.
          if (typeof folder === "string" && folder && !m.folder)
            broker.moveMedia(me(), [m.id], folder);
          // Smaller copies for phones; an image that can't be resized still uploads.
          if (!m.widths.length) await makeMediaSizes(broker, m);
        } catch (err) {
          failed.push({
            name: file.name,
            why: isContentFlurryError(err) ? `${err.message} ${err.fix}` : "It couldn't be added.",
          });
        }
      }
      if (asJson) return json(c, { added, failed });
      if (!failed.length && added.length === 1)
        return c.redirect(`/admin/media/${added[0]?.id}?added=1`, 303);
      if (!failed.length)
        return c.redirect(
          imagesAddress(typeof folder === "string" ? { folder: folder.trim() } : {}),
          303,
        );
      return page(
        c,
        "Some images weren't added",
        html`<h1>Some images weren't added</h1>
          <section class="card"><ul>${failed.map((f) => html`<li>${f.name}: ${f.why}</li>`)}</ul>
          <p>${added.length ? `${added.length} other ${added.length === 1 ? "image was" : "images were"} added. ` : ""}<a href="/admin/media">Back to images</a></p></section>`,
        400,
      );
    })();
  });

  app.post("/admin/media/folder", (c) => {
    const { from, to } = formData(c);
    try {
      const folder = broker.renameMediaFolder(me(), String(from ?? ""), String(to ?? ""));
      return c.redirect(imagesAddress({ folder, done: "updated" }), 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/media/bulk", (c) => {
    const body = formData(c);
    const ids = [body.ids ?? []].flat().map(String).slice(0, 1000);
    const view = Object.fromEntries(new URLSearchParams(String(body.view ?? "")));
    const back = (with_: Record<string, string> = {}) =>
      c.redirect(imagesAddress({ ...view, ...with_ }), 303);
    if (!ids.length) return back({ done: "pickSome" });
    try {
      if (body.action === "out" || body.action === "move") {
        const to = body.action === "move" ? String(body.folder ?? "") : "";
        if (body.action === "move" && !to.trim()) throw new ContentFlurryError("CF-MED009");
        broker.moveMedia(me(), ids, to);
        return back({ done: to ? "imagesMoved" : "imagesOut" });
      }
      if (body.action !== "delete") return back();
      const left: { m: Media; why: string }[] = [];
      for (const id of ids) {
        const m = broker.media(me(), id);
        // One that went there meanwhile is where it should be.
        if (m.deletedAt) continue;
        try {
          broker.trashMedia(me(), id);
        } catch (err) {
          if (!isContentFlurryError(err)) throw err;
          left.push({
            m,
            why:
              err.code === "CF-MED003"
                ? "It's still on a page. Open it to see where, or to take it out everywhere."
                : "You didn't add it, and your role can't delete other people's.",
          });
        }
      }
      if (!left.length) return back({ done: "imagesTrashed" });
      const gone = ids.length - left.length;
      const count = (n: number) => (n === 1 ? "1 image" : `${n} images`);
      return page(
        c,
        "Some images stayed",
        html`<h1>${count(left.length)} stayed</h1>
          <section class="card"><p>${gone ? `${count(gone)} moved to the trash, where you can bring ${gone === 1 ? "it" : "them"} back for ${trashDays} days.` : "Nothing was deleted."}</p>
          <ul>${left.map(({ m, why }) => html`<li><a href="/admin/media/${m.id}/change">${m.alt.trim() || m.filename}</a>: ${why}</li>`)}</ul>
          <p><a href="${imagesAddress(view)}">Back to images</a></p></section>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/media/:id", (c) => {
    try {
      const m = broker.media(me(), c.req.param("id"));
      const used = broker.mediaUsage(me(), m.id);
      const isPublic = broker.mediaIsPublic(m.id);
      const access = isPublic
        ? m.open
          ? "Public. Anyone with its address can open it."
          : "Public. A live page uses it."
        : broker.mediaIsForMembers(m.id)
          ? "For members. A page only they can open uses it."
          : "Private. Only people who work on the site can open it.";
      const size =
        m.size < 1024 * 1024
          ? `${Math.max(1, Math.round(m.size / 1024))} KB`
          : `${(m.size / 1024 / 1024).toFixed(1)} MB`;
      const edits = mayAddImages();
      return page(
        c,
        m.filename,
        html`<p><a href="/admin/media">← Images</a></p>
          ${c.req.query("added") ? html`<p class="notice">Added. Describe it below so readers who can't see it know what it shows.</p>` : ""}
          <div class="image-page" data-details>
            <a class="image-stage" href="${m.url}" target="_blank" rel="noopener" aria-label="Open ${m.filename} in full size"><img src="${m.url}" ${m.srcset ? html`srcset="${m.srcset}" sizes="(min-width: 62rem) 44rem, 100vw"` : ""} ${m.width && m.height ? html`width="${m.width}" height="${m.height}"` : ""} alt="${m.alt}" /></a>
            <div class="image-info">
              <h1>${m.filename}</h1>
              <p class="muted">${[m.width && m.height ? `${m.width} × ${m.height}` : "", size, (m.mime.split("/")[1] ?? "").toUpperCase(), `added ${shortDate(m.createdAt).replace(/^Today/, "today")}`].filter(Boolean).join(" · ")}</p>
              <form method="post" action="/admin/media/${m.id}" data-image-form>
                ${hidden(c)}
                <div class="field"><label for="alt">Description</label>
                  <textarea id="alt" name="alt" rows="3" maxlength="500" ${edits ? "" : "readonly"}>${m.alt}</textarea>
                  <small class="muted">What it shows, in a sentence, for people who can't see it. Leave it empty only if it's decoration.</small></div>
                <div class="field"><label for="caption">Caption</label>
                  <input id="caption" name="caption" value="${m.caption}" maxlength="1000" ${edits ? "" : "readonly"} />
                  <small class="muted">Shown under it when it's added to a post. Posts that already have it keep their own words.</small></div>
                <div class="field"><label for="folder">Folder</label>
                  <input id="folder" name="folder" value="${m.folder}" maxlength="60" list="folders" autocomplete="off" ${edits ? "" : "readonly"} />
                  <datalist id="folders">${broker.mediaFolders(me()).map((f) => (f.name ? html`<option value="${f.name}"></option>` : ""))}</datalist>
                  <small class="muted">To find it again. Choose one you have, or type a new name. Visitors never see it.</small></div>
                ${
                  edits
                    ? html`<fieldset class="focus" data-focus><legend>What stays in view</legend>
                  <small class="muted">Designs often crop pictures, such as in a list of posts. <span data-focus-how hidden>Click the part that matters most, such as a face.</span></small>
                  <div class="focus-pad" data-focus-pad hidden><img src="${m.url}" ${m.srcset ? html`srcset="${m.srcset}" sizes="23rem"` : ""} alt="" /><span class="focus-dot"></span></div>
                  <label>Left to right <input type="range" name="focusX" min="0" max="100" step="10" value="${m.focus.x}" /></label>
                  <label>Top to bottom <input type="range" name="focusY" min="0" max="100" step="10" value="${m.focus.y}" /></label>
                  <div class="focus-crops" data-focus-crops hidden aria-hidden="true">${["Wide", "Square", "Tall"].map((shape) => html`<figure><img class="${shape.toLowerCase()}" src="${m.url}" ${m.srcset ? html`srcset="${m.srcset}" sizes="10rem"` : ""} alt="" /><figcaption>${shape}</figcaption></figure>`)}</div>
                </fieldset>`
                    : ""
                }
                ${
                  can(me(), "content:publish:*")
                    ? html`<div class="field"><label for="open">Who can open it</label>
                  <select id="open" name="open">
                    <option value="0" ${m.open ? "" : "selected"}>Your team, until a live page uses it</option>
                    <option value="1" ${m.open ? "selected" : ""}>Anyone with its address</option>
                  </select>
                  <small class="muted">Now: ${access} Choose “Anyone” to link to it from an email or another site.</small></div>`
                    : html`<p class="muted">${access}</p>`
                }
                ${edits ? html`<div class="actions"><button class="primary">Save</button><button class="save-next" name="_next" value="1" data-save-next hidden>Save and next</button></div>` : ""}
              </form>
              ${
                m.deletedAt
                  ? html`<p class="notice">This image is in the trash. <a href="/admin/trash?type=${imageKind}">Bring it back from there</a>.</p>`
                  : edits
                    ? html`<p class="image-do"><a class="button" href="/admin/media/${m.id}/change">${broker.mayDeleteMedia(me(), m.id) ? "Replace or delete" : "Replace"}</a></p>`
                    : ""
              }
              <h2>Used in</h2>
              ${
                used.length
                  ? html`<ul>${used.map((u) => html`<li>${u.opens ? html`<a href="/admin/edit/${u.id}">${u.title}</a>` : u.title} <span class="muted">${singular(u.type).toLowerCase()}${u.live ? ", live" : ", draft"}</span></li>`)}</ul>`
                  : html`<p class="muted">Nothing yet. In the editor, choose Image to add it to a post.</p>`
              }
              <h2>Address</h2>
              <div class="copy-row"><input readonly value="${m.url}" aria-label="Address of the image" /><button type="button" data-copy hidden>Copy</button></div>
            </div>
          </div>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // Replacing and deleting share a page, since someone deleting a picture that's in use usually
  // wants one or the other everywhere it shows.
  app.get("/admin/media/:id/change", (c) => {
    try {
      const m = broker.media(me(), c.req.param("id"));
      if (m.deletedAt || !mayAddImages()) return c.redirect(`/admin/media/${m.id}`, 303);
      const used = broker.mediaUsage(me(), m.id);
      const live = used.filter((u) => u.live).length;
      const places = used.length === 1 ? "1 place" : `${used.length} places`;
      const deletes = broker.mayDeleteMedia(me(), m.id);
      const linked = m.open
        ? html`<p class="muted">Anyone with its address can open this image, so an email or another site may link to it.</p>`
        : "";
      return page(
        c,
        deletes ? "Replace or delete" : "Replace",
        html`<p><a href="/admin/media/${m.id}">← ${m.filename}</a></p>
          <div class="change-head"><img src="${m.url}" alt="${m.alt}" /><div><h1>${deletes ? "Replace or delete" : "Replace"} ${m.filename}</h1>
            <p class="lede">${used.length ? `It's used in ${places}${!live ? ", none of them live" : live === used.length ? (live === 1 ? ", which is live" : ", all live") : `, ${live} of them live`}.` : "Nothing uses it."}</p></div></div>
          ${
            used.length
              ? html`<details class="card" ${used.length <= 8 ? "open" : ""}><summary>Where it's used</summary><ul>${used.map((u) => html`<li>${u.opens ? html`<a href="/admin/edit/${u.id}">${u.title}</a>` : u.title} <span class="muted">${singular(u.type)}, ${u.live ? "live" : "draft"}</span></li>`)}</ul></details>
                <form method="post" action="/admin/media/${m.id}/replace" class="card">${hidden(c)}
                  <h2>Replace it everywhere</h2>
                  <p>Pick another image, or add a new one. It takes this one's place in ${places}.${live ? " Live pages change straight away." : ""}</p>
                  ${mediaInput("to", "to", { kind: "media", label: "New image", accept: ["image/*"], required: true } as FieldDef & { kind: "media" }, null, "")}
                  ${m.open ? html`${linked}<p class="muted">Those links keep showing this one, so it stays in your library.</p>` : deletes ? html`<p class="muted">This one then goes to the trash for ${trashDays} days.</p>` : ""}
                  <div class="actions"><button class="primary">Replace everywhere</button></div></form>`
              : ""
          }
          ${
            deletes
              ? html`<form method="post" action="/admin/media/${m.id}/delete" class="card">${hidden(c)}
                  <h2>${used.length ? "Remove it everywhere and delete it" : "Delete it"}</h2>
                  <p>${used.length ? `It's taken out of ${places}, then goes to the trash.${live ? " Live pages change straight away." : ""}` : "It goes to the trash."} You can bring the image back for ${trashDays} days.${used.length ? " To put it back on a page, open that page's history and restore the version from before." : ""}</p>
                  ${linked}
                  <input type="hidden" name="everywhere" value="${used.length ? "1" : ""}" />
                  <div class="actions"><button class="danger" ${used.length ? html`data-confirm="Remove this image from ${places} and delete it?${live ? " Live pages change straight away." : ""}" data-danger` : ""}>${used.length ? "Remove everywhere and delete" : "Move to trash"}</button></div></form>`
              : ""
          }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  /** Where an image is still used, for someone to finish by hand. */
  const stillUsed = (c: Context, m: Media, done: ImageSwap, what: string) =>
    page(
      c,
      "Still used in some places",
      html`<p><a href="/admin/media/${m.id}">← ${m.filename}</a></p>
        <h1>Still used in ${done.left.length === 1 ? "1 place" : `${done.left.length} places`}</h1>
        <section class="card"><p>${done.changed ? `${what} in ${done.changed === 1 ? "1 place" : `${done.changed} places`}. ` : "Nothing was changed. "}These are left, so the image is still in your library:</p>
          <ul>${done.left.map((l) => html`<li>${l.id ? html`<a href="/admin/edit/${l.id}">${l.title}</a>` : l.title}: ${l.why}</li>`)}</ul></section>`,
    );

  app.post("/admin/media/:id/replace", (c) => {
    const to = formData(c).to;
    const id = c.req.param("id");
    try {
      if (typeof to !== "string" || !to)
        return c.redirect(`/admin/media/${id}/change?done=pickImage`, 303);
      const m = broker.media(me(), id);
      const done = broker.swapMedia(me(), id, to);
      if (done.left.length) return stillUsed(c, m, done, "Replaced");
      if (!m.open && broker.mayDeleteMedia(me(), id)) broker.trashMedia(me(), id);
      return c.redirect(`/admin/media/${encodeURIComponent(to)}?done=imageReplaced`, 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/media/:id/delete", (c) => {
    const id = c.req.param("id");
    try {
      const m = broker.media(me(), id);
      // Only what the page said: if it came into use meanwhile, the refusal says so.
      if (formData(c).everywhere === "1" && broker.mayDeleteMedia(me(), id)) {
        const done = broker.swapMedia(me(), id, null);
        if (done.left.length) return stillUsed(c, m, done, "Removed");
      }
      broker.trashMedia(me(), id);
      return c.redirect("/admin/media?done=imageTrashed", 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/media/:id", (c) => {
    const body = formData(c);
    try {
      const m = broker.updateMedia(me(), c.req.param("id"), {
        ...(typeof body.alt === "string" ? { alt: body.alt } : {}),
        ...(typeof body.caption === "string" ? { caption: body.caption } : {}),
        ...(body.focusX && body.focusY
          ? { focus: { x: Number(body.focusX), y: Number(body.focusY) } }
          : {}),
        ...(typeof body.open === "string" ? { open: body.open === "1" } : {}),
      });
      if (typeof body.folder === "string") broker.moveMedia(me(), [m.id], body.folder);
      if (c.req.header("accept") === "application/json") return json(c, imageJson(m));
      return c.redirect(`/admin/media/${m.id}?done=updated`, 303);
    } catch (err) {
      if (c.req.header("accept") === "application/json" && isContentFlurryError(err))
        return problem(c, toProblem(err));
      return fail(c, err);
    }
  });

  const backupReasons = {
    manual: "Made by you",
    daily: "Daily, automatic",
    "before-restore": "Taken before a restore",
    "before-update": "Taken before an update",
    "before-change": "Taken before content moved to new fields",
  };
  const awayCard = (c: Context) => {
    const { offsite } = options;
    if (!offsite || !manages()) return "";
    const a = broker.offsite(me());
    if (!a)
      return html`<section class="card"><h2>Keep a copy off this server</h2>
        <p>If this server is lost, the backups on it are lost too. Your site can send each backup to storage you have an account with, such as Cloudflare R2, Backblaze B2 or Amazon S3.</p>
        <p class="muted">Backups are locked before they leave. Only a recovery key that you keep can open them: not the storage company, and not someone who breaks into this server.</p>
        <div class="actions"><a class="button primary" href="/admin/backups/storage">Set it up</a></div></section>`;
    const place = html`<strong>${a.bucket}</strong> at ${providerName(a.endpoint)}`;
    if (!a.on)
      return html`<section class="card ${a.problem ? "error" : ""}"><h2>Keep a copy off this server</h2>
        ${
          a.problem
            ? html`<p role="alert">${a.problem}.</p><div class="actions"><a class="button primary" href="/admin/backups/storage">Change the settings</a></div>`
            : html`<p>The storage works: ${place}. One step is left: your recovery key. Nothing is sent before that.</p>
              <div class="actions">${button(c, "/admin/backups/key", "Make a recovery key", "primary")} <a class="button" href="/admin/backups/key/own">Use one I already have</a> <a class="button quiet" href="/admin/backups/storage">Change the storage</a></div>`
        }</section>`;
    const sending = offsite.sending();
    return html`<section class="card ${a.problem && !sending ? "error" : ""}"><div class="card-head"><h2>Off this server</h2><a class="button" href="/admin/backups/storage">Change</a></div>
      ${a.problem && !sending ? html`<p role="alert"><strong>The last backup didn't arrive.</strong> ${a.problem}. It's tried again every hour.</p>` : ""}
      ${sending ? html`<p role="status">Sending a backup now. The first one takes longest, because it has all your images. You can leave this page. <a href="/admin/backups">Check again</a></p>` : ""}
      <dl class="facts mail-facts"><dt>Kept in</dt><dd>${place}</dd>
        <dt>Last arrived</dt><dd>${a.sentAt ? localTime(a.sentAt) : "Nothing yet"}</dd></dl>
      <p class="muted">Daily ones are kept as long as the ones here. Backups you make yourself stay until you delete them in your storage.</p>
      <div class="actions"><a class="button" href="/admin/backups/stored">Restore from storage</a>
        ${sending ? "" : button(c, "/admin/backups/send", "Send the newest now")}
        ${button(c, "/admin/backups/key", "Make a new recovery key", "quiet", "Make a new recovery key? Once you've saved it, everything is sent again and locked with it. Keep the old key too, because backups made until then open only with that one.")}
        <a class="button quiet" href="/admin/backups/key/own">Use a key I already have</a>
        ${button(c, "/admin/backups/away-off", "Stop sending", "danger", "Stop sending backups off this server? What's already in your storage stays there. Keep your recovery key: it still opens those backups, and you can use it again if you set this up later.")}</div></section>`;
  };

  // Confirming comes before the forms. If it runs out while someone fills one in, `hold` keeps it.
  type StorageView = Parameters<typeof storageForm>[0];
  const storagePage = (
    c: Context,
    again?: Partial<StorageView> & { provider: StorageProviderId },
  ) => {
    if (!options.offsite) return c.notFound();
    try {
      broker.mayChangeOffsite(me());
      const saved = broker.offsite(me());
      const using = saved && storageProviderOf(saved.endpoint);
      const asked = again?.provider ?? c.req.query("with") ?? using ?? "";
      const id = Object.hasOwn(storageProviders, asked) ? (asked as StorageProviderId) : null;
      const back = html`<p class="crumb"><a href="/admin/backups">← Backups</a></p>`;
      if (!id || c.req.query("with") === "choose")
        return page(c, "Backup storage", html`${back}${storageChoice(using)}`);
      return page(
        c,
        id === "other" ? "Set up your storage" : `Set up ${storageProviders[id].name}`,
        html`${back}${storageForm({
          values: saved && using === id ? saved : {},
          problems: {},
          hasSecret: Boolean(saved && using === id),
          ...again,
          provider: id,
          hidden: hidden(c),
          working: Boolean(saved?.on && !saved.problem),
        })}`,
        again ? 400 : 200,
      );
    } catch (err) {
      if (again && isContentFlurryError(err) && err.code === "CF-AUTH008")
        return confirmFirst(c, err, { hold: true });
      return fail(c, err);
    }
  };
  app.get("/admin/backups/storage", (c) => storagePage(c));
  app.post("/admin/backups/storage", (c) => storagePage(c));
  app.post("/admin/backups/storage/save", async (c) => {
    const { offsite } = options;
    if (!offsite) return c.notFound();
    const body = formData(c);
    const text = (name: string) => (typeof body[name] === "string" ? (body[name] as string) : "");
    const provider = Object.hasOwn(storageProviders, text("provider"))
      ? (text("provider") as StorageProviderId)
      : "other";
    try {
      // A secret key that was typed before, when something else had to be put right.
      const kept = text("_kept") ? takeHeld(c, text("_kept")) : null;
      if (!text("secretKey").trim() && typeof kept === "string") body.secretKey = kept;
      broker.mayChangeOffsite(me());
      const { settings, problems } = checkStorage(
        {
          endpoint: text("endpoint"),
          bucket: text("bucket"),
          accessKey: text("accessKey"),
          secretKey: text("secretKey"),
          region: text("region"),
        },
        provider,
      );
      const saved = broker.offsite(me());
      const hasSaved =
        saved?.endpoint === settings.endpoint && saved.accessKey === settings.accessKey;
      const { labels } = storageProviders[provider];
      if (!settings.secretKey && !hasSaved)
        problems.secretKey = saved
          ? `Paste the ${labels.secretKey} too, because the address or the ${labels.accessKey} changed.`
          : `Paste the ${labels.secretKey}. It's shown only once, when the key is made.`;
      const again = (problems: StorageView["problems"], trouble?: string) => {
        const keep = settings.secretKey && !problems.secretKey;
        return storagePage(c, {
          provider,
          problems,
          ...(trouble ? { trouble } : {}),
          // What's in the box for the key's ID may be a secret, so a wrong one isn't shown again.
          values: {
            ...settings,
            endpoint: settings.endpoint || text("endpoint"),
            region: text("region"),
            accessKey: problems.accessKey && !trouble ? "" : settings.accessKey,
          },
          hasSecret: Boolean(keep) || (hasSaved && !problems.secretKey),
          ...(keep ? { kept: holdForm(c, settings.secretKey) } : {}),
        });
      };
      if (Object.keys(problems).length) return again(problems);
      const trouble = await offsite.check(broker.offsiteToTry(me(), secret, settings));
      if (trouble) {
        const { field, text: why } = explainTrouble(trouble, settings, provider);
        return again(field ? { [field]: why } : {}, field ? "marked" : why);
      }
      broker.saveOffsite(me(), secret, settings, new URL(originOf(c)).hostname);
      if (broker.offsite(me())?.on) void offsite.send();
      return c.redirect("/admin/backups", 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-AUTH008")
        return confirmFirst(c, err, { hold: true });
      return fail(c, err);
    }
  });

  const keyForm = (
    c: Context,
    wrong = false,
  ) => html`<form method="post" action="/admin/backups/key/confirm" class="access-form hook-form">${hidden(c)}
      ${wrong ? html`<p class="warning" role="alert">That isn't the key you were shown. Copy it again from where you saved it.</p>` : ""}
      <label>Paste the key from where you saved it <input name="key" type="password" required maxlength="200" autocomplete="off" spellcheck="false" /></label>
      <div class="actions"><button class="primary">I've saved it. Start sending backups</button></div></form>`;
  // A key from before, so someone who sets this up again has one key to keep instead of two.
  const ownKeyPage = (c: Context, wrong = "") =>
    page(
      c,
      "Use your recovery key",
      html`<p class="crumb"><a href="/admin/backups">← Backups</a></p>
        <div class="page-head"><div><h1>Use a recovery key you already have</h1>
          <p class="lede">Paste the key you saved when you set up backups before, here or on another ContentFlurry site. Then one key opens both the older backups and the new ones.</p></div></div>
        ${wrong ? html`<section class="card storage-problem" role="alert"><h2>That key can't be used</h2><p>${wrong}</p></section>` : ""}
        <form method="post" action="/admin/backups/key/own" class="setup-step card">${hidden(c)}
          <div class="field ${wrong ? "wrong" : ""}"><label for="own-key">Recovery key</label>
            <input id="own-key" name="key" type="password" required maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="own-key-help" ${wrong ? html`aria-invalid="true" autofocus` : ""} />
            <p class="muted" id="own-key-help">It starts with AGE-SECRET-KEY-1. This server uses it once to work out the half that locks backups, and doesn't keep it.</p></div>
          <p class="muted">If someone else may have seen this key, make a new one instead.</p>
          <div class="actions"><button class="primary">Use this key</button><a class="button quiet" href="/admin/backups">Cancel</a></div></form>`,
      wrong ? 400 : 200,
    );
  app.get("/admin/backups/key/own", (c) => {
    if (!options.offsite) return c.notFound();
    try {
      broker.mayChangeOffsite(me());
      return broker.offsite(me()) ? ownKeyPage(c) : c.redirect("/admin/backups/storage");
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/backups/key/own", (c) => {
    const { offsite } = options;
    if (!offsite) return c.notFound();
    try {
      broker.confirmRecoveryKey(
        me(),
        String(formData(c).key ?? ""),
        new URL(originOf(c)).hostname,
        true,
      );
      broker.backup(me(), "daily");
      void offsite.send();
      return c.redirect("/admin/backups", 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-AUTH008")
        return confirmFirst(c, err, { hold: true });
      if (isContentFlurryError(err) && err.code === "CF-BAK001")
        return ownKeyPage(
          c,
          "Copy the whole key again from where you saved it. It starts with AGE-SECRET-KEY-1.",
        );
      return fail(c, err);
    }
  });
  app.post("/admin/backups/key", (c) => {
    if (!options.offsite) return c.notFound();
    try {
      const key = broker.newRecoveryKey(me());
      return page(
        c,
        "Your recovery key",
        html`<p class="crumb"><a href="/admin/backups">← Backups</a></p>
          <div class="page-head"><div><h1>Save your recovery key</h1>
            <p class="lede">This opens your backups if this server is ever lost. It's shown only now, and this server doesn't keep it.</p></div></div>
          <section class="card"><h2>1. Save it somewhere that isn't this server</h2>
            <p class="copy-row"><input readonly class="mono" value="${key}" aria-label="Your recovery key" autocomplete="off" /><button type="button" class="primary" data-copy hidden>Copy key</button></p>
            <p>Your password manager is a good place. Printing it works too.</p>
            <p class="muted"><strong>If you lose both this server and this key, nobody can open your backups.</strong> Anyone who has the key and gets into your storage can read them, so treat it like a password.</p></section>
          <section class="card"><h2>2. Show that you have it</h2>${keyForm(c)}</section>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/backups/key/confirm", (c) => {
    const { offsite } = options;
    if (!offsite) return c.notFound();
    try {
      broker.confirmRecoveryKey(me(), String(formData(c).key ?? ""), new URL(originOf(c)).hostname);
      // A new one, so what's sent first is the site as it is now.
      broker.backup(me(), "daily");
      void offsite.send();
      return c.redirect("/admin/backups", 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-AUTH008")
        return confirmFirst(c, err, { hold: true });
      if (!isContentFlurryError(err) || err.code !== "CF-BAK001") return fail(c, err);
      return page(
        c,
        "Your recovery key",
        html`<p class="crumb"><a href="/admin/backups">← Backups</a></p>
          <section class="card"><h1>Show that you have your recovery key</h1>${keyForm(c, true)}</section>
          <section class="card"><h2>Didn't save it?</h2><p class="muted">Nothing has been locked with it yet, so you can simply make another.</p>
            <div class="actions">${button(c, "/admin/backups/key", "Make a new key")}</div></section>`,
        400,
      );
    }
  });
  app.post("/admin/backups/send", (c) => {
    try {
      broker.mayChangeOffsite(me());
      void options.offsite?.send();
      return c.redirect("/admin/backups", 303);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/backups/away-off", (c) => {
    try {
      broker.removeOffsite(me());
      return c.redirect("/admin/backups", 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  // After a problem the same page comes back with the same choices, so only what was wrong is done again.
  const storedPage = async (
    c: Context,
    again?: { id: string; sure: boolean; key?: string; other?: string },
  ) => {
    if (!options.offsite) return c.notFound();
    try {
      broker.mayChangeOffsite(me());
      broker.backupFolder(me());
      const list = await options.offsite.list();
      const mine = broker.offsite(me())?.folder.split("/")[1];
      const others = list.some((b) => b.site !== mine);
      const unsure = again && !again.sure;
      return page(
        c,
        "Restore from storage",
        html`<p class="crumb"><a href="/admin/backups">← Backups</a></p>
          <div class="page-head"><div><h1>Restore from storage</h1>
            <p class="lede">The backup is brought back here and opened with your recovery key. Your site as it is now is backed up first, so you can undo this.</p></div></div>
          ${
            again
              ? html`<section class="card storage-problem" role="alert"><h2>Nothing was restored yet</h2>
                  ${again.other ? html`<p>${again.other}</p>` : ""}
                  ${
                    again.key || unsure
                      ? html`<ul class="problem-list">${again.key ? html`<li><a href="#away-recovery">Recovery key</a>: ${again.key}</li>` : ""}${unsure ? html`<li><a href="#away-sure">Confirm</a>: tick the box to say your site may be replaced.</li>` : ""}</ul>`
                      : ""
                  }<p class="muted">Your site hasn't changed.</p></section>`
              : ""
          }
          ${
            list.length
              ? html`<form method="post" action="/admin/backups/stored/restore" class="storage-form restore-form" data-busy="Bringing the backup back. This can take a few minutes. Keep this page open…">${hidden(c)}
                <section class="card setup-step"><h2><span>1</span> Choose a backup</h2>
                  <div class="field"><label for="away-which">Which backup?</label>
                    <select id="away-which" name="id" required>${list.slice(0, 200).map((b) => html`<option value="${b.id}" ${b.id === again?.id ? "selected" : ""}>${when(b.createdAt)} · ${backupReasons[b.reason]}${others ? ` · ${b.site}` : ""}</option>`)}</select></div></section>
                <section class="card setup-step"><h2><span>2</span> Paste its recovery key</h2>
                  <div class="field ${again?.key ? "wrong" : ""}"><label for="away-recovery">Recovery key</label>
                    <input id="away-recovery" name="key" type="password" required maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="AGE-SECRET-KEY-…" aria-describedby="${again?.key ? "away-recovery-problem " : ""}away-recovery-help" ${again?.key ? html`aria-invalid="true"` : ""} ${again && !again.other ? "autofocus" : ""} />
                    ${again?.key ? html`<p class="field-problem" id="away-recovery-problem">${again.key}</p>` : ""}
                    <p class="muted" id="away-recovery-help">The one you saved when you set up backups, not the secret key from your storage company. It's used for this and not kept${again ? ", so paste it again" : ""}.</p></div></section>
                <section class="card setup-step"><h2><span>3</span> Confirm</h2>
                  <p>Everything on your site now is replaced: content, settings, theme and plugin versions, and images. People and how they sign in stay as they are.</p>
                  <label class="must-tick"><input type="checkbox" id="away-sure" name="confirm" value="yes" required ${again?.sure ? "checked" : ""} /> <span><strong>Yes, replace my site with this backup</strong><br />You have to tick this before you can restore.</span></label></section>
                <div class="actions"><button class="primary">Restore this backup</button><a class="button quiet" href="/admin/backups">Cancel</a><span class="tick-first">Tick the box in step 3 first.</span></div></form>`
              : html`<section class="card"><p>${options.offsite.sending() ? "The first backup is still on its way. Come back in a few minutes." : "There are no backups in your storage yet."}</p></section>`
          }`,
        again ? 400 : 200,
      );
    } catch (err) {
      return fail(c, err);
    }
  };
  app.get("/admin/backups/stored", (c) => storedPage(c));
  app.post("/admin/backups/stored", (c) => storedPage(c));
  app.get("/admin/backups/stored/restore", (c) => c.redirect("/admin/backups/stored"));
  app.post("/admin/backups/stored/restore", async (c) => {
    const body = formData(c);
    if (!options.offsite) return c.notFound();
    const id = String(body.id ?? "");
    const sure = body.confirm === "yes";
    if (!sure) return storedPage(c, { id, sure });
    try {
      const name = await options.offsite.fetch(me(), id, String(body.key ?? ""));
      const undo = await broker.restore(me(), name);
      return c.redirect(restoredLink(name, undo.name), 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-AUTH008")
        return confirmFirst(c, err, { hold: true });
      if (isContentFlurryError(err) && err.code === "CF-BAK002")
        return storedPage(c, { id, sure, key: `${err.message} ${err.fix}` });
      if (isContentFlurryError(err) && err.code === "CF-BAK003")
        return storedPage(c, { id, sure, other: `${err.message} ${err.fix}` });
      return fail(c, err);
    }
  });

  // Said on a page of its own: a restore changes everything, so nobody should have to wonder if it worked.
  const restoredLink = (name: string, undo: string) =>
    `/admin/backups/restored?${new URLSearchParams({ name, undo })}`;
  app.get("/admin/backups/restored", (c) => {
    try {
      const list = broker.backups(me());
      const now = list.find((b) => b.name === c.req.query("name"));
      const before = list.find((b) => b.name === c.req.query("undo"));
      if (!now) return c.redirect("/admin/backups");
      return page(
        c,
        "Your site is restored",
        html`<section class="card restored" role="status">
            <span class="restored-mark" aria-hidden="true">✓</span>
            <h1>Your site is restored</h1>
            <p class="lede">It's now as it was on <strong>${localTime(now.createdAt)}</strong>.</p>
            <p>${now.documents} ${now.documents === 1 ? "document" : "documents"} and ${now.mediaFiles} image ${now.mediaFiles === 1 ? "file" : "files"} are back, with the settings, theme and plugin versions from then. People and how they sign in haven't changed.</p>
            <div class="actions"><a class="button primary" href="/">See your site</a><a class="button" href="/admin">Go to Home</a></div></section>
          ${
            before
              ? html`<section class="card"><h2>Not what you wanted?</h2>
                  <p>Just before this, your site was backed up as it was then, with ${before.documents} ${before.documents === 1 ? "document" : "documents"}. You can go back to that copy now, or later under <a href="/admin/backups">Backups</a>.</p>
                  <form method="post" action="/admin/backups/restore" data-confirm="Go back to your site as it was just before this restore? It's backed up as it is now first." data-confirm-action="Undo the restore" data-busy="Putting your site back…">${hidden(c)}
                    <input type="hidden" name="name" value="${before.name}" /><input type="hidden" name="confirm" value="yes" />
                    <button>Undo this restore</button></form></section>`
              : ""
          }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/backups", (c) => {
    const list = broker.backups(me());
    return page(
      c,
      "Backups",
      html`<h1>Backups</h1>
        <section class="card stack">
          <p>A backup is a copy of all your content, settings, theme and plugin versions, and images. One is made automatically every day; daily ones are kept for a week, then one a week for a month. Backups you make yourself are kept until you delete the folder.</p>
          <p class="muted">They're stored in the <code>backups</code> folder inside your site's data folder. Your own theme and plugin folders and <code>contentflurry.config.ts</code> aren't in them, so keep a copy of your site's folder too, such as in Git.</p>
          <div class="actions">${button(c, "/admin/backups/now", "Back up now", "primary")}</div>
        </section>
        ${awayCard(c)}
        <section class="card">
          <h2>Restore</h2>
          <p>Restoring puts the whole site back as it was at that time. Your site as it is now is backed up first, so you can undo a restore by restoring that copy.</p>
          ${
            list.length
              ? html`<ul class="list">
                ${list.map(
                  (b) => html`<li>
                    <span><strong>${when(b.createdAt)}</strong> · ${backupReasons[b.reason]}<br /><span class="muted">${b.documents} documents, ${b.mediaFiles} files, ${(b.bytes / 1_048_576).toFixed(1)} MB</span></span>
                    <form method="post" action="/admin/backups/restore" class="inline" data-confirm="Replace your whole site with the backup from ${when(b.createdAt)}? Your site as it is now is backed up first, so you can undo this." data-confirm-action="Restore this backup" data-danger data-busy="Restoring…">${hidden(c)}
                      <input type="hidden" name="name" value="${b.name}" />
                      <label><input type="checkbox" name="confirm" value="yes" required data-confirm-box /> Replace my site with this backup</label>
                      <button>Restore</button>
                    </form>
                  </li>`,
                )}
              </ul>`
              : html`<p class="muted">No backups yet.</p>`
          }
        </section>`,
    );
  });

  app.post("/admin/backups/now", (c) => {
    try {
      broker.backup(me());
      void options.offsite?.send();
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/backups");
  });

  app.post("/admin/backups/restore", async (c) => {
    const body = formData(c);
    if (body.confirm !== "yes") return c.redirect("/admin/backups");
    try {
      const name = String(body.name ?? "");
      const undo = await broker.restore(me(), name);
      return c.redirect(restoredLink(name, undo.name), 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  // ---------- your account and passkeys ----------

  const mySession = (c: Context) => getCookie(c, sessionCookie) ?? "";

  const publicNameCard = (c: Context, typed?: string, error?: string) => html`
    <section class="card" id="public-name">
      <h2>The name visitors see</h2>
      <p class="muted">It shows on posts you made and when you reply to comments. Use your name, a username or an email address. Until you choose one, your posts don't name you, and replies show your site's name with a badge such as "Author" or "Editor".</p>
      ${error ? html`<p class="warning" role="alert">${error}</p>` : ""}
      <form method="post" action="/admin/account/name" class="hook-form">${hidden(c)}
        <label>Public name <span class="muted">(you can leave it empty)</span> <input name="publicName" maxlength="${commentNameLength}" autocomplete="off" value="${typed ?? broker.publicName(me().id)}" ${error ? html`aria-invalid="true"` : ""} /></label>
        <p class="muted">Anyone on the internet can see it. A change shows on what's already there too. The author chosen on a post comes first.</p>
        <div class="actions"><button class="primary">Save</button></div></form>
    </section>`;
  app.post("/admin/account/name", (c) => {
    const typed = String(formData(c).publicName ?? "");
    try {
      broker.setPublicName(me(), typed);
      return c.redirect("/admin/account?done=public-name", 303);
    } catch (err) {
      if (!isContentFlurryError(err) || err.code !== "CF-COM001") return fail(c, err);
      return page(c, "Your account", publicNameCard(c, typed, err.message), 422);
    }
  });

  app.get("/admin/account", (c) => {
    const keys = broker.passkeys(me());
    const fresh = broker.sessionIsFresh(mySession(c));
    const welcome = c.req.query("welcome");
    return page(
      c,
      "Your account",
      html`<div class="page-head"><h1>Your account</h1><form method="post" action="/admin/logout" class="inline">${hidden(c)}<button>Sign out</button></form></div>
        ${
          welcome || !keys.length
            ? keys.length
              ? html`<p class="notice">Add a passkey on this device. If you lost one, remove it below so nobody else can use it.</p>`
              : html`<p class="notice">Welcome. Add a passkey now, so you can sign in again later with Face ID, Touch ID, Windows Hello or your phone.</p>`
            : ""
        }
        <section class="card" data-passkey-area>
          <h2>Passkeys</h2>
          <p class="muted">A passkey lets you sign in with your fingerprint, face or device PIN instead of a password. Add one on each device you use.</p>
          ${
            keys.length
              ? html`<ul class="list">${keys.map(
                  (
                    k,
                  ) => html`<li><div><strong>${k.name}</strong><div class="muted">Added ${when(k.createdAt)}${k.lastUsedAt ? `, last used ${when(k.lastUsedAt)}` : ", not used yet"}</div></div>
                    ${fresh ? button(c, `/admin/passkey/${encodeURIComponent(k.id)}/remove`, "Remove", "danger") : ""}</li>`,
                )}</ul>`
              : html`<p><strong>You have no passkeys yet.</strong> Without one, you'll need a new sign-in link each time.</p>`
          }
          ${
            fresh
              ? html`<form data-passkey-register hidden class="filters">
                  ${hidden(c)}
                  <label>Name for this passkey <input name="name" maxlength="100" value="${device(c) || "This device"}" /></label>
                  <button class="primary">Add a passkey</button>
                </form>`
              : html`<p>To add or remove a passkey, first confirm it's you.</p>
                ${keys.length ? html`<p><button data-passkey-signin="confirm" data-csrf="${csrf(c)}" hidden>Confirm with a passkey</button></p>` : html`<p class="muted">Ask the site owner for a new sign-in link, then come back here within ${confirmMinutes} minutes.</p>`}`
          }
          <p class="muted" data-passkey-status role="status"></p>
        </section>
        ${publicNameCard(c)}
        <section class="card">
          <h2>Your data</h2>
          <p class="muted">Everything this site holds about you: your account, passkey names, sign-ins, activity, and what you've written and uploaded.</p>
          <p>${button(c, "/admin/account/data", "Download your data")}</p>
        </section>
        <section class="card">
          <h2>Signed in</h2>
          <p>${button(c, `/admin/people/${encodeURIComponent(me().id)}/signout`, "Sign out everywhere")}</p>
        </section>`,
      200,
      false,
      "passkey",
    );
  });

  app.post("/admin/passkey/confirm/options", async (c) => {
    const { options, handle } = await passkeys.assertionOptions(rp(c), "confirm", me());
    setCookie(c, handleCookie, handle, {
      httpOnly: true,
      secure: cookieOpts.secure,
      sameSite: "Strict",
      path: "/admin/passkey",
      maxAge: 300,
    });
    return json(c, { options, handle: "" });
  });
  app.post("/admin/passkey/confirm", async (c) => {
    if (passkeys.limited(from(c))) {
      noteLimited(c, "passkey sign-in");
      return problem(c, problemFor(429, "Too many tries. Please wait ten minutes."));
    }
    let response: unknown;
    try {
      response = JSON.parse(String(formData(c).credential ?? ""));
    } catch {}
    const ok = await passkeys.verifyAssertion(
      rp(c),
      getCookie(c, handleCookie) ?? "",
      "confirm",
      response as never,
    );
    deleteCookie(c, handleCookie, { path: "/admin/passkey" });
    if (!ok) {
      passkeys.failed(from(c), `${me().name} couldn't confirm with a passkey`);
      return problem(c, problemFor(401, "That didn't match one of your passkeys."));
    }
    setCookie(
      c,
      sessionCookie,
      broker.confirmSession(mySession(c), ok.credentialId, ok.counter),
      cookieOpts,
    );
    return json(c, { next: "/admin/account" });
  });

  app.post("/admin/passkey/register/options", async (c) => {
    if (!broker.sessionIsFresh(mySession(c)))
      return problem(c, problemFor(403, "Confirm it's you first, then try again."));
    const { options, handle } = await passkeys.registrationOptions(rp(c), me());
    setCookie(c, handleCookie, handle, {
      httpOnly: true,
      secure: cookieOpts.secure,
      sameSite: "Strict",
      path: "/admin/passkey",
      maxAge: 300,
    });
    return json(c, { options, handle: "" });
  });
  app.post("/admin/passkey/register", async (c) => {
    if (!broker.sessionIsFresh(mySession(c)))
      return problem(c, problemFor(403, "Confirm it's you first, then try again."));
    const body = formData(c);
    let response: unknown;
    try {
      response = JSON.parse(String(body.credential ?? ""));
    } catch {}
    const ok = await passkeys.register(
      rp(c),
      getCookie(c, handleCookie) ?? "",
      me(),
      response as never,
      String(body.name ?? ""),
      (key) => broker.addPasskey(me(), key),
    );
    deleteCookie(c, handleCookie, { path: "/admin/passkey" });
    if (!ok)
      return problem(c, problemFor(400, "That passkey couldn't be added. Please try again."));
    return json(c, { next: body.next ? safeNext(String(body.next)) : "/admin/account" });
  });

  app.post("/admin/passkey/:id/remove", (c) => {
    try {
      const id = c.req.param("id");
      const mine = broker.passkeys(me()).some((k) => k.id === id);
      if (mine && !broker.sessionIsFresh(mySession(c)))
        return fail(
          c,
          new ContentFlurryError("CF-AUTH001", {
            principal: me().name,
            action: "remove a passkey without confirming it's you",
            permission: "a recent sign-in",
          }),
        );
      broker.removePasskey(me(), id);
      return c.redirect("/admin/account", 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  // ---------- roles ----------
  // Names and summaries for built-in and custom roles alike.
  const roleName = (r: string) =>
    r.startsWith("custom:")
      ? (broker.customRoles(me()).find((x) => x.id === r)?.name ?? "A deleted role")
      : label(r);
  const roleHelpOf = (r: string) => {
    if (!r.startsWith("custom:")) return roleHelp[r] ?? "";
    const role = broker.customRoles(me()).find((x) => x.id === r);
    return role ? role.description || describeRole(role.permissions, role.rules) : "";
  };
  const levels = [
    ["", "No"],
    ["own", "Their own"],
    ["shared", "Shared with them"],
    ["all", "All"],
  ] as const;
  const verbs = [
    ["readDrafts", "See drafts"],
    ["write", "Write"],
    ["publish", "Publish"],
    ["delete", "Delete"],
  ] as const;
  const extras = [
    ["media:write", "Upload and edit images"],
    ["redirects:write", "Manage redirects"],
    ["content:rawHtml", "Use raw HTML blocks"],
    ["members:manage", "Look after members of the public site"],
  ] as const;
  // Types a role can be given, in the order they appear in the admin; plugin data stays out.
  const roleTypes = () =>
    broker
      .roleTypes()
      .map((t) => [t, broker.types[t]] as const)
      .filter((e): e is readonly [string, NonNullable<(typeof e)[1]>] => Boolean(e[1]))
      .map(([t]) => [t, t === "navigation" ? "Menus" : plural(t)] as const);
  const levelOf = (perms: readonly string[], verb: string, type: string) =>
    perms.includes(`content:${verb}:*`) || perms.includes(`content:${verb}:${type}`)
      ? "all"
      : perms.includes(`content:${verb}:own`) || perms.includes(`content:${verb}:${type}.own`)
        ? "own"
        : perms.includes(`content:${verb}:shared`) ||
            perms.includes(`content:${verb}:${type}.shared`)
          ? "shared"
          : "";
  const fieldName = (type: string, name: string) =>
    broker.types[type]?.fields[name]?.label ?? label(name);
  const opWords: Record<RuleCondition["op"], string> = {
    filled: "is filled in",
    contains: "contains",
    lacks: "doesn't contain",
    starts: "starts with",
    ends: "ends with",
    looks: "looks like",
    atLeast: "has at least",
    atMost: "has at most",
    shorter: "is shorter than",
    longer: "is longer than",
    is: "is",
    oneOf: "is one of",
    more: "is more than",
    less: "is less than",
    before: "is before",
    after: "is after",
    between: "is between",
    empty: "is empty",
  };
  const andList = (words: string[]) =>
    words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
  const describeCondition = (type: string, w: Condition): string => {
    const field = broker.types[type]?.fields[w.field];
    const start = `${fieldName(type, w.field)} ${opWords[w.op]}`;
    if (w.op === "empty") return start;
    const values = (Array.isArray(w.value) ? w.value : [w.value]) as unknown[];
    const names =
      field?.kind === "reference"
        ? new Map(broker.choices(me(), field.to, values.map(String)).map((o) => [o.id, o.name]))
        : null;
    // A value still being chosen shows as a gap.
    if (!values.filter((v) => v !== "").length) return `${start} …`;
    const words = values.map((v) =>
      names
        ? (names.get(String(v)) ?? "something deleted")
        : typeof v === "boolean"
          ? v
            ? "yes"
            : "no"
          : field?.kind === "datetime"
            ? localTime(String(v))
            : String(v),
    );
    return `${start} ${w.op === "between" ? words.join(" and ") : words.length > 1 ? `${words.slice(0, -1).join(", ")} or ${words.at(-1)}` : words[0]}`;
  };
  const reachWords = { all: "All", shared: "Their own and shared", own: "Their own" } as const;
  // A "Some" rule as one sentence.
  const describeRule = (r: RoleRule): string => {
    const named = (list: "all" | string[]) =>
      list === "all" ? "every field" : andList(list.map((n) => fieldName(r.type, n)));
    const readOnly = r.read === "all" ? r.read : r.read.filter((n) => !covers(r.edit, n));
    const can = [
      r.edit.length ? `change ${named(r.edit)}` : "",
      r.edit !== "all" && readOnly.length ? `see ${named(readOnly)}` : "",
      r.publish ? "publish" : "",
      r.delete ? "move to trash" : "",
    ].filter(Boolean);
    const when = r.where.length
      ? `, only when ${andList(r.where.map((w) => describeCondition(r.type, w)))}`
      : "";
    const items = typeName(r.type);
    const start =
      r.reach === "all" && when ? items : `${reachWords[r.reach]} ${items.toLowerCase()}`;
    return `${start}${when}: can ${andList(can) || "see the title"}.`;
  };
  // "Tags: write, publish and delete, everyone's." Kinds that work the same way are named together.
  const describeRole = (perms: readonly string[], rules: readonly RoleRule[] = []) => {
    const whose: Record<string, string> = {
      all: "everyone’s",
      shared: "their own and shared",
      own: "only their own",
    };
    const said = Map.groupBy(roleTypes(), ([t]) => {
      const { step, reach } = stepOf(perms, t);
      if (step === "none") return "";
      if (step !== "custom")
        return `${steps.find(([v]) => v === step)?.[1].toLowerCase()}, ${whose[reach]}`;
      return verbs
        .flatMap(([v, l]) => {
          const now = levelOf(perms, v, t);
          return now ? [`${l.toLowerCase()} (${whose[now]})`] : [];
        })
        .join(", ");
    });
    said.delete("");
    const parts = [...said].map(
      ([what, types]) => `${andList(types.map(([, n], i) => (i ? n.toLowerCase() : n)))}: ${what}.`,
    );
    const all = [...parts, ...rules.map(describeRule)];
    return all.length ? all.join(" ") : "Can read the site and see images.";
  };

  // ---------- showing what someone can do ----------
  // One table, the same everywhere: kinds of content down the side, the four steps across.

  type Reach = AccessSummary["types"][number]["write"] | "some";
  const reachText: Record<Reach, string> = {
    all: "Everyone’s",
    shared: "Own and shared",
    own: "Own only",
    some: "Only some",
    none: "No",
  };
  const reachCell = (heading: string, reach: Reach) =>
    html`<td data-label="${heading}"><span class="reach ${reach}"><svg viewBox="0 0 16 16" aria-hidden="true">${
      reach === "none"
        ? html`<path d="M5 8h6" />`
        : html`<circle cx="8" cy="8" r="6" />${
            reach === "some"
              ? html`<circle class="fill" cx="8" cy="8" r="2.2" />`
              : reach === "all"
                ? html`<circle class="fill" cx="8" cy="8" r="6" />`
                : html`<path class="fill" d="M8 2a6 6 0 0 0 0 12z" />`
          }`
    }</svg>${reachText[reach]}</span></td>`;
  const extraWords: Record<string, string> = {
    "media:write": "upload and edit images",
    "redirects:write": "manage redirects",
    "content:rawHtml": "use raw HTML blocks",
    "members:manage": "look after members of the public site",
  };

  // Kinds of content that work the same way share a row, so most people's access is one or two rows.
  const accessTable = (s: AccessSummary, who = "they"): Html => {
    if (s.everything)
      return html`<p class="can-all"><strong>Everything.</strong> All content, and also people, plugins, design, settings and backups.</p>`;
    if (!s.roles.length)
      return html`<p class="can-all"><strong>Nothing yet.</strong> ${who === "they" ? "They need" : "It needs"} a role first.</p>`;
    // Where only a "some" rule opens a step, the table says so rather than "No".
    const reachOf = (t: (typeof s.types)[number], verb: (typeof verbs)[number][0]): Reach =>
      t[verb] === "none" && t.rules.some((r) => ruleAllows(r, verb)) ? "some" : t[verb];
    const rows = [
      ...Map.groupBy(s.types, (t) => verbs.map(([v]) => reachOf(t, v)).join()).values(),
    ];
    const names = (types: typeof s.types) =>
      rows.length === 1
        ? "All content"
        : andList(types.map((t, i) => (i ? typeName(t.type).toLowerCase() : typeName(t.type))));
    const rules = s.types.flatMap((t) => t.rules);
    return html`<table class="can">
        <thead><tr><th scope="col">Content</th>${verbs.map(([, l]) => html`<th scope="col">${l}</th>`)}</tr></thead>
        <tbody>${rows.map(
          (types) =>
            html`<tr><th scope="row">${names(types)}</th>${verbs.map(([v, l]) => reachCell(l, types[0] ? reachOf(types[0], v) : "none"))}</tr>`,
        )}</tbody>
      </table>
      ${rules.length ? html`<p class="can-also"><strong>Only some items or fields:</strong></p><ul class="can-rules">${rules.map((r) => html`<li>${describeRule(r)}</li>`)}</ul>` : ""}
      <p class="can-also">${s.also.length ? `Can also ${andList(s.also.map((x) => extraWords[x] ?? x))}. ` : ""}Can’t manage people, plugins or settings.</p>`;
  };

  // The panel beside a form that says what the ticked roles add up to, before anything is saved.
  // The page script asks for it again at each change; without the script it shows what's saved now.
  const accessPreview = (
    title: string,
    choice: { roles: readonly Role[]; groups?: readonly string[] },
  ) =>
    html`<aside class="card can-preview"><h2>${title}</h2><div data-access-preview aria-live="polite">${accessTable(broker.accessSummary(me(), choice))}</div></aside>`;
  app.post("/admin/people/preview", (c) => {
    const body = formData(c);
    try {
      const summary = broker.accessSummary(me(), {
        roles: listOf(body.role) as Role[],
        groups: listOf(body.group),
      });
      return c.html(html`<div data-access-preview>${accessTable(summary)}</div>`, 200, {
        "Cache-Control": "no-store",
      });
    } catch (err) {
      return fail(c, err);
    }
  });

  // A role's access to one kind of content as a single step, since each step nearly always includes
  // the ones before it. Deleting what others made is only for roles that reach everyone's. Anything
  // that doesn't fit is "custom", and shows the four choices.
  const steps = [
    ["none", "No access"],
    ["see", "See drafts"],
    ["write", "Write drafts"],
    ["publish", "Write and publish"],
    ["delete", "Write, publish and delete"],
  ] as const;
  const stepReaches = (step: string, reach: string): string[] => {
    const n = steps.findIndex(([v]) => v === step);
    return verbs.map(([v], i) =>
      i >= n ? "" : v === "delete" && reach === "shared" ? "own" : reach,
    );
  };
  const stepOf = (perms: readonly string[], type: string) => {
    const now = verbs.map(([v]) => levelOf(perms, v, type));
    const reach = now[0] || "own";
    const step = steps.find(([v]) => stepReaches(v, reach).join() === now.join());
    return { step: step?.[0] ?? "custom", reach };
  };

  const countOf = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const addressOf = (who: string) => `/admin/access?who=${encodeURIComponent(who)}`;

  app.get("/admin/roles", (c) => {
    try {
      const edit = c.req.query("edit");
      const roles = broker.customRoles(me());
      const editing = roles.find((r) => r.id === edit);
      if (editing || c.req.query("new") !== undefined) return rolePage(c, editing);
      const people = broker.people(me());
      const access = broker.typeAccess(me());
      const waiting = access.filter((t) => t.choice === "new").length;
      const chosen = broker.sensitiveActions(me()).filter((x) => x.asks).length;
      const builtIn: Role[] = ["owner", "admin", "editor", "author", "contributor", "viewer"];
      const alsoText: Record<string, string> = {
        owner: "Everything, and can’t be removed",
        admin: "People, plugins, settings",
        editor: "Images, redirects",
        author: "Images",
      };
      return page(
        c,
        "Roles",
        html`<div class="page-head"><div><h1>Roles</h1>
            <p class="lede">A role says what someone can do. Give it to a person, or to a group of people.</p></div>
            <a class="button primary" href="/admin/roles?new">Make a role</a></div>
          <section class="card">
            <h2>Ready to use</h2>
            <table class="can">
              <thead><tr><th scope="col">Role</th>${verbs.map(([, l]) => html`<th scope="col">${l}</th>`)}<th scope="col">Also</th></tr></thead>
              <tbody>${builtIn.map((r) => {
                const n = people.filter((p) => p.roles.includes(r)).length;
                const perms =
                  r === "owner" || r === "admin"
                    ? verbs.map(([v]) => `content:${v}:*`)
                    : (rolePermissions[r] ?? []);
                return html`<tr><th scope="row">${label(r)}<span class="muted">${n ? countOf(n, "person", "people") : "Nobody"}</span></th>
                  ${verbs.map(([v, l]) => reachCell(l, levelOf(perms, v, "*") || "none"))}
                  <td data-label="Also" class="also">${alsoText[r] ?? "Nothing else"}</td></tr>`;
              })}</tbody>
            </table>
          </section>
          <section class="card">
            <h2>Your own</h2>
            ${
              roles.length
                ? html`<ul class="rows">${roles.map(
                    (r) => html`<li><a href="/admin/roles?edit=${encodeURIComponent(r.id)}">
                      <span class="grow"><strong>${r.name}</strong><span class="muted">${r.description || describeRole(r.permissions, r.rules)}</span></span>
                      <span class="muted nowrap">${r.people || r.groups ? [r.people ? countOf(r.people, "person", "people") : "", r.groups ? countOf(r.groups, "group") : ""].filter(Boolean).join(", ") : "Nobody"}</span></a></li>`,
                  )}</ul>`
                : html`<p class="muted">Make one when someone needs something in between, such as writing books but not posts.</p>`
            }
          </section>
          <section class="card">
            <h2>Rules for everyone</h2>
            <details class="rule" ${waiting ? "open" : ""}>
              <summary><strong>Who can work with each kind of content</strong> <span class="muted">${waiting ? `${countOf(waiting, "new kind")} to decide about` : access.some((t) => t.choice === "chosen") ? `${access.filter((t) => t.choice === "chosen").length} limited to roles you chose` : "The usual roles, for all of it"}</span></summary>
              <ul class="list">${access.map(
                (t) => html`<li>
                  <div class="grow"><strong>${typeName(t.type)}</strong> <span class="muted">· ${
                    t.choice === "usual"
                      ? "The usual roles"
                      : t.choice === "new"
                        ? "New: only you and admins, until you choose"
                        : `Only roles that name it${t.agents ? ", and Claude can draft" : ""}`
                  }</span></div>
                  <a class="button" href="/admin/roles/type/${t.type}" aria-label="${t.choice === "new" ? "Choose" : "Change"} who can work with ${typeName(t.type).toLowerCase()}">${t.choice === "new" ? "Choose" : "Change"}</a>
                </li>`,
              )}</ul>
            </details>
            <ul class="rows"><li><a href="/admin/roles/confirm">
              <span class="grow"><strong>Actions that ask for a passkey</strong><span class="muted">Giving someone access always asks. ${chosen ? `You also chose ${countOf(chosen, "action")}.` : "You can add others, such as publishing pages."}</span></span></a></li></ul>
          </section>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // Making or changing one role. Each kind of content reads as a sentence: "Posts: write and
  // publish, everyone's".
  function rolePage(c: Context, editing?: ReturnType<typeof broker.customRoles>[number]) {
    const types = roleTypes();
    const from = c.req.query("from") ?? "";
    const copied = broker.customRoles(me()).find((r) => r.id === from);
    const starts = ["viewer", "contributor", "author", "editor"] as const;
    const builtIn = starts.find((r) => r === from);
    const perms =
      editing?.permissions ?? copied?.permissions ?? (builtIn ? rolePermissions[builtIn] : []);
    const rulesOf = (t: string) => (editing?.rules ?? []).filter((r) => r.type === t);
    const holders = editing ? broker.people(me()).filter((p) => p.roles.includes(editing.id)) : [];
    const groups = editing ? broker.groups(me()).filter((g) => g.roles.includes(editing.id)) : [];
    return page(
      c,
      editing ? editing.name : "Make a role",
      html`<p class="crumb"><a href="/admin/roles">← Roles</a></p>
        <div class="page-head"><div><h1>${editing ? editing.name : "Make a role"}</h1>
          ${editing?.people ? html`<p class="lede">${countOf(editing.people, "person has", "people have")} this role. Changes apply to them straight away.</p>` : ""}</div>
          ${editing ? html`<a class="button" href="${addressOf(`role:${editing.id}`)}">Check access</a>` : ""}</div>
        ${
          editing
            ? ""
            : html`<nav class="start-from" aria-label="Start from"><span>Start from</span>
                <a href="/admin/roles?new" ${builtIn || copied ? "" : html`aria-current="true"`}>Nothing</a>
                ${starts.map((r) => html`<a href="/admin/roles?new&from=${r}" ${from === r ? html`aria-current="true"` : ""}>${label(r)}</a>`)}
                ${broker.customRoles(me()).map((r) => html`<a href="/admin/roles?new&from=${encodeURIComponent(r.id)}" ${from === r.id ? html`aria-current="true"` : ""}>${r.name}</a>`)}</nav>`
        }
        <form method="post" action="/admin/roles/save" class="card role-form" id="role-form">
          ${/* Pressing Enter uses a form's first button, which should save, not open a kind of content. */ ""}
          <button class="sr-only" tabindex="-1" aria-hidden="true">Save</button>
          ${hidden(c)}
          ${editing ? html`<input type="hidden" name="id" value="${editing.id}" />` : ""}
          <div class="filters">
            <label>Name <input name="name" required maxlength="60" value="${editing?.name ?? ""}" placeholder="Book editor" /></label>
            <label class="grow">What it's for <input name="description" maxlength="200" value="${editing?.description ?? ""}" placeholder="Writes and publishes books" /></label>
          </div>
          <h2>What they can do</h2>
          <p class="muted steps-help">Most choices cover <strong>every field, with no conditions</strong>. To be selective, such as changing a post's categories but not its body, pick <strong>Only some items or fields</strong>.</p>
          <div class="steps">${types.map(([t, name]) => {
            const base = stepOf(perms, t);
            const rules = rulesOf(t);
            const step = base.step === "none" && rules.length ? "some" : base.step;
            const option = ([v, text]: readonly [string, string]) =>
              html`<option value="${v}" ${v === step ? "selected" : ""}>${text}</option>`;
            return html`<fieldset class="step"><legend>${name}</legend>
              <select name="step_${t}" aria-label="${name}: what they can do">
                ${option(steps[0])}
                <optgroup label="Selective">${option(["some", "Only some items or fields…"])}</optgroup>
                <optgroup label="Every field, no conditions">${steps.slice(1).map(option)}${option(["custom", "Set each one myself"])}</optgroup></select>
              <select name="reach_${t}" class="whose" aria-label="${name}: whose">
                <option value="own" ${base.reach === "own" ? "selected" : ""}>Only their own, every field</option>
                <option value="shared" ${base.reach === "shared" ? "selected" : ""}>Own and shared, every field</option>
                <option value="all" ${base.reach === "all" ? "selected" : ""}>Everyone’s, every field</option></select>
              <div class="each">${verbs.map(
                ([v, l]) =>
                  html`<label>${l} <select name="p_${v}_${t}">${levels.map(
                    ([value, text]) =>
                      html`<option value="${value}" ${levelOf(perms, v, t) === value ? "selected" : ""}>${text}</option>`,
                  )}</select></label>`,
              )}</div>
              <div class="selective ${rules.length ? "has-rules" : ""}">
                ${rules.length ? html`<input type="hidden" name="had_${t}" value="1" /><p class="muted plus">Plus, only some items or fields:</p>` : html`<p class="muted">Next, choose which ${name.toLowerCase()} and which fields. Everything else stays closed.</p>`}
                ${rules.map((r) => html`<div class="one-rule"><span>${describeRule(r)}</span><button name="then" value="${t} ${ruleMark(r)}" class="small" aria-label="Save and edit: ${describeRule(r)}">Edit</button></div>`)}
                <button name="then" value="${t}" class="small">${rules.length ? "Add another" : "Choose items and fields"}</button>
              </div>
              ${rules.length ? html`<p class="dropped muted">Saving this removes what's open on only some ${name.toLowerCase()}.</p>` : ""}</fieldset>`;
          })}</div>
          <p class="muted">“Shared” means items where someone put them in the <strong>Shared with</strong> field. They can't delete those, only their own.</p>
          <details class="combine"><summary>Combine a choice above with something selective</summary>
            <p class="muted">Such as writing their own posts, and also changing the tags on everyone's. Access adds up, so this opens more and never takes away.</p>
            <div class="filters"><label>Kind of content <select name="combine">${types.map(([t, name]) => html`<option value="${t}" ${t === "post" ? "selected" : ""}>${name}</option>`)}</select></label>
              <button name="then" value="combine">Choose items and fields</button></div>
          </details>
          <fieldset class="checks"><legend>Also</legend>
            ${extras.map(([perm, text]) => html`<label class="inline"><input type="checkbox" name="extra" value="${perm}" ${perms.includes(perm) ? "checked" : ""} /> ${text}</label>`)}
          </fieldset>
          <p class="muted">Everyone with a role can read the published site and see images. Managing people, plugins, themes, settings, backups and Claude stays with you and admins.</p>
          <div class="actions">
            <button class="primary">${editing ? "Save changes" : "Make role"}</button>
            <a class="button quiet" href="/admin/roles">Cancel</a>
          </div>
        </form>
        ${
          editing
            ? html`<section class="card">
                <h2>Who has it</h2>
                ${
                  holders.length || groups.length
                    ? html`<p>${holders.map((p, i) => html`${i ? ", " : ""}<a href="/admin/people/${p.id}">${p.name}</a>`)}${groups.length ? html`${holders.length ? ". " : ""}Given by ${groups.map((g, i) => html`${i ? ", " : ""}<a href="/admin/groups?edit=${encodeURIComponent(g.id)}">${g.name}</a>`)}` : ""}</p>
                      <p class="muted">You can delete this role once nobody has it.</p>`
                    : html`<p class="muted">Nobody yet. Give it to someone on their page under <a href="/admin/people">People</a>.</p>
                      ${button(c, `/admin/roles/delete?id=${encodeURIComponent(editing.id)}`, "Delete role", "danger", `Delete the role ${editing.name}?`)}`
                }
              </section>`
            : ""
        }`,
    );
  }

  // Tells one saved rule from another, so a page left open can't change a different one.
  const ruleMark = (r: RoleRule) =>
    createHash("sha256").update(JSON.stringify(r)).digest("hex").slice(0, 16);
  // Choosing items and fields for one kind of content, and which kinds are still to be chosen after it.
  const somePage = (role: string, which: Record<string, string>, next: string[] = []) =>
    `/admin/roles/some?${new URLSearchParams({ role, ...which, ...(next.length ? { next: next.join() } : {}) })}`;
  const roleAndRule = (roleId: string, n: string | undefined, type: string | undefined) => {
    const role = broker.customRoles(me()).find((r) => r.id === roleId);
    if (!role) throw new ContentFlurryError("CF-DOC001", { what: "role", id: roleId });
    const index = n ? Number(n) : -1;
    const rule = role.rules[index];
    return { role, index, rule, type: rule?.type ?? type ?? "" };
  };

  // One "Some" rule: which items, only when, and what each field opens to. One row per field, all
  // hidden to start with, so nothing is ever opened by leaving it alone.
  app.get("/admin/roles/some", (c) => {
    try {
      const { role, index, rule, type } = roleAndRule(
        c.req.query("role") ?? "",
        c.req.query("n"),
        c.req.query("type"),
      );
      const def = broker.types[type];
      if (!def || !broker.roleTypes().includes(type)) return c.notFound();
      const name = typeName(type);
      const lower = name.toLowerCase();
      const fields = Object.entries(def.fields);
      const always = new Set([def.title ?? "title", "slug"]);
      const read = rule?.read ?? [];
      const edit = rule?.edit ?? [];
      const every = edit === "all" ? "edit" : read === "all" ? "read" : "";
      const first = new Map<string, Condition>();
      const more: Condition[] = [];
      for (const w of rule?.where ?? [])
        if (first.has(w.field)) more.push(w);
        else first.set(w.field, w);
      const comparable = fields.filter(([, f]) => conditionOps[f.kind]);
      // A wider choice already made for this kind, which a narrower one here wouldn't limit.
      const broad = andList(
        verbs.flatMap(([v, l]) =>
          v !== "readDrafts" && levelOf(role.permissions, v, type) ? [l.toLowerCase()] : [],
        ),
      );
      return page(
        c,
        `What ${role.name} can do with ${lower}`,
        html`<p class="crumb"><a href="/admin/roles?edit=${encodeURIComponent(role.id)}">← ${role.name}</a></p>
          <div class="page-head"><div><h1>What ${role.name} can do with ${lower}</h1>
            <p class="lede">Choose which ${lower} this covers, and which fields people with this role can see or change.</p></div></div>
          ${broad ? html`<p class="notice">${role.name} can already ${broad} with every field. This only adds to that. To limit it, set ${name} to “Only some items or fields” on the <a href="/admin/roles?edit=${encodeURIComponent(role.id)}">role's page</a>.</p>` : ""}
          <form method="post" action="/admin/roles/some" class="some-form with-preview" data-rule-form="/admin/roles/some/preview">
            ${hidden(c)}
            <input type="hidden" name="role" value="${role.id}" /><input type="hidden" name="type" value="${type}" /><input type="hidden" name="next" value="${c.req.query("next") ?? ""}" />
            ${rule ? html`<input type="hidden" name="n" value="${index}" /><input type="hidden" name="was" value="${ruleMark(rule)}" />` : ""}
            <div class="some-parts">
            <section class="card">
              <h2>Which ${lower}</h2>
              <label class="field">Made by <select name="reach">
                <option value="all" ${(rule?.reach ?? "all") === "all" ? "selected" : ""}>Anyone</option>
                <option value="shared" ${rule?.reach === "shared" ? "selected" : ""}>Them, or shared with them</option>
                <option value="own" ${rule?.reach === "own" ? "selected" : ""}>Only them</option>
              </select></label>
              <div class="conditions" data-conditions>
                <h3>Only when</h3>
                <p class="muted">Leave this empty to cover all of them. With more than one, all must be true, before and after a change.</p>
                ${comparable.map(([n, f]) => conditionInput(type, n, f, first.get(n)))}
                ${more.map((w) => html`<label class="inline"><input type="checkbox" name="more" value="${JSON.stringify(w)}" checked /> ${describeCondition(type, w)}</label>`)}
              </div>
            </section>
            <section class="card field-grid">
              <h2>Which fields</h2>
              <fieldset class="checks choices every"><legend class="sr-only">Which fields</legend>
                ${(
                  [
                    ["", "Only the ones I choose", "The rest stay hidden in the admin."],
                    [
                      "read",
                      "See all of them, change the ones I choose",
                      "Covers fields added later, for reading.",
                    ],
                    ["edit", "Change all of them", "Covers fields added later too."],
                  ] as const
                ).map(
                  ([v, text, help]) =>
                    html`<label class="check"><input type="radio" name="every" value="${v}" ${every === v ? "checked" : ""} /> <span><strong>${text}</strong><span class="muted">${help}</span></span></label>`,
                )}
              </fieldset>
              <div class="levels">${fields.map(([n]) => {
                const now =
                  edit !== "all" && edit.includes(n)
                    ? "edit"
                    : always.has(n) || read === "all" || read.includes(n)
                      ? "read"
                      : "";
                return html`<fieldset class="level"><legend>${fieldName(type, n)}</legend><div class="theme-options"><div class="segmented">${(
                  [
                    ["", "Hidden"],
                    ["read", "See"],
                    ["edit", "Change"],
                  ] as const
                ).map(([v, text]) =>
                  v || !always.has(n)
                    ? html`<label class="${v ? "" : "hide-it"}"><input type="radio" name="f_${n}" value="${v}" ${v === now ? "checked" : ""} /><span>${text}</span></label>`
                    : "",
                )}</div></div></fieldset>`;
              })}</div>
            </section>
            <section class="card">
              <h2>They can also</h2>
              <label class="check"><input type="checkbox" name="publish" value="1" ${rule?.publish ? "checked" : ""} /> Publish and unpublish them</label>
              <p class="muted">If someone else's changes to other fields are waiting, they can't publish those.</p>
              <label class="check"><input type="checkbox" name="delete" value="1" ${rule?.delete ? "checked" : ""} /> Move them to the trash</label>
            </section>
            </div>
            <aside class="card can-preview"><h2>In plain words</h2><div data-access-preview aria-live="polite"><p>${describeRule(rule ?? { type, reach: "all", where: [], read: [...always].filter((n) => def.fields[n]), edit: [], publish: false, delete: false })}</p></div>
              <p class="muted">The published site is the same for everyone. This is about the admin.</p></aside>
            <div class="actions"><button class="primary">Save</button><a class="button quiet" href="/admin/roles?edit=${encodeURIComponent(role.id)}">Cancel</a></div>
          </form>
          ${rule ? html`<div class="remove-rule">${button(c, `/admin/roles/some/remove?role=${encodeURIComponent(role.id)}&n=${index}&was=${ruleMark(rule)}`, "Remove this", "danger", "Remove this? People with the role lose it straight away.")}</div>` : ""}`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // One field's condition. Choices that list several things cover "is" as well as "is one of".
  function conditionInput(
    type: string,
    name: string,
    f: FieldDef,
    now: RuleCondition | undefined,
    // Rules before publishing ask twice on one page, and can compare more.
    as: {
      pre?: string;
      ops?: readonly RuleCondition["op"][];
      none?: string;
      title?: string;
      than?: string[];
    } = {},
  ): Html {
    const { pre = "", none = "Anything", than = [] } = as;
    const other = now && "than" in now ? now.than : undefined;
    const pick = f.kind === "reference" || f.kind === "enum";
    const ops = (as.ops ?? conditionOps[f.kind] ?? []).filter((op) => !(pick && op === "is"));
    const counts = ops.includes("atLeast");
    const counted = now?.op === "atLeast" || now?.op === "atMost";
    const countOnly = f.kind === "media";
    const values = (now && "value" in now ? [now.value].flat() : []) as unknown[];
    const op = pick && now?.op === "is" ? "oneOf" : now?.op;
    const title = as.title ?? fieldName(type, name);
    const box = (n: string, v: unknown, text: string) =>
      f.kind === "datetime"
        ? html`<input type="datetime-local" name="${n}" value="${typeof v === "string" ? new Date(v).toISOString().slice(0, 16) : ""}" aria-label="${text}" />`
        : html`<input ${f.kind === "number" ? html`type="number" step="any"` : ""} name="${n}" value="${v === undefined ? "" : String(v)}" aria-label="${text}" />`;
    const options =
      f.kind === "enum"
        ? f.values.map((v) => ({ id: v, name: v }))
        : f.kind === "reference"
          ? broker.choices(me(), f.to).sort((a, b) => a.name.localeCompare(b.name))
          : [];
    // A choice that's gone stays listed, so saving this page doesn't quietly drop it.
    const gone = values.filter((v) => pick && !counted && !options.some((o) => o.id === v));
    return html`<div class="condition"><span class="label">${title}</span>
      ${
        f.kind === "boolean"
          ? html`<select name="${pre}op_${name}" aria-label="${title}"><option value="">${none}</option><option value="yes" ${now && values[0] === true ? "selected" : ""}>is yes</option><option value="no" ${now && values[0] === false ? "selected" : ""}>is no</option></select>`
          : html`<select name="${pre}op_${name}" aria-label="${title}"><option value="">${none}</option>${ops.map((o) => html`<option value="${o}" ${o === op ? "selected" : ""}>${opWords[o]}</option>`)}</select>
            <span class="values">${counts ? html`<span class="count"><input type="number" min="1" step="1" name="${pre}n_${name}" value="${counted ? values[0] : ""}" aria-label="${title}: how many" /></span>` : ""}${
              countOnly
                ? ""
                : html`<span class="fixed">${
                    pick
                      ? html`<select name="${pre}v_${name}" data-picker multiple aria-label="${title}: choices">${options.map((o) => html`<option value="${o.id}" ${values.includes(o.id) ? "selected" : ""}>${o.name}</option>`)}${gone.map((v) => html`<option value="${String(v)}" selected>Something deleted</option>`)}</select>`
                      : html`${box(`${pre}v_${name}`, now?.op === "oneOf" ? values.join(", ") : values[0], `${title}: value`)}<span class="to"> and ${box(`${pre}to_${name}`, now?.op === "between" ? values[1] : undefined, `${title}: up to`)}</span>${ops.includes("oneOf") ? html`<small class="muted one-of">Separate them with commas</small>` : ""}`
                  }</span>`
            }${than.length ? html`<span class="than"><select name="${pre}than_${name}" aria-label="${title}: compared with"><option value="">this value</option>${than.map((n) => html`<option value="${n}" ${n === other ? "selected" : ""}>${fieldName(type, n)}</option>`)}</select></span>` : ""}${ops.includes("looks") ? html`<small class="muted pattern"># is a digit, @ a letter and * anything, like ABC-###</small>` : ""}</span>`
      }</div>`;
  }

  function readCondition(
    name: string,
    f: FieldDef,
    body: ReturnType<typeof formData>,
    pre = "",
  ): RuleCondition[] {
    const op = String(body[`${pre}op_${name}`] ?? "");
    if (!op) return [];
    if (f.kind === "boolean") return [{ field: name, op: "is", value: op === "yes" }];
    if (op === "empty" || op === "filled") return [{ field: name, op }];
    const than = String(body[`${pre}than_${name}`] ?? "");
    if (than && ["is", "more", "less", "before", "after"].includes(op))
      return [{ field: name, op, than } as RuleCondition];
    if (op === "atLeast" || op === "atMost")
      return [{ field: name, op, value: Number(body[`${pre}n_${name}`] || Number.NaN) }];
    if (op === "shorter" || op === "longer")
      return [{ field: name, op, value: Number(body[`${pre}v_${name}`] || Number.NaN) }];
    const convert = (raw: unknown) => {
      const text = String(raw ?? "").trim();
      if (f.kind === "number") return text ? Number(text) : "";
      return f.kind === "datetime" && text ? `${text}:00.000Z` : text;
    };
    const raw = body[`${pre}v_${name}`];
    // The broker refuses a comparison or a value that doesn't fit, so nothing is dropped here.
    const value =
      op === "between"
        ? [convert(raw), convert(body[`${pre}to_${name}`])]
        : op === "oneOf"
          ? (Array.isArray(raw)
              ? raw
              : f.kind === "enum" || f.kind === "reference"
                ? [raw ?? ""]
                : String(raw ?? "").split(",")
            )
              .map((v) => String(v).trim())
              .filter(Boolean)
          : convert(raw);
    return [{ field: name, op, value } as Condition];
  }

  const ruleFrom = (type: string, def: TypeDef, body: ReturnType<typeof formData>): RoleRule => {
    const level = (want: string) => Object.keys(def.fields).filter((n) => body[`f_${n}`] === want);
    return {
      type,
      reach: (typeof body.reach === "string" ? body.reach : "own") as RoleRule["reach"],
      where: [
        ...Object.entries(def.fields).flatMap(([n, f]) =>
          conditionOps[f.kind] ? (readCondition(n, f, body) as Condition[]) : [],
        ),
        ...[body.more ?? []].flat().map((w) => JSON.parse(String(w)) as Condition),
      ],
      read: body.every === "read" ? "all" : level("read"),
      edit: body.every === "edit" ? "all" : level("edit"),
      publish: body.publish === "1",
      delete: body.delete === "1",
    };
  };

  // What the choices on the page would open, in words, before they're saved.
  app.post("/admin/roles/some/preview", (c) => {
    const body = formData(c);
    try {
      broker.customRoles(me());
      const type = String(body.type ?? "");
      const def = broker.types[type];
      if (!def || !broker.roleTypes().includes(type)) return c.notFound();
      const rule = ruleFrom(type, def, body);
      return c.html(html`<div data-access-preview><p>${describeRule(rule)}</p></div>`, 200, {
        "Cache-Control": "no-store",
      });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/roles/some", (c) => {
    const body = formData(c);
    const text = (key: string) =>
      typeof body[key] === "string" ? (body[key] as string) : undefined;
    try {
      const { role, index, rule, type } = roleAndRule(text("role") ?? "", text("n"), text("type"));
      const def = broker.types[type];
      if (!def) return c.notFound();
      if (text("n") !== undefined && (!rule || ruleMark(rule) !== text("was")))
        throw staleRule(role.name);
      const next = ruleFrom(type, def, body);
      const rules = rule
        ? role.rules.map((r, i) => (i === index ? next : r))
        : [...role.rules, next];
      broker.saveRole(me(), { ...role, rules });
      const [following, ...rest] = (text("next") ?? "").split(",").filter((t) => broker.types[t]);
      if (following) return c.redirect(somePage(role.id, { type: following }, rest));
      return c.redirect(`/admin/roles?edit=${encodeURIComponent(role.id)}&done=updated`);
    } catch (err) {
      return fail(c, err);
    }
  });

  const staleRule = (name: string) =>
    new ContentFlurryError("CF-AUTH004", {
      name,
      reason: "it was changed on another page; go back to the role and try again",
    });

  app.post("/admin/roles/some/remove", (c) => {
    try {
      const { role, index, rule } = roleAndRule(
        c.req.query("role") ?? "",
        c.req.query("n"),
        undefined,
      );
      if (!rule || ruleMark(rule) !== c.req.query("was")) throw staleRule(role.name);
      broker.saveRole(me(), { ...role, rules: role.rules.filter((_, i) => i !== index) });
      return c.redirect(`/admin/roles?edit=${encodeURIComponent(role.id)}&done=updated`);
    } catch (err) {
      return fail(c, err);
    }
  });

  const typeName = (t: string) => roleTypes().find(([type]) => type === t)?.[1] ?? plural(t);

  // Which actions ask for a passkey, beyond the ones that always do.
  app.get("/admin/roles/confirm", (c) => {
    try {
      const actions = new Map(broker.sensitiveActions(me()).map((x) => [x.action, x.asks]));
      const box = (action: string, text: string, where = "") =>
        html`<label class="check"><input type="checkbox" name="ask" value="${action}" ${actions.get(action) ? "checked" : ""} ${where ? html`aria-label="${text} ${where}"` : ""} /> ${text}</label>`;
      const site = [
        ["content:publish:design", "Changing the live design"],
        ["content:publish:site", "Changing the live site settings"],
        ["theme:activate", "Switching the theme"],
      ].filter(([a]) => actions.has(a as string)) as [string, string][];
      const others = [...actions.keys()].filter((a) => {
        const [, verb, type = ""] = a.split(":");
        return (
          verb === "publish" &&
          broker.types[type]?.kind === "singleton" &&
          !site.some(([x]) => x === a)
        );
      });
      return page(
        c,
        "Actions that ask for a passkey",
        html`<p class="crumb"><a href="/admin/roles">← Roles</a></p>
        <div class="page-head"><div><h1>Actions that ask for a passkey</h1>
        <p class="lede">Before these, people touch their passkey again, unless they did in the last ${confirmMinutes} minutes. It protects your site if someone gets hold of a browser that's signed in.</p></div></div>
        <section class="card">
          <h2>Always</h2>
          <p>Inviting, changing or removing people. Making or changing roles. Changing what Claude can do. Approving a plugin or switching its version. Restoring a backup. Downloading or erasing someone's data.</p>
          <p class="muted">These can't be turned off, because someone who stole a signed-in browser would turn them off first.</p>
        </section>
        <form method="post" action="/admin/roles/confirm" class="card">
          ${hidden(c)}
          <h2>Your choices</h2>
          <div class="table-wrap"><table class="table">
            <thead><tr><th>Content</th><th colspan="2">Ask before</th></tr></thead>
            <tbody>${roleTypes().map(
              ([t, name]) => html`<tr><th scope="row">${name}</th>
                <td>${box(`content:publish:${t}`, "Publishing", name)}</td>
                <td>${box(`content:delete:${t}`, "Deleting", name)}</td></tr>`,
            )}</tbody>
          </table></div>
          <h3>The whole site</h3><div class="checks" role="group" aria-label="The whole site">
            ${site.map(([a, text]) => box(a, text))}
            ${others.map((a) => box(a, `Publishing ${label(a.split(":")[2] ?? "").toLowerCase()}`))}
          </div>
          <p class="muted">Publishing includes unpublishing and scheduling. <strong>Claude and plugins can't do anything ticked here</strong>, even if you let them publish, because nobody is there to confirm. Their work waits as a draft.</p>
          <div class="actions"><button class="primary">Save</button><a class="button quiet" href="/admin/roles">Cancel</a></div>
        </form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/roles/confirm", (c) => {
    try {
      broker.setSensitiveActions(me(), [formData(c).ask ?? []].flat().map(String));
      return c.redirect("/admin/roles?done=updated");
    } catch (err) {
      return fail(c, err);
    }
  });

  // Who can work with one kind of content. New ones stay closed until this is answered.
  app.get("/admin/roles/type/:type", (c) => {
    try {
      const now = broker.typeAccess(me()).find((t) => t.type === c.req.param("type"));
      if (!now) return c.notFound();
      const name = typeName(now.type);
      const lower = name.toLowerCase();
      const naming = broker
        .customRoles(me())
        .filter(
          (r) =>
            verbs.some(([v]) => levelOf(r.permissions, v, now.type)) ||
            r.rules.some((x) => x.type === now.type),
        );
      return page(
        c,
        `Who can work with ${lower}?`,
        html`<h1>Who can work with ${lower}?</h1>
        <form method="post" action="/admin/roles/type/${now.type}" class="card type-access">
          ${hidden(c)}
          <label class="choice"><input type="radio" name="choice" value="usual" ${now.choice === "chosen" ? "" : "checked"} />
            <span><strong>The usual roles</strong><span class="muted">Editors work with all ${lower}. Authors write and publish their own. Contributors draft their own, and viewers read drafts. Claude can draft.</span></span></label>
          <label class="choice"><input type="radio" name="choice" value="chosen" ${now.choice === "chosen" ? "checked" : ""} />
            <span><strong>Only roles I choose</strong><span class="muted">You and admins, plus the roles you've made that include ${lower}${naming.length ? `: ${naming.map((r) => r.name).join(", ")}` : ". None do yet"}.</span></span></label>
          <label class="choice extra"><input type="checkbox" name="agents" value="1" ${now.choice === "chosen" && !now.agents ? "" : "checked"} />
            <span><strong>Claude can draft ${lower}</strong><span class="muted">Drafts wait for someone to publish them.</span></span></label>
          <p class="muted">This is about working with ${lower}. Anything published can still be seen by everyone who can see your site.</p>
          <div class="actions"><button class="primary">Save</button><a class="button quiet" href="/admin/roles">Cancel</a></div>
        </form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/roles/type/:type", (c) => {
    const body = formData(c);
    try {
      broker.setTypeAccess(
        me(),
        c.req.param("type"),
        body.choice === "chosen" ? "chosen" : "usual",
        body.agents === "1",
      );
      return c.redirect("/admin/roles?done=updated");
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/roles/save", (c) => {
    const body = formData(c);
    const permissions: string[] = [];
    for (const [t] of roleTypes()) {
      const step = body[`step_${t}`];
      const each =
        typeof step === "string" && step !== "custom"
          ? stepReaches(step, String(body[`reach_${t}`] ?? "own"))
          : verbs.map(([v]) => body[`p_${v}_${t}`]);
      for (const [i, [v]] of verbs.entries()) {
        const level = each[i];
        if (level === "all") permissions.push(`content:${v}:${t}`);
        if (level === "own" || level === "shared") permissions.push(`content:${v}:${t}.${level}`);
      }
    }
    for (const extra of [body.extra ?? []].flat()) permissions.push(String(extra));
    try {
      const id = typeof body.id === "string" && body.id ? body.id : undefined;
      // "No access" means none, so what was open on only some items goes too. Only for kinds whose
      // rules were on the page, so one added elsewhere meanwhile isn't removed unseen.
      const rules = broker
        .customRoles(me())
        .find((r) => r.id === id)
        ?.rules.filter((r) => !(body[`had_${r.type}`] && body[`step_${r.type}`] === "none"));
      const saved = broker.saveRole(me(), {
        ...(id ? { id } : {}),
        ...(rules ? { rules } : {}),
        name: String(body.name ?? ""),
        description: String(body.description ?? ""),
        permissions,
      });
      // "Choose items and fields" saves first, so nothing on the page is lost on the way there.
      const now = broker.customRoles(me()).find((r) => r.id === saved)?.rules ?? [];
      const open = roleTypes()
        .map(([t]) => t)
        .filter((t) => body[`step_${t}`] === "some" && !now.some((r) => r.type === t));
      const [asked, mark] = String(body.then ?? "").split(" ");
      const type = asked === "combine" ? String(body.combine ?? "") : asked;
      const go = type || open[0];
      if (!go) return c.redirect("/admin/roles?done=updated");
      const n = mark ? now.findIndex((r) => r.type === go && ruleMark(r) === mark) : -1;
      return c.redirect(
        somePage(
          saved,
          n >= 0 ? { n: String(n) } : { type: go },
          open.filter((t) => t !== go),
        ),
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/roles/delete", (c) => {
    try {
      broker.deleteRole(me(), c.req.query("id") ?? "");
      return c.redirect("/admin/roles?done=removed");
    } catch (err) {
      return fail(c, err);
    }
  });

  // ---------- checking access ----------

  const accessWords: Record<AccessCheck["can"][number]["verb"], string> = {
    read: "See the live version",
    readDrafts: "See drafts and history",
    write: "Edit",
    publish: "Publish and unpublish",
    delete: "Move to trash",
    share: "Share with other people",
  };
  const accessReason = (a: AccessCheck, check: AccessCheck["can"][number]): string => {
    const items = plural(a.item.type).toLowerCase();
    const agent = a.who.kind === "agent";
    if (a.who.key) {
      if (check.allowed) return "This key's roles allow it, and so do its maker's.";
      if (check.verb === "delete") return "Keys can never delete anything.";
      if (check.verb === "share") return "Only people can share.";
      if (check.limit === "paused") return "This key has ended.";
      if (check.limit === "person") return "The person who made it can't do this either.";
      if (check.limit) return "It's outside the roles chosen for this key.";
      if (check.asks) return "This asks for a passkey, so only a person can do it.";
      return check.verb === "publish"
        ? "This key wasn't allowed to publish."
        : `This key can't do this with ${items}.`;
    }
    if (agent) {
      if (check.allowed) return "Nothing on the Claude page stops this.";
      if (check.verb === "delete") return "Claude can never delete anything.";
      if (check.verb === "share") return "Only people can share.";
      if (check.limit === "paused") return "Claude is paused.";
      if (check.limit) return "It's outside the roles Claude is limited to.";
      if (check.asks) return "This asks for a passkey, so only a person can do it.";
      return `Claude can't do this with ${items} unless you allow it on the Claude page.`;
    }
    // Someone with several roles is told about all of them together.
    const several = a.who.roles.length > 1;
    const [their, allows, covers, doesnt] = several
      ? ["Their roles", "allow", "cover", "don't"]
      : ["Their role", "allows", "covers", "doesn't"];
    if (a.who.stopped)
      return a.who.stopped === "paused" ? "Their access is paused." : "Their access has ended.";
    if (!a.who.roles.length) return "They don't have a role.";
    if (check.othersWaiting)
      return `${their} ${allows} it, but changes to fields ${several ? "they don't" : "it doesn't"} open are waiting too.`;
    const some = check.rules.filter((r) => r.applies);
    if (check.allowed && some.length) return some.map((r) => describeRule(r.rule)).join(" ");
    if (!check.allowed && check.rules.length)
      return `${their} ${covers} only some: ${check.rules.map((r) => describeRule(r.rule)).join(" ")}`;
    if (check.reach === "all") return `${their} ${allows} it for all ${items}.`;
    if (check.allowed) return a.mine ? "They made this." : "It's shared with them.";
    if (check.reach === "none") return `${their} ${doesnt} allow it for ${items}.`;
    if (check.verb === "share") return "Only for ones they made.";
    return check.reach === "own"
      ? "Only for ones they made."
      : "Only for ones they made, or that are shared with them.";
  };

  app.get("/admin/access", (c) => {
    try {
      const people = broker.accessSubjects(me());
      const groups = broker.groups(me());
      const who = c.req.query("who") ?? "";
      const itemId = c.req.query("item") ?? "";
      const q = (c.req.query("q") ?? "").trim().slice(0, 100);
      const roles = [
        ...(["admin", "editor", "author", "contributor", "viewer"] as Role[]),
        ...broker.customRoles(me()).map((r) => r.id),
      ];
      const item = itemId ? broker.get(me(), itemId, { draft: true }) : null;
      const nameOf = (doc: { type: string; slug: string | null; data: Record<string, unknown> }) =>
        String(
          doc.data[broker.types[doc.type]?.title ?? "title"] ?? doc.data.name ?? doc.slug ?? "",
        ) || "Untitled";
      const found = item
        ? []
        : contentTypes()
            .flatMap(
              ([t]) => broker.browse(me(), t, { ...(q ? { search: q } : {}), pageSize: 8 }).docs,
            )
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, 8);
      const [kind, ...rest] = who.split(":");
      const id = rest.join(":");
      const result =
        item && id && (kind === "person" || kind === "role" || kind === "group")
          ? broker.checkAccess(
              me(),
              kind === "person" ? { id } : kind === "group" ? { group: id } : { role: id as Role },
              item.id,
            )
          : null;
      const address = (query: Record<string, string>) =>
        `/admin/access?${new URLSearchParams(Object.entries(query).filter(([, v]) => v))}`;
      const checks = result?.can.filter((x) => x.verb !== "read" || result.item.live) ?? [];
      const name = !result
        ? ""
        : result.who.name ||
          (result.who.group
            ? `Someone in the group ${result.who.group}`
            : `Someone with the role ${roleName(result.who.roles[0] ?? "viewer")}`);
      return page(
        c,
        "Check access",
        html`<div class="page-head"><div><h1>Check access</h1>
            <p class="lede">Pick a person, group or role, and an item, to see what they can do with it and why. Checking changes nothing.</p></div></div>
          <section class="card access-pick">
            <form method="get" action="/admin/access">
              <input type="hidden" name="item" value="${itemId}" /><input type="hidden" name="q" value="${q}" />
              <label>Who <select name="who" data-autosubmit>
                <option value="">Choose a person, group or role</option>
                <optgroup label="People">${people.map((p) => html`<option value="person:${p.id}" ${who === `person:${p.id}` ? "selected" : ""}>${p.kind === "agent" ? (p.id.startsWith(keyIdPrefix) ? `${p.name} (outside tool)` : "Claude") : p.name}${p.roles.length ? ` (${p.roles.map(roleName).join(", ")})` : ""}</option>`)}</optgroup>
                ${groups.length ? html`<optgroup label="Anyone in the group">${groups.map((g) => html`<option value="group:${g.id}" ${who === `group:${g.id}` ? "selected" : ""}>${g.name}</option>`)}</optgroup>` : ""}
                <optgroup label="Anyone with the role">${roles.map((r) => html`<option value="role:${r}" ${who === `role:${r}` ? "selected" : ""}>${roleName(r)}</option>`)}</optgroup>
              </select></label>
              <button data-autosubmit-button>Check</button>
            </form>
            ${
              item
                ? html`<div class="access-item"><span class="label">Item</span>
                    <p><a href="/admin/edit/${item.id}">${nameOf(item)}</a> <span class="muted">${label(item.type)}</span> <a class="button small" href="${address({ who })}">Choose another</a></p></div>`
                : html`<form method="get" action="/admin/access">
                    <input type="hidden" name="who" value="${who}" />
                    <label>Item <input type="search" name="q" value="${q}" placeholder="Search by title" /></label>
                    <button>Search</button>
                  </form>
                  <div><p class="muted">${q ? (found.length ? "Choose one:" : `Nothing matches “${q}”.`) : "Changed lately:"}</p>
                    <ul class="access-found">${found.map((d) => html`<li><a href="${address({ who, item: d.id })}">${nameOf(d)}</a> <span class="muted">${label(d.type)}</span></li>`)}</ul></div>`
            }
          </section>
          ${
            result
              ? html`<section class="card">
                  <h2>${name} and “${result.item.name}”</h2>
                  <p class="muted">${
                    result.mine
                      ? "They made this item."
                      : result.who.kind === "agent"
                        ? ""
                        : result.shared
                          ? "This item is shared with them."
                          : result.who.name
                            ? "Someone else made this item, and it isn't shared with them."
                            : "This is for an item they didn't make and that isn't shared with them."
                  }</p>
                  <ul class="access-list">${checks.map(
                    (x) =>
                      html`<li><span class="badge ${x.allowed ? "published" : "low"}">${x.allowed ? "Yes" : "No"}</span><strong>${accessWords[x.verb]}</strong><span class="muted">${accessReason(result, x)}${x.from ? ` From: ${x.from.map(roleName).join(", ")}.` : ""}${x.asks && x.allowed ? " Asks for their passkey first." : ""}</span></li>`,
                  )}</ul>
                  <p class="muted">${result.item.live ? "" : "It isn't live yet, so only people who can see drafts can open it."}</p>
                  <h3>Fields</h3>
                  ${
                    result.fields.every((x) => x.access === result.fields[0]?.access)
                      ? html`<p>${{ edit: "They can edit every field.", read: "They can read every field, and change none.", hidden: "They can't see any of them." }[result.fields[0]?.access ?? "hidden"]}</p>`
                      : html`<ul class="access-list">${result.fields.map((x) => html`<li><span class="badge ${{ edit: "published", read: "draft", hidden: "low" }[x.access]}">${{ edit: "Edit", read: "Read", hidden: "Hidden" }[x.access]}</span><strong>${fieldName(result.item.type, x.name)}</strong></li>`)}</ul>`
                  }
                </section>`
              : item || who
                ? html`<p class="muted">Now choose ${item ? "a person or role" : "an item"}.</p>`
                : ""
          }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // ---------- people ----------

  // Only the owner can give out the admin role, alone or through a group.
  const givableRoles = () =>
    [
      ...(["admin", "editor", "author", "contributor", "viewer"] as Role[]),
      ...broker.customRoles(me()).map((r) => r.id),
    ].filter((r) => r !== "admin" || me().role === "owner");
  const roleChecks = (held: readonly Role[]) =>
    html`<fieldset class="checks described choices"><legend>Roles</legend>
      ${givableRoles().map(
        (r) =>
          html`<label class="check"><input type="checkbox" name="role" value="${r}" ${held.includes(r) ? "checked" : ""} /> <span><strong>${roleName(r)}</strong> <span class="muted">${roleHelpOf(r)}</span></span></label>`,
      )}
      <p class="muted">Someone with several roles can do everything any of them allows. <a href="/admin/roles">Compare the roles, or make your own</a></p>
    </fieldset>`;
  const accessFields = (now: { roles: readonly Role[]; groups: readonly string[] }) => {
    const groups = broker
      .groups(me())
      .filter((g) => me().role === "owner" || !g.roles.includes("admin"));
    return html`${roleChecks(now.roles)}
      ${
        groups.length
          ? html`<fieldset class="checks described choices"><legend>Groups</legend>
              ${groups.map((g) => html`<label class="check"><input type="checkbox" name="group" value="${g.id}" ${now.groups.includes(g.id) ? "checked" : ""} /> <span><strong>${g.name}</strong> <span class="muted">${g.description ? `${g.description}. ` : ""}Gives: ${g.roles.map(roleName).join(", ")}</span></span></label>`)}
            </fieldset>`
          : ""
      }`;
  };
  const listOf = (v: unknown) => [v ?? []].flat().map(String);
  const accessFrom = (body: Record<string, unknown>) => ({
    roles: listOf(body.role) as Role[],
    groups: listOf(body.group),
    // The last day they can work, so it runs to the end of that day where the site is.
    ...(typeof body.ends === "string"
      ? { endsAt: body.ends ? fromZoned(`${body.ends}T23:59:59.999`, clockZone()) : null }
      : {}),
  });
  const endField = (ends: string | null) =>
    html`<label>Last day of access <input type="date" name="ends" value="${ends ? localDay(ends) : ""}" /></label>
      <p class="muted">For someone who's here for a while, such as a freelancer. Leave it empty for no end.</p>`;

  app.get("/admin/people/:id/access", (c) => {
    try {
      const person = broker.people(me()).find((p) => p.id === c.req.param("id"));
      if (!person) return c.notFound();
      return page(
        c,
        "Change access",
        html`<p class="crumb"><a href="/admin/people/${person.id}">← ${person.name}</a></p>
        <h1>Change what ${person.name} can do</h1>
        <form method="post" action="/admin/people/${person.id}/role" class="access-form with-preview" data-access-form><div class="card">
            ${hidden(c)}
            ${accessFields({ roles: person.roles, groups: person.groups.map((g) => g.id) })}
            ${endField(person.endsAt)}
</div>
${accessPreview(`What ${person.name} will be able to do`, { roles: person.roles, groups: person.groups.map((g) => g.id) })}
<div class="actions"><button class="primary">Save</button><a class="button quiet" href="/admin/people/${person.id}">Cancel</a></div>
</form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/groups", (c) => {
    try {
      const groups = broker.groups(me());
      const editing = groups.find((g) => g.id === c.req.query("edit"));
      const isOwner = me().role === "owner";
      // A group of admins, like an admin, is only the owner's to change.
      const open = (g: (typeof groups)[number]) => isOwner || !g.roles.includes("admin");
      const inIt = new Set(editing?.members.map((m) => m.id));
      const people = broker
        .people(me())
        .filter((p) => p.role !== "owner" && (isOwner || p.role !== "admin" || p.id === me().id));
      const shown = new Set(people.map((p) => p.id));
      const form = !editing || open(editing);
      const making = c.req.query("new") !== undefined;
      return page(
        c,
        "Groups",
        making || editing
          ? html`<p class="crumb"><a href="/admin/groups">← Groups</a></p>
            <div class="page-head"><div><h1>${editing ? editing.name : "Make a group"}</h1></div>
              ${editing ? html`<a class="button" href="${addressOf(`group:${editing.id}`)}">Check access</a>` : ""}</div>
            ${
              form
                ? html`<form method="post" action="/admin/groups/save" class="role-form access-form with-preview" id="group-form" data-access-form><div class="card">
                    ${hidden(c)}
                    ${editing ? html`<input type="hidden" name="id" value="${editing.id}" />` : ""}
                    ${[...inIt].filter((m) => !shown.has(m)).map((m) => html`<input type="hidden" name="member" value="${m}" />`)}
                    <div class="filters">
                      <label>Name <input name="name" required maxlength="60" value="${editing?.name ?? ""}" placeholder="News team" /></label>
                      <label class="grow">What it's for <input name="description" maxlength="200" value="${editing?.description ?? ""}" placeholder="Writes and checks the news" /></label>
                    </div>
                    <fieldset class="checks people-checks"><legend>Who's in it</legend>
                      ${people.length ? people.map((p) => html`<label class="check"><input type="checkbox" name="member" value="${p.id}" ${inIt.has(p.id) ? "checked" : ""} /> ${p.name}</label>`) : html`<p class="muted">Nobody to add yet. <a href="/admin/people/invite">Invite someone</a></p>`}
                    </fieldset>
                    ${roleChecks(editing?.roles ?? [])}
                    <p class="muted">People keep their own roles too, and can be in several groups.</p>
</div>
${accessPreview("What everyone in it can do", { roles: editing?.roles ?? [] })}
<div class="actions"><button class="primary">${editing ? "Save changes" : "Make group"}</button><a class="button quiet" href="/admin/groups">Cancel</a></div>
</form>
                  ${editing ? html`<section class="card"><h2>Delete this group</h2><p class="muted">The people in it lose the roles it gives them, and keep their own.</p>${button(c, `/admin/groups/delete?id=${encodeURIComponent(editing.id)}`, "Delete group", "danger", `Delete the group ${editing.name}? The people in it lose the roles it gives them.`)}</section>` : ""}`
                : html`<section class="card"><p>Only the owner can change a group of admins.</p></section>`
            }`
          : html`<div class="page-head"><div><h1>Groups</h1>
              <p class="lede">Give people who do the same work the same roles. Change the group, and everyone in it changes with it.</p></div>
              <a class="button primary" href="/admin/groups?new">Make a group</a></div>
            ${
              groups.length
                ? html`<section class="card"><ul class="rows">${groups.map(
                    (g) => html`<li><a href="/admin/groups?edit=${encodeURIComponent(g.id)}">
                      <span class="grow"><span><strong>${g.name}</strong> ${g.roles.map((r) => html`<span class="badge">${roleName(r)}</span> `)}</span>
                        <span class="muted">${g.members.length ? g.members.map((m) => m.name).join(", ") : "Nobody yet"}</span></span></a></li>`,
                  )}</ul></section>`
                : html`<section class="card empty"><p><strong>No groups yet.</strong></p><p class="muted">With only a few people, giving each one a role is simpler. Groups help once several people do the same work.</p></section>`
            }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/groups/save", (c) => {
    const body = formData(c);
    try {
      broker.saveGroup(me(), {
        ...(body.id ? { id: String(body.id) } : {}),
        name: String(body.name ?? ""),
        description: String(body.description ?? ""),
        roles: listOf(body.role) as Role[],
        members: listOf(body.member),
      });
      return c.redirect("/admin/groups?done=updated");
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/groups/delete", (c) => {
    try {
      broker.deleteGroup(me(), c.req.query("id") ?? "");
      return c.redirect("/admin/groups?done=removed");
    } catch (err) {
      return fail(c, err);
    }
  });

  const accessState = (p: { endsAt: string | null; stopped: "paused" | "ended" | null }) =>
    p.stopped === "paused"
      ? html`<span class="badge low">Paused</span>`
      : p.stopped === "ended"
        ? html`<span class="badge low">Access ended ${shortDate(p.endsAt ?? "")}</span>`
        : p.endsAt
          ? html`<span class="badge">Until ${shortDate(p.endsAt)}</span>`
          : "";

  app.get("/admin/review", (c) => {
    try {
      const { people, quietDays, last } = broker.accessReview(me());
      const soon = new Date(now() + 30 * 86_400_000).toISOString();
      const closed = people.filter((p) => p.stopped);
      const open = people.filter((p) => !p.stopped);
      const look = open.filter((p) => p.quiet || (p.endsAt && p.endsAt < soon) || !p.role);
      const rest = open.filter((p) => !look.includes(p));
      const claude = broker.principal({
        id: options.agentId,
        kind: "agent",
        name: "Claude (desktop app)",
      });
      const publishes = (claude.grants ?? [])
        .filter((g) => g.startsWith("content:publish:"))
        .map((g) => plural(g.slice("content:publish:".length)).toLowerCase());
      const line = (p: (typeof people)[number]) => html`<li>
        <div><strong><a href="/admin/people/${p.id}">${p.name}</a></strong>${p.id === me().id ? " (you)" : ""} ${badgesOf(p)}
          <div class="muted">${p.lastActiveAt ? `Last active ${shortDate(p.lastActiveAt).replace("Today", "today")}` : `No sign of them in the last ${broker.keepActivityDays} days`}${p.quiet ? ". Do they still need this?" : ""}</div></div>
        ${
          p.id === me().id || p.role === "owner" || (p.role === "admin" && me().role !== "owner")
            ? ""
            : html`<div class="row-actions"><a class="button" href="/admin/people/${p.id}/access">Change access</a></div>`
        }
      </li>`;
      const list = (title: string, help: string, who: typeof people) =>
        who.length
          ? html`<section class="card"><h2>${title}</h2><p class="muted">${help}</p><ul class="list people">${who.map(line)}</ul></section>`
          : "";
      return page(
        c,
        "Access review",
        html`<div class="page-head"><div><h1>Who still needs access?</h1>
            <p class="lede">Go through this every few months. People change jobs, and an account nobody uses is one nobody notices being misused.</p></div></div>
          <p>${last ? html`Last reviewed <strong>${shortDate(last.at)}</strong> by ${who(last.by)}.` : `Not reviewed in the last ${broker.keepActivityDays} days.`}</p>
          ${list("Worth a look", `Not active for ${quietDays} days, ending within 30 days, or without a role.`, look)}
          ${list("Everyone else with access", "Is each role still the right one?", rest)}
          ${list("Can't get in now", "Paused, or past their last day. Remove anyone who isn't coming back on the People page.", closed)}
          <section class="card"><h2>Claude</h2>
            <p>${claude.paused ? "Paused." : `${claude.limits?.length ? "Limited to the roles you chose" : "Can read your content and write drafts"}. ${publishes.length ? `Can publish ${publishes.join(", ")} without asking.` : "Can't publish."}`} <a href="/admin/claude">Change what Claude can do</a></p></section>
          <form method="post" action="/admin/review">${hidden(c)}<button class="primary">I've checked everyone</button>
            <p class="muted">This notes today's date in the activity log.</p></form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/review", (c) => {
    try {
      broker.recordAccessReview(me());
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/review", 303);
  });

  // The address is used for this one message and not kept.
  interface Mailed {
    to: string;
    problem: string | null;
  }
  const mailTo = (body: Record<string, unknown>) => {
    const to = typeof body.email === "string" && mailOn() ? body.email.trim() : "";
    if (to && !isMailAddress(to)) throw new ContentFlurryError("CF-MAIL003", {});
    return to;
  };
  const mailLink = async (c: Context, to: string, token: string, existing: boolean) => {
    if (!to || !options.sendMail) return undefined;
    const site = siteName(c);
    const problem = await options.sendMail({
      to,
      subject: existing ? `Sign in to ${site}` : `You're invited to work on ${site}`,
      paragraphs: [
        existing
          ? `${me().name} made you a new link to sign in to ${site}. Once you're in, add a passkey so you won't need a link next time.`
          : `${me().name} invited you to work on ${site}. The link shows what you'll be able to do before you join.`,
        "It works once, within 7 days. Don't forward it: whoever opens it first gets in. If you weren't expecting this, you can ignore it.",
      ],
      link: {
        label: existing ? "Sign in" : "See the invite",
        url: `${originOf(c)}/admin/invite/${token}`,
      },
    });
    return { to, problem };
  };
  // A new link is shown in the response to the form, never in an address, so it isn't kept in the
  // browser's history.
  const freshLink = (c: Context, token: string, name: string, mailed?: Mailed) =>
    mailed && mailed.problem === null
      ? html`<section class="card fresh-link" role="status"><h2>We emailed the link to ${mailed.to}</h2>
      <p>If it doesn't arrive in a few minutes, ask them to look in their spam folder, or send it yourself:</p>
      <p class="copy-row"><input readonly class="mono" value="${originOf(c)}/admin/invite/${token}" aria-label="Copy this link to send it yourself" /><button type="button" data-copy hidden>Copy link</button></p>
      <p class="muted">The link isn't shown again. It works once, within 7 days. We didn't keep the address.</p></section>`
      : html`<section class="card fresh-link">${mailed ? html`<p class="warning" role="alert"><strong>The email didn't go out.</strong> ${mailed.problem}. The link below still works.</p>` : ""}<h2>Send this link to ${name}</h2>
      <p class="copy-row"><input readonly class="mono" value="${originOf(c)}/admin/invite/${token}" aria-label="Copy this link and send it" /><button type="button" class="primary" data-copy hidden>Copy link</button></p>
      <p class="muted">Copy this link now: it isn't shown again. It works once, within 7 days. Send it by a private message, not in public.</p></section>`;
  const badgesOf = (p: ReturnType<typeof broker.people>[number]) =>
    html`${p.roles.map((r) => html`<span class="badge">${roleName(r)}</span> `)}${p.groups.map((g) => html`<span class="badge">In ${g.name}</span> `)}${p.role ? "" : html`<span class="badge low">No role</span> `}${accessState(p)}`;
  const lastSeen = (at: string | null) =>
    at
      ? `Active ${shortDate(at).replace("Today", "today")}`
      : `Not seen in the last ${broker.keepActivityDays} days`;

  app.get("/admin/people", (c) => {
    try {
      const all = broker.accessReview(me()).people;
      const former = broker.formerPeople(me());
      const q = (c.req.query("q") ?? "").trim().slice(0, 100);
      const people = all.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
      const quiet = all.filter((p) => p.quiet && !p.stopped).length;
      const rows = (list: typeof all) =>
        html`<ul class="rows people-rows">${list.map(
          (
            p,
          ) => html`<li><a href="/admin/people/${p.id}"><span class="avatar" aria-hidden="true">${initials(p.name)}</span>
            <span class="grow"><strong>${p.name}${p.id === me().id ? " (you)" : ""}</strong><span>${badgesOf(p)}</span></span>
            <span class="muted seen">${lastSeen(p.lastActiveAt)}</span></a></li>`,
        )}</ul>`;
      const open = people.filter((p) => !p.stopped);
      const closed = people.filter((p) => p.stopped);
      return page(
        c,
        "People",
        html`<div class="page-head"><div><h1>People</h1>
            <p class="lede">Choose someone to see or change what they can do.</p></div>
            <a class="button primary" href="/admin/people/invite">Invite someone</a></div>
          ${quiet ? html`<p class="notice">${quiet === 1 ? "1 person hasn't" : `${quiet} people haven't`} been active for a while. <a href="/admin/review">Check who still needs access</a></p>` : ""}
          ${
            all.length > 8
              ? html`<form method="get" action="/admin/people" class="toolbar" data-instant><label class="search"><svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" name="q" value="${q}" placeholder="Find someone" aria-label="Find someone" /></label><button data-autosubmit-button>Search</button></form>`
              : ""
          }
          <div data-results>
            ${open.length ? html`<section class="card">${rows(open)}</section>` : html`<p class="muted">Nobody here matches “${q}”.</p>`}
            ${closed.length ? html`<section class="card"><h2>Can't get in now</h2>${rows(closed)}</section>` : ""}
          </div>
          ${
            former.length
              ? html`<details class="card removed"><summary><strong>Removed</strong> <span class="muted">${countOf(former.length, "person", "people")}</span></summary>
                <p class="muted">They can't sign in, but their name is still on their work and in the activity log until you erase it.</p>
                <ul class="list people">${former.map(
                  (
                    p,
                  ) => html`<li><div><strong>${p.name}</strong><div class="muted">Removed ${shortDate(p.removedAt).replace("Today", "today")}</div></div>
                    <div class="row-actions">${button(c, `/admin/people/${p.id}/data`, "Download their data")}
                      <a class="button" href="/admin/people/${p.id}/erase">Erase their data</a></div></li>`,
                )}</ul>
              </details>`
              : ""
          }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/people/invite", (c) => {
    try {
      const start = { roles: ["editor"] as Role[], groups: [] };
      return page(
        c,
        "Invite someone",
        html`<p class="crumb"><a href="/admin/people">← People</a></p>
        <div class="page-head"><div><h1>Invite someone</h1>
          <p class="lede">${mailOn() ? "We can email them a link, or you can send it yourself." : "You get a link to send them. Nothing is emailed."}</p></div></div>
        <form method="post" action="/admin/people/invite" class="access-form with-preview" data-access-form><div class="card">
            ${hidden(c)}
            <label>Who is it for? <input name="name" required maxlength="100" placeholder="A username, name or email" /></label>
            ${
              mailOn()
                ? html`<label class="spaced">Email the link to <input name="email" type="email" maxlength="254" autocomplete="off" placeholder="Leave empty to send it yourself" aria-describedby="invite-email" /></label><p class="muted" id="invite-email">Used for this one message and not kept.</p>`
                : ""
            }
            ${accessFields(start)}
            ${endField(null)}
</div>
${accessPreview("What they'll be able to do", start)}
<div class="actions"><button class="primary">${mailOn() ? "Invite" : "Make invite link"}</button><a class="button quiet" href="/admin/people">Cancel</a></div>
</form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/people/:id", (c) => personPage(c, c.req.param("id")));
  // Everything about one person: what they can do, how they sign in, and stopping them.
  function personPage(c: Context, id: string, fresh?: string, mailed?: Mailed) {
    try {
      const person = broker.accessReview(me()).people.find((p) => p.id === id);
      if (!person) return c.notFound();
      const self = id === me().id;
      const isOwner = me().role === "owner";
      const locked = !self && (person.role === "owner" || (person.role === "admin" && !isOwner));
      const fixed = self || locked || person.role === "owner";
      const keys = broker.passkeys(me(), id).length;
      const groupRoles = broker
        .groups(me())
        .filter((g) => person.groups.some((x) => x.id === g.id));
      // Where their access comes from, once there's more than one place.
      const sources = [
        ...person.roles.map((r) => roleName(r)),
        ...groupRoles.map(
          (g) => `the group ${g.name}, which gives ${andList(g.roles.map(roleName))}`,
        ),
      ];
      const devices = [...Map.groupBy(person.sessions, (s) => s.device || "A browser")];
      return page(
        c,
        person.name,
        html`<p class="crumb"><a href="/admin/people">← People</a></p>
        ${fresh ? freshLink(c, fresh, person.name, mailed) : ""}
        <div class="page-head person-head"><span class="avatar big" aria-hidden="true">${initials(person.name)}</span>
          <div class="grow"><h1>${person.name}${self ? " (you)" : ""}</h1>
            <p class="lede">${badgesOf(person)} ${lastSeen(person.lastActiveAt)}</p></div></div>
        ${
          person.stopped
            ? html`<p class="warning" role="status"><strong>${person.stopped === "paused" ? "Paused." : "Their access has ended."}</strong> They can't sign in. ${person.stopped === "paused" ? "Let them back in below, and they get this access again." : "Choose a later last day to let them back in."}</p>`
            : ""
        }
        <section class="card">
          <div class="card-head"><h2>What they can do</h2>
            <div class="row-actions">${self ? "" : html`<a class="button" href="${addressOf(`person:${id}`)}">Check one item</a>`}
              ${fixed ? "" : html`<a class="button primary" href="/admin/people/${id}/access">Change access</a>`}</div></div>
          ${accessTable(broker.accessSummary(me(), { roles: person.roles, groups: person.groups.map((g) => g.id) }))}
          ${sources.length > 1 ? html`<p class="muted">Added together from ${andList(sources)}.</p>` : ""}
          ${locked ? html`<p class="muted">${person.role === "owner" ? "The owner's access can't be changed." : "Only the owner can change an admin."}</p>` : ""}
        </section>
        <section class="card">
          <h2>Signing in</h2>
          ${
            devices.length
              ? html`<ul class="devices">${devices.map(([device, list]) => {
                  const latest = list.reduce((a, b) => (a.lastSeenAt > b.lastSeenAt ? a : b));
                  return html`<li>${device}${list.length > 1 ? ` (${list.length} sign-ins)` : ""} <span class="muted">last active ${shortDate(latest.lastSeenAt).replace("Today", "today")}</span></li>`;
                })}</ul>`
              : html`<p>Not signed in anywhere.</p>`
          }
          <p class="muted">${keys ? `They have ${countOf(keys, "passkey")}.` : "No passkey yet: they sign in with a link."} ${self ? html`<a href="/admin/account">Your account and passkeys</a>` : ""}</p>
          ${
            locked
              ? ""
              : html`<div class="row-actions">
                  ${self ? "" : button(c, `/admin/people/${id}/link`, "New sign-in link")}
                  ${person.sessions.length ? button(c, `/admin/people/${id}/signout`, "Sign out everywhere") : ""}</div>
                ${
                  self || !mailOn()
                    ? ""
                    : html`<form method="post" action="/admin/people/${id}/link" class="mail-link">${hidden(c)}<label>Or email them a new link <input name="email" type="email" required maxlength="254" autocomplete="off" placeholder="Their email address" value="${isMailAddress(person.name) ? person.name : ""}" /></label><button>Email it</button></form>`
                }
                ${self ? "" : html`<p class="muted">If they lost their passkey, make sure it's really them before you send a new link${mailOn() ? ", and that the address is theirs. It isn't kept" : ""}.</p>`}`
          }
        </section>
        ${
          locked
            ? ""
            : html`<section class="card">
              <h2>${fixed ? "Their data" : "Pause or remove"}</h2>
              <ul class="choices-list">
                ${
                  fixed
                    ? ""
                    : person.stopped === "paused"
                      ? html`<li><div><strong>Let them back in</strong><span class="muted">They get the same access as before and sign in again.</span></div>${button(c, `/admin/people/${id}/unpause`, "Let them back in")}</li>`
                      : html`<li><div><strong>Pause</strong><span class="muted">Signs them out now and keeps them out until you let them back in. Their roles and work stay.</span></div>${button(c, `/admin/people/${id}/pause`, "Pause", "", "Pause this person? They're signed out now and can't sign in until you let them back in. Their roles and work stay.")}</li>`
                }
                <li><div><strong>${self ? "Download your data" : "Download their data"}</strong><span class="muted">A file with everything this site keeps about ${self ? "you" : "them"}.</span></div>${button(c, `/admin/people/${id}/data`, "Download")}</li>
                ${fixed ? "" : html`<li><div><strong>Remove</strong><span class="muted">They can't sign in again. What they wrote stays.</span></div>${button(c, `/admin/people/${id}/remove`, "Remove", "danger", "Remove this person? They're signed out and can't sign in again. What they wrote stays.")}</li>`}
              </ul></section>`
        }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  }

  app.post("/admin/people/invite", async (c) => {
    const body = formData(c);
    try {
      const to = mailTo(body);
      const token = broker.createInvite(me(), {
        name: typeof body.name === "string" ? body.name : "",
        ...accessFrom(body),
      });
      const name = typeof body.name === "string" ? body.name.trim() : "them";
      const mailed = await mailLink(c, to, token, false);
      return page(
        c,
        "Invite ready",
        html`<p class="crumb"><a href="/admin/people">← People</a></p>
          <h1>${mailed && !mailed.problem ? "Invite sent" : "Invite ready"}</h1>
          ${freshLink(c, token, name, mailed)}
          <p class="muted">${name} appears under People once they open it.</p>
          <div class="row-actions"><a class="button" href="/admin/people/invite">Invite someone else</a><a class="button quiet" href="/admin/people">Done</a></div>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // Downloads are POSTs, so another site can't start one with a link.
  const sendData = (c: Context, id: string) => {
    try {
      const data = broker.exportPerson(me(), id);
      return c.body(`${JSON.stringify(data, null, 2)}\n`, 200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="personal-data-${data.exportedAt.slice(0, 10)}.json"`,
        "Cache-Control": "no-store",
      });
    } catch (err) {
      return fail(c, err);
    }
  };
  app.post("/admin/account/data", (c) => sendData(c, me().id));
  app.post("/admin/people/:id/data", (c) => sendData(c, c.req.param("id")));

  app.get("/admin/people/:id/erase", (c) => {
    const id = c.req.param("id");
    try {
      const person = broker.formerPeople(me()).find((p) => p.id === id);
      if (!person) return c.notFound();
      const work = broker.personWork(me(), id);
      const state = (d: (typeof work.documents)[number]) =>
        d.trashed ? "In the trash" : d.live ? "Live" : "Draft";
      return page(
        c,
        "Erase a person",
        html`<p class="crumb"><a href="/admin/people">← People</a></p>
          <h1>Erase ${person.name}</h1>
          <form method="post" action="/admin/people/${id}/erase" class="card">
            ${hidden(c)}
            <p>Their name, passkeys, sign-ins and addresses are deleted. The activity log keeps what happened, under a name like “Former member 1”.</p>
            <fieldset class="checks">
              <legend>What happens to their work?</legend>
              <label class="check"><input type="radio" name="choice" value="asked" required /> They asked for it to be deleted, and it's theirs to remove</label>
              <label class="check"><input type="radio" name="choice" value="agreed" /> They're happy for it to stay</label>
              <label class="check"><input type="radio" name="choice" value="rights" /> It stays, because the site holds the rights to it</label>
            </fieldset>
            ${
              work.documents.length
                ? html`<fieldset class="checks erase-items">
                    <legend>Delete these</legend>
                    <p class="muted">Untick anything that isn't theirs to remove.</p>
                    ${work.documents.map((d) => html`<label class="check"><input type="checkbox" name="delete" value="${d.id}" checked /> <span>${d.title} <span class="muted">${label(d.type)}, ${state(d).toLowerCase()}</span></span></label>`)}
                  </fieldset>`
                : html`<p class="muted">They haven't written anything here.</p>`
            }
            ${work.images ? html`<p class="muted">They uploaded ${work.images} image${work.images === 1 ? "" : "s"}. With the first choice, the ones nothing else uses are deleted too.</p>` : ""}
            <p class="muted"><strong>Not covered:</strong> their name where someone typed it into a page, such as a byline or an author's page under Content, and backups made before today. Edit those pages yourself. Old automatic backups are removed over about five weeks; delete ones you made by hand. Restoring an older backup erases them again.</p>
            <label class="check"><input type="checkbox" name="confirm" value="yes" required /> I understand this can't be undone</label>
            <p><button class="danger">Erase for good</button></p>
          </form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/people/:id/erase", (c) => {
    const body = formData(c);
    const id = c.req.param("id");
    if (body.confirm !== "yes") return c.redirect(`/admin/people/${id}/erase`, 303);
    try {
      broker.erasePerson(me(), id, {
        choice: String(body.choice) as EraseChoice,
        deleteDocuments: [body.delete ?? []].flat().map(String),
      });
      return c.redirect("/admin/people?done=person-erased", 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/people/:id/:action", async (c) => {
    const id = c.req.param("id");
    const body = formData(c);
    try {
      switch (c.req.param("action")) {
        case "role":
          broker.setAccess(me(), id, accessFrom(body));
          break;
        case "link": {
          const person = broker.people(me()).find((p) => p.id === id);
          const to = mailTo(body);
          const token = broker.createInvite(me(), { name: person?.name ?? "", principalId: id });
          return personPage(c, id, token, await mailLink(c, to, token, true));
        }
        case "signout":
          broker.signOutEverywhere(me(), id);
          if (id === me().id) deleteCookie(c, sessionCookie, { path: "/" });
          break;
        case "pause":
        case "unpause":
          broker.pausePerson(me(), id, c.req.param("action") === "pause");
          break;
        case "remove":
          broker.removePerson(me(), id);
          break;
        default:
          return c.notFound();
      }
      const action = c.req.param("action");
      if (action === "remove") return c.redirect("/admin/people?done=removed", 303);
      const done = { role: "role", pause: "paused", unpause: "unpaused", signout: "signedout" }[
        action
      ];
      return c.redirect(`/admin/people/${id}${done ? `?done=${done}` : ""}`, 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  if (options.sendMail) {
    const tools = {
      broker,
      me,
      now,
      page,
      hidden,
      button,
      fail,
      formData: (c: Context) => formData(c) ?? {},
      shortDate,
      localTime,
      originOf,
    };
    memberRoutes(app, tools);
    commentRoutes(app, {
      ...tools,
      plural,
      themeShows: () => options.site?.showsComments?.() ?? true,
      siteName: () => siteTitle() || "This site",
    });
  }

  app.post("/admin/logout", (c) => {
    broker.endSession(getCookie(c, sessionCookie) ?? "", from(c));
    deleteCookie(c, sessionCookie, { path: "/" });
    return c.redirect("/admin");
  });

  // The name to show for whoever did something: "You" is whoever is looking, not always the owner.
  function who(id: string): string {
    if (id === me().id) return "You";
    if (id.startsWith("agent:") && !id.startsWith(keyIdPrefix)) return "Claude";
    if (id.startsWith("system:")) return "ContentFlurry";
    if (id.startsWith(memberPrefix)) return "A member";
    return broker.authorName(me(), id);
  }

  // The author chosen on an item, or else whoever made it (the same rule as broker.authors).
  function authorOf(d: Doc): string {
    const f = broker.types[d.type]?.fields.author;
    const chosen = f?.kind === "reference" && !f.many ? d.data.author : null;
    return typeof chosen === "string" ? chosen : d.createdBy;
  }

  function row(d: Doc, scheduled?: boolean, n?: number, filed: Html[] = []): Html {
    const title = String(d.data.title ?? d.data.name ?? "(untitled)");
    const by = who(authorOf(d));
    return html`<tr ${n ? html`id="n${n}"` : ""}>
      <td class="pick"><input type="checkbox" name="ids" value="${d.id}" aria-label="Select ${title}" /></td>
      <td class="title"><a href="/admin/edit/${d.id}">${title}</a>${d.slug ? html`<span class="muted">${d.slug}</span>` : ""}</td>
      <td>${scheduled ? html`<span class="badge scheduled">Scheduled</span>` : html`<span class="badge ${d.status}">${statusLabel(d.status)}</span>`}${d.audience === "members" ? html` <span class="badge">Members</span>` : ""}</td>
      <td class="${by === "Claude" ? "by-claude" : "muted"}">${by}</td>
      ${filed}
      <td class="muted nowrap"><time datetime="${d.updatedAt}" title="${localTime(d.updatedAt)}">${shortDate(d.updatedAt)}</time></td>
    </tr>`;
  }

  // The side panel groups a post's settings by what they are for, so writing stays in the main
  // column and the rest is found in one predictable place.
  type SideGroup = "summary" | "organize" | "address";
  const sideGroup = (name: string, f: FieldDef): SideGroup | null => {
    if (f.kind === "richText" || name === "title" || name === "name") return null;
    if (f.kind === "media" || /excerpt|summary|description|subtitle/i.test(name)) return "summary";
    if (
      f.kind === "slug" ||
      f.kind === "datetime" ||
      f.kind === "url" ||
      /seo|canonical/i.test(name)
    )
      return "address";
    return "organize";
  };
  const sideGroups: [SideGroup, string, boolean][] = [
    ["summary", "Summary", true],
    ["organize", "Organize", true],
    ["address", "Address and date", false],
  ];

  function editor(c: Context, type: string, def: TypeDef, doc: Doc | null, visual: boolean): Html {
    const history = doc ? broker.history(me(), doc.id) : [];
    const schedule = doc ? broker.scheduleOf(me(), doc.id) : null;
    const live = doc?.publishedVersionId ? broker.get(me(), doc.id) : null;
    const access = broker.fieldAccess(me(), doc ? { id: doc.id } : { type });
    const previewUrl =
      doc && access.read === "all"
        ? previewPath(secret, doc.id, me().id, now() + 86_400_000)
        : null;
    // Writing fields stay in the main column; settings such as the address, dates, categories and
    // the cover go in a Details panel beside it. Design and menus keep their own single column.
    const settings = type === "design" ? declaredOptions() : {};
    const fields =
      type === "design"
        ? Object.entries(def.fields).filter(([n]) => n === "options")
        : Object.entries(def.fields).filter(([n]) => covers(access.read, n));
    const render = ([name, field]: [string, FieldDef]) =>
      !covers(access.edit, name)
        ? fieldShown(name, field, doc?.data[name])
        : type === "design" && name === "options"
          ? settingsPicker(settings, themeSettingsFor(doc?.data, currentThemeId()))
          : type === "navigation" && name === "items"
            ? menuInput(doc?.data[name])
            : fieldInput(name, field, doc?.data[name], visual, split);
    // The Write / Details / Publish tabs are for things you write: a type with a body to fill in.
    // Settings, menus and the design form stay one plain form.
    const split = Object.values(def.fields).some((f) => f.kind === "richText");
    const groupOf = ([n, f]: [string, FieldDef]) => (split ? sideGroup(n, f) : null);
    const title =
      type === "design"
        ? `Customize ${currentThemeName()}`
        : type === "site"
          ? "Site settings"
          : doc
            ? String(doc.data.title ?? doc.data.name ?? label(type))
            : `New ${singular(type).toLowerCase()}`;
    const back =
      type === "design"
        ? { href: "/admin/theme", label: "Theme" }
        : def.kind === "collection"
          ? { href: `/admin/content/${type}`, label: plural(type) }
          : null;
    if (split)
      return writer(c, type, def, doc, visual, {
        history,
        schedule,
        live,
        previewUrl,
        back,
        access,
      });
    return html`<div class="edit-head">
        <div>
          ${back ? html`<a class="back" href="${back.href}">← ${back.label}</a>` : ""}
          <h1>${title}</h1>
          ${
            doc
              ? html`<p class="meta">${schedule ? html`<span class="badge scheduled">Scheduled</span>` : html`<span class="badge ${doc.status}">${statusLabel(doc.status)}</span>`}
                <span>Last saved ${when(doc.updatedAt)} by ${who(history.find((v) => v.current)?.createdBy ?? doc.createdBy)}</span></p>`
              : ""
          }
        </div>
        <div class="head-actions">
          ${doc && previewUrl ? html`<a class="button" href="/admin/preview/${doc.id}">Preview</a>` : ""}
          ${live?.slug && def.route ? html`<a class="button" href="${def.route.replace(":slug", live.slug)}" target="_blank" rel="noopener">View live</a>` : ""}
        </div>
      </div>
      <div class="${split ? "editor" : type === "design" && options.site ? "grid design-grid" : "grid"}">
        <form method="post" action="/admin/save/${type}" id="doc-form" class="${split ? "doc-form" : "card"}" ${type === "design" && options.site ? "data-live-preview" : ""}>
          ${hidden(c)}
          <input type="hidden" name="_id" value="${doc?.id ?? ""}" />
          <input type="hidden" name="_version" value="${doc?.versionId ?? ""}" />
          ${
            split
              ? html`<div class="card main-fields">${fields.filter((e) => !groupOf(e)).map(render)}</div>
                ${
                  fields.some(groupOf)
                    ? html`<div class="side-fields">${sideGroups.map(([g, heading, open]) => {
                        const mine = fields.filter((e) => groupOf(e) === g);
                        return mine.length
                          ? html`<details class="card side-group" ${open ? "open" : ""}><summary>${heading}</summary>${mine.map(render)}</details>`
                          : "";
                      })}</div>`
                    : ""
                }`
              : html`${grouped(fields).map(([heading, mine]) => html`${heading ? html`<h2 class="field-group">${heading}</h2>` : ""}${mine.map(render)}`)}${shareField(type, doc)}${limitedNote(type, def, access)}`
          }
          <div class="actions ${split ? "card form-actions" : ""}" ${type === "design" && !Object.keys(settings).length ? "hidden" : ""}>
            ${type === "design" && options.site ? html`<button formaction="/admin/design/preview" formmethod="get" formtarget="design-preview" formnovalidate class="apply">Preview changes</button>` : ""}
            <button name="_then" value="save">Save draft</button>
            ${broker.may(me(), "publish", doc ? { id: doc.id } : { type }) ? html`<button name="_then" value="publish" class="primary">Save and publish</button>` : ""}
            ${type === "design" ? html`<button name="_reset" value="1" formnovalidate class="quiet" data-confirm="Go back to this theme's default settings? You can still restore the old ones from the history." data-confirm-action="Reset to defaults">Reset to defaults</button>` : ""}
          </div>
        </form>
        
        ${type === "design" ? designPanel(doc) : ""}
        ${
          doc
            ? html`<aside class="card status-panel">
              <h2>Publishing</h2>
              <div class="stack">
                ${doc.draftVersionId && broker.may(me(), "publish", doc) ? button(c, `/admin/publish/${doc.id}`, "Publish draft", "primary") : ""}
                ${
                  schedule
                    ? html`<p>Publishes on its own at <strong>${localTime(schedule.publishAt)}</strong>, including your save from <strong>${localTime(history.find((v) => v.id === schedule.versionId)?.createdAt ?? schedule.publishAt)}</strong>. Saving again updates what goes live. If Claude changes it, the schedule is cancelled.</p>
                      ${broker.may(me(), "publish", doc) ? button(c, `/admin/unschedule/${doc.id}`, "Cancel scheduled publish") : ""}`
                    : doc.draftVersionId && broker.may(me(), "publish", doc)
                      ? html`<form method="post" action="/admin/schedule/${doc.id}" class="schedule">
                          ${hidden(c)}
                          <label>Publish later <input type="datetime-local" name="publish_at" required /></label>
                          <button>Schedule</button>
                        </form>`
                      : ""
                }
                ${doc.draftVersionId && doc.publishedVersionId ? button(c, `/admin/discard/${doc.id}`, "Discard changes", "", "Throw away the changes you haven't published? The live page stays as it is.") : ""}
                ${doc.publishedVersionId && broker.may(me(), "publish", doc) ? button(c, `/admin/unpublish/${doc.id}`, "Unpublish") : ""}
                ${broker.may(me(), "delete", doc) ? button(c, `/admin/trash/${doc.id}`, "Move to trash", "danger", "Move this to the trash? It comes off the site. You can bring it back from Content, Trash for 30 days.") : ""}
              </div>
              ${manages() ? html`<p><a href="/admin/access?item=${doc.id}">Check who can work on this</a></p>` : ""}
              <details class="history-group"><summary>History (${history.length})</summary>
              <ol class="history">
                ${history.map(
                  (v) => html`<li>
                    <span>${v.message ?? "Saved"}${v.published ? html` <span class="badge published">live</span>` : ""}${v.current ? html` <span class="badge draft">current</span>` : ""}</span>
                    <span class="muted">${who(v.createdBy)} · ${when(v.createdAt)}</span>
                    ${v.current ? "" : html`<a class="button small" href="/admin/versions/${doc.id}?from=${v.id}">Compare with current</a>`}
                    ${v.current ? "" : button(c, `/admin/restore/${doc.id}/${v.id}`, "Restore as draft")}
                  </li>`,
                )}
              </ol></details>
            </aside>`
            : ""
        }
      </div>`;
  }

  // The edit page has three tabs: Write (title and text), Details (address, summary, organizing)
  // and Publish. Radio buttons switch them, so no script is needed; one form holds all three, so
  // one save keeps everything, and the Publish tab's actions post that form to their own address.
  function writer(
    c: Context,
    type: string,
    def: TypeDef,
    doc: Doc | null,
    visual: boolean,
    ctx: {
      history: ReturnType<typeof broker.history>;
      schedule: ReturnType<typeof broker.scheduleOf>;
      live: Doc | null;
      previewUrl: string | null;
      back: { href: string; label: string } | null;
      access: ReturnType<typeof broker.fieldAccess>;
    },
  ): Html {
    const { history, schedule, live, previewUrl, back, access } = ctx;
    const sharing = shareField(type, doc);
    const mayPublish = broker.may(me(), "publish", doc ? { id: doc.id } : { type });
    const fields = Object.entries(def.fields).filter(([n]) => covers(access.read, n));
    const value = (n: string) => doc?.data[n];
    const titleName = def.title ?? (def.fields.title ? "title" : def.fields.name ? "name" : null);
    const isSummary = (n: string, f: FieldDef) =>
      f.kind === "text" &&
      !f.group &&
      n !== titleName &&
      /excerpt|summary|description|subtitle/i.test(n);
    const inWriting = ([n, f]: [string, FieldDef]) =>
      n === titleName || f.kind === "richText" || isSummary(n, f);
    const own = grouped(fields).filter(([heading]) => heading);
    const rest = fields.filter((e) => !inWriting(e) && !e[1].group);
    const urlFields = rest.filter(([, f]) => f.kind === "slug" || f.kind === "url");
    const dateFields = rest.filter(([, f]) => f.kind === "datetime");
    const mediaFields = rest.filter(([, f]) => f.kind === "media");
    const otherFields = rest.filter(
      (e) => !urlFields.includes(e) && !dateFields.includes(e) && !mediaFields.includes(e),
    );
    const field = ([n, f]: [string, FieldDef]) =>
      covers(access.edit, n)
        ? fieldInput(n, f, value(n), visual, true)
        : fieldShown(n, f, value(n));
    const slug = typeof value("slug") === "string" ? String(value("slug")) : "";
    const path = def.route && slug ? def.route.replace(":slug", slug) : null;
    const act = (action: string, text: string, kind = "", confirm = "") =>
      html`<button formaction="${action}" formnovalidate class="${kind}" ${confirm ? html`data-confirm="${confirm}"` : ""}>${text}</button>`;
    const section = (heading: string, body: unknown) =>
      html`<section class="settings-section"><h3>${heading}</h3>${body}</section>`;
    const audience = def.route ? audienceChoice(doc, mayPublish, act) : "";
    const titleField = titleName ? def.fields[titleName] : undefined;
    const tab = (id: string, checked = false) =>
      html`<input type="radio" name="_tab" id="tab-${id}" class="tab-radio" ${checked ? "checked" : ""} />`;
    return html`<form method="post" action="/admin/save/${type}" id="doc-form" class="writer" novalidate>
      ${hidden(c)}
      <input type="hidden" name="_id" value="${doc?.id ?? ""}" />
      <input type="hidden" name="_version" value="${doc?.versionId ?? ""}" />
      ${tab("write", true)}${tab("details")}${tab("publish")}
      <div class="writer-bar"><div class="writer-bar-inner">
        ${back ? html`<a class="back" href="${back.href}">← ${back.label}</a>` : ""}
        <nav class="writer-tabs" aria-label="Edit sections">
          <label for="tab-write">Write</label>
          <label for="tab-details">Details</label>
          <label for="tab-publish">Publish${schedule ? html` <span class="badge scheduled">Scheduled</span>` : doc ? html` <span class="badge ${doc.status}" data-doc-status>${statusLabel(doc.status)}</span>` : ""}</label>
        </nav>
        <span class="writer-actions">
          <span class="autosave-status muted" data-autosave="/admin/autosave/${type}" role="status" aria-live="polite"></span>
          ${doc && previewUrl ? html`<a class="button" href="/admin/preview/${doc.id}">Preview</a>` : ""}
          <button name="_then" value="save">Save draft</button>
        </span>
      </div></div>
      <div class="pane pane-write">
        ${
          titleName && titleField && !covers(access.edit, titleName)
            ? html`<h1 class="title-input">${String(value(titleName) ?? "")}</h1>`
            : titleName && titleField
              ? html`<label class="sr-only" for="f-${titleName}">${titleField.label ?? label(titleName)}</label><textarea id="f-${titleName}" name="${titleName}" class="title-input" rows="1" placeholder="Title" ${titleField.required ? "required" : ""}>${String(value(titleName) ?? "")}</textarea>`
              : ""
        }
        ${fields.filter(([, f]) => f.kind === "richText").map(field)}
        ${limitedNote(type, def, access)}
      </div>
      <div class="pane pane-details">
        ${
          urlFields.length
            ? section(
                "Address",
                html`${urlFields.map(field)}${
                  path
                    ? html`<p class="url-line">${icon("View site")}${live ? html`<a href="${path}" target="_blank" rel="noopener">${path}</a>` : html`<span>${path}</span>`}</p>`
                    : ""
                }`,
              )
            : ""
        }
        ${
          fields.some(([n, f]) => isSummary(n, f)) || mediaFields.length
            ? section(
                "Summary",
                html`${fields
                  .filter(([n, f]) => isSummary(n, f))
                  .map(([n, f]) =>
                    !covers(access.edit, n)
                      ? fieldShown(n, f, value(n))
                      : html`<div class="field"><label for="f-${n}">${f.label ?? label(n)}</label><textarea id="f-${n}" name="${n}" class="excerpt-input" rows="3" placeholder="A sentence or two shown in lists, previews and search results">${String(value(n) ?? "")}</textarea></div>`,
                  )}${mediaFields.map(field)}`,
              )
            : ""
        }
        ${otherFields.length ? section("Organize", otherFields.map(field)) : ""}
        ${own.map(([heading, mine]) => section(heading, mine.map(field)))}
        ${sharing ? section("People", sharing) : ""}
      </div>
      <div class="pane pane-publish">
        ${/* Chosen before publishing, so it comes before the button that does. */ audience && !doc?.publishedVersionId ? section("Who can open it", audience) : ""}
        ${section("Worth a look", html`<div data-checks>${checksPanel(doc)}</div>`)}
        ${section(
          "Status",
          html`<p class="publish-state">${
            !doc
              ? "Not saved yet."
              : schedule
                ? html`Scheduled. Publishes on its own at <strong>${localTime(schedule.publishAt)}</strong>, including your save from <strong>${localTime(history.find((v) => v.id === schedule.versionId)?.createdAt ?? schedule.publishAt)}</strong>. Saving again updates what goes live. If Claude changes it, the schedule is cancelled.`
                : doc.publishedVersionId
                  ? doc.draftVersionId
                    ? "Live, with saved changes that aren't live yet."
                    : "Live. Everything saved is on the site."
                  : "Draft. Not on the site yet."
          }${doc ? html` <span class="muted">Last saved ${when(doc.updatedAt)} by ${who(history.find((v) => v.current)?.createdBy ?? doc.createdBy)}.</span>` : ""}</p>
          ${mayPublish ? html`<button name="_then" value="publish" class="primary big">${doc?.publishedVersionId ? "Save and update the live page" : "Save and publish now"}</button>` : html`<p class="muted">Your role can't publish this. Save your draft, and someone who can publish will take it from there.</p>`}`,
        )}
        ${audience && doc?.publishedVersionId ? section("Who can open it", audience) : ""}
        ${doc && mayPublish && options.sendMail && broker.comments.isOn(type) ? section("Comments", commentChoice(doc, act)) : ""}
        ${dateFields.length ? section("Publish date", dateFields.map(field)) : ""}
        ${
          doc
            ? html`${
                mayPublish
                  ? section(
                      "Publish later",
                      schedule
                        ? act(`/admin/unschedule/${doc.id}`, "Cancel scheduled publish")
                        : doc.draftVersionId
                          ? html`<div class="schedule-row"><label>Date and time <input type="datetime-local" name="publish_at" /></label>${act(`/admin/schedule/${doc.id}`, "Schedule")}</div>`
                          : html`<p class="muted">Save a change first, then you can schedule it.</p>`,
                    )
                  : ""
              }
              ${section(
                "More",
                html`<div class="stack">
                  ${manages() ? html`<a class="button" href="/admin/access?item=${doc.id}">Check who can work on this</a>` : ""}
                  ${doc.draftVersionId && doc.publishedVersionId ? act(`/admin/discard/${doc.id}`, "Discard unpublished changes", "", "Throw away the changes you haven't published? The live page stays as it is.") : ""}
                  ${doc.publishedVersionId && mayPublish ? act(`/admin/unpublish/${doc.id}`, "Unpublish") : ""}
                  ${broker.may(me(), "delete", { id: doc.id }) ? act(`/admin/trash/${doc.id}`, "Move to trash", "danger", "Move this to the trash? It comes off the site. You can bring it back from Content, Trash for 30 days.") : ""}
                </div>`,
              )}
              ${section(
                `History (${history.length})`,
                html`<ol class="history">
                  ${history.map(
                    (v) => html`<li>
                      <span>${v.message ?? "Saved"}${v.published ? html` <span class="badge published">live</span>` : ""}${v.current ? html` <span class="badge draft">current</span>` : ""}</span>
                      <span class="muted">${who(v.createdBy)} · ${when(v.createdAt)}</span>
                      ${v.current ? "" : html`<a class="button small" href="/admin/versions/${doc.id}?from=${v.id}">Compare with current</a>`}
                      ${v.current ? "" : act(`/admin/restore/${doc.id}/${v.id}`, "Restore as draft")}
                    </li>`,
                  )}
                </ol>`,
              )}`
            : ""
        }
      </div>
    </form>
    `;
  }

  // Advice before publishing. It never stops anyone. A picture can be described right here: the box
  // is part of the page's form, so saving puts what's typed on the picture.
  function checksPanel(doc: Doc | null): Html {
    if (!doc) return html`<p class="muted">Save once, and anything worth fixing shows here.</p>`;
    const access = broker.fieldAccess(me(), { id: doc.id });
    const checks = checkContent(broker, me(), doc, options.publicUrl).filter(
      (k) => !("field" in k) || covers(access.read, k.field),
    );
    const go = (tab: string, text: string) =>
      html`<label for="tab-${tab}" class="button small">${text}</label>`;
    const item = (title: unknown, text: unknown, act: unknown = "") =>
      html`<li><div class="grow"><strong>${title}</strong><span class="muted">${text}</span></div>${act}</li>`;
    const show = (k: ContentCheck): Html => {
      switch (k.what) {
        case "picture": {
          const id = `alt-${k.field}-${k.src}`;
          return html`<li class="check-picture"><img src="${k.src}" alt="" loading="lazy" /><div class="grow">
            <strong>This picture has no description</strong>
            <span class="muted">People who can't see it, and search engines, get nothing. If it's only decoration, leave it.</span>
            ${covers(access.edit, k.field) ? html`<label for="${id}">What does it show?</label><input id="${id}" name="_alt:${k.field}:${k.src}" maxlength="500" autocomplete="off" />` : ""}</div></li>`;
        }
        case "chosen-picture":
          return item(
            `The picture under ${broker.types[doc.type]?.fields[k.field]?.label ?? label(k.field)} has no description`,
            "People who can't see it, and search engines, get nothing.",
            html`<a class="button small" href="/admin/media/${k.media}" target="_blank">Describe it</a>`,
          );
        case "link":
          return item(
            html`“${k.text || k.href}” links to <span class="mono">${k.href}</span>`,
            k.leads === "draft"
              ? "That page isn't published yet, so visitors get “Page not found”. Publish it first."
              : "There's no such page on your site, so visitors get “Page not found”. Click the link in the text and choose Link to correct it.",
            go("write", "Go to the text"),
          );
        case "heading":
          return item(
            `The heading “${k.text || "(empty)"}” skips a level`,
            `It's level ${k.level}${k.after === 1 ? " and comes first" : ` right after level ${k.after}`}. People who use screen readers find their way by headings. Make it level ${k.after + 1}.`,
            go("write", "Go to the text"),
          );
        case "button":
          return item(
            k.text ? `The button “${k.text}” has no address` : "A button has no address",
            "Visitors don't see it until it goes somewhere. Click it in the text and fill in the address above.",
            go("write", "Go to the text"),
          );
        case "plugin":
          return item(
            `${pluginLabel(k.plugin)} isn't on`,
            "Visitors see nothing where you put it in the text. It shows there again when the plugin is on.",
            manages()
              ? html`<a class="button small" href="/admin/plugins" target="_blank">See the plugins</a>`
              : go("write", "Go to the text"),
          );
        case "long-title":
          return item(
            "The title is long",
            `It has ${k.length} letters, and search engines show about 60. You can give them a shorter one.`,
            go("details", "Add a search title"),
          );
        case "no-summary":
          return item(
            "There's no summary",
            "Lists and search results show the first lines of the text instead.",
            go("details", "Write one"),
          );
        case "no-cover":
          return item(
            "There's no cover picture",
            "When someone shares this page, the link shows without a picture.",
            go("details", "Choose one"),
          );
      }
    };
    const warnings = broker.publishWarnings(me(), doc.id);
    const unmet = broker.unmetRules(me(), doc.id);
    const must = checks.filter((k) => unmet.some((u) => u.rule === ruleOf(k)));
    // The same thing isn't said twice when there's already a place to fix it here.
    const alsoMust = unmet.filter((u) => !must.some((k) => ruleOf(k) === u.rule));
    const rest = checks.filter((k) => !must.includes(k));
    const first = rest.filter(gettingInTheWay);
    const others = rest.filter((k) => !gettingInTheWay(k));
    const stuck = must.length + alsoMust.length > 0;
    return html`${
      stuck
        ? html`<p><strong>Fix before publishing</strong></p><ul class="checks">${must.map(show)}${alsoMust.map((u) => item(u.fix, "Your site asks for this before publishing."))}</ul>`
        : ""
    }${
      first.length || warnings.length
        ? html`<ul class="checks">${first.map(show)}${warnings.flatMap((s) => s.reasons.map((r) => item(r, `The ${s.plugin} plugin suggests this.`)))}</ul>`
        : stuck
          ? ""
          : html`<p class="checks-fine">${icon("Check")} Nothing gets in your readers' way.</p>`
    }${others.length ? html`<details class="checks-more"><summary>${others.length === 1 ? "One more idea" : `${others.length} more ideas`}</summary><ul class="checks">${others.map(show)}</ul></details>` : ""}
    ${first.length || warnings.length || others.length || !stuck ? html`<p class="muted">${stuck ? "The rest are suggestions." : "These are suggestions. You can publish either way."}</p>` : ""}`;
  }

  // Whether this page takes comments, and a way to the ones it has.
  function commentChoice(
    doc: Doc,
    act: (action: string, text: string, kind?: string, confirm?: string) => Html,
  ): Html {
    const closed = broker.comments.isClosed(doc.id);
    const { counts } = broker.comments.list(me(), { on: doc.id, limit: 1 });
    const link = (show: string, text: string) =>
      html`<a href="/admin/comments?${new URLSearchParams({ show, on: doc.id })}">${text}</a>`;
    const n = (count: number) => `${count} comment${count === 1 ? "" : "s"}`;
    return html`<p>${closed ? html`<strong>Closed.</strong> Nobody can write a new one${counts.shown ? ", and those already here still show" : ""}.` : html`<strong>Open.</strong> Readers can write one once this is live.`}
        ${counts.shown ? html` ${link("shown", n(counts.shown))}.` : ""}${counts.waiting ? html` ${link("waiting", `${counts.waiting} waiting`)}.` : ""}</p>
      ${closed ? act(`/admin/comments-on/${doc.id}/open`, "Take comments again") : act(`/admin/comments-on/${doc.id}/close`, "Stop new comments")}`;
  }

  // Everyone or only members. Shown once the site has members, and for any page that's already private.
  function audienceChoice(
    doc: Doc | null,
    mayPublish: boolean,
    act: (action: string, text: string, kind?: string, confirm?: string) => Html,
  ): Html | "" {
    const on = broker.members.settings() !== null;
    const now = doc?.audience ?? "everyone";
    if (!on && now === "everyone") return "";
    const off = on
      ? ""
      : html`<p class="notice">Members are turned off, so visitors can't open this page at all. ${manages() ? html`<a href="/admin/members">Turn members on</a>` : "Ask an admin to turn members on."}</p>`;
    if (doc?.publishedVersionId)
      return html`${off}<p>${now === "members" ? html`<strong>Only members.</strong> Everyone else is asked to sign in. It's left out of lists, search, the sitemap and the feed.` : html`<strong>Everyone.</strong>`}</p>
        ${
          !mayPublish
            ? ""
            : now === "members"
              ? act(
                  `/admin/audience/${doc.id}/everyone`,
                  "Let everyone open it",
                  "",
                  "Let everyone open this page? What's live on it now can be seen by anyone at once, search engines included.",
                )
              : act(
                  `/admin/audience/${doc.id}/members`,
                  "Let only members open it",
                  "",
                  "Let only members open this page? It changes at once. Search engines and people who already saw it may still have a copy.",
                )
        }`;
    const choice = (value: string, title: string, text: string) =>
      html`<label class="check"><input type="radio" name="_audience" value="${value}" ${now === value ? "checked" : ""} /> <span><strong>${title}</strong> <span class="muted">${text}</span></span></label>`;
    return html`${off}<div role="radiogroup" aria-label="Who can open it">
        ${choice("everyone", "Everyone", "Anyone who visits the site.")}
        ${choice("members", "Only members", "Visitors are asked to sign in first.")}
      </div>
      <input type="hidden" name="_audience_was" value="${now}" />`;
  }

  // "Shared with": one or more people, on every content type. Left out for someone who can't share it.
  function shareField(type: string, doc: Doc | null): Html | "" {
    const people = broker.sharing(me(), doc ? { id: doc.id } : { type });
    if (!people) return "";
    if (!people.length)
      return html`<div class="field"><span class="label">Shared with</span><small class="muted">Nobody to share with yet. Authors, contributors, and people whose role says <strong>Shared with them</strong> will show up here. ${manages() ? html`<a href="/admin/people">Invite someone</a>` : ""}</small></div>`;
    const words: Record<string, string> = {
      readDrafts: "see",
      write: "edit",
      publish: "publish",
      delete: "delete",
    };
    const shared = people.filter((p) => p.shared);
    return html`<div class="field"><label for="f-_share">Shared with</label>
      <select id="f-_share" name="_share" data-picker multiple>${people.map(
        (p) =>
          html`<option value="${p.id}" ${p.shared ? "selected" : ""}>${p.name} (${p.can.length ? `can ${p.can.map((v) => words[v]).join(", ")}` : "can't open it now"})</option>`,
      )}</select>
      <input type="hidden" name="_share_was" value="${shared.map((p) => p.id).join(",")}" />
      <small class="muted">They can open this as soon as it's saved. What they can do comes from their role.</small></div>`;
  }

  // The theme's own colors, which apply wherever a design setting is left empty.
  // A control for each setting the theme declares in theme.json: palettes as cards drawn in their
  // own colors, single colors as pickers (with a readability check when the theme names a pair),
  // fonts and choices as segmented buttons, yes-or-no settings as switches.
  function settingsPicker(declared: Record<string, ThemeOption>, saved: unknown): Html {
    if (!Object.keys(declared).length)
      return html`<p class="notice">This theme doesn't offer any settings. Ask Claude to add some, or try another theme on the Theme page.</p>`;
    const values = resolveThemeOptions(declared, saved);
    const help = (o: ThemeOption) => (o.help ? html`<small class="muted">${o.help}</small>` : "");
    const segmented = (key: string, label: string, choices: [string, string][]) =>
      html`<div class="segmented" role="radiogroup" aria-label="${label}">
        ${choices.map(
          ([id, name]) =>
            html`<label><input type="radio" name="opt_${key}" value="${id}" ${values[key] === id ? "checked" : ""} /><span>${name}</span></label>`,
        )}
      </div>`;
    const control = ([key, o]: [string, ThemeOption]): Html => {
      switch (o.type) {
        case "palette":
          return html`<fieldset class="kits">
            <legend>${o.label}</legend>${help(o)}
            <div class="kit-grid">
              ${Object.entries(o.choices).map(([id, c]) => {
                const v = (...names: string[]) =>
                  names.map((n) => c.vars[`--cf-color-${n}`]).find(Boolean) ??
                  Object.values(c.vars).find((x) => x.startsWith("#")) ??
                  "#888888";
                return html`<label class="kit">
                  <input type="radio" name="opt_${key}" value="${id}" ${values[key] === id ? "checked" : ""} />
                  <svg viewBox="0 0 120 72" aria-hidden="true" focusable="false">
                    <rect width="120" height="72" fill="${v("background")}" />
                    <rect x="10" y="40" width="100" height="24" rx="4" fill="${v("surface", "border", "background")}" />
                    <text x="10" y="30" font-size="22" font-weight="700" font-family="Georgia, serif" fill="${v("heading", "text")}">Aa</text>
                    <rect x="52" y="14" width="56" height="5" rx="2.5" fill="${v("text")}" opacity=".55" />
                    <rect x="52" y="24" width="40" height="5" rx="2.5" fill="${v("text")}" opacity=".35" />
                    <rect x="18" y="47" width="34" height="10" rx="5" fill="${v("accent")}" />
                    <circle cx="100" cy="52" r="5" fill="${v("quote", "accent")}" />
                  </svg>
                  <span class="kit-name">${c.name}</span>
                </label>`;
              })}
            </div>
          </fieldset>`;
        case "color": {
          const other = o.contrastWith ? declared[o.contrastWith] : undefined;
          const ratio =
            other?.type === "color"
              ? contrastRatio(String(values[key]), String(values[o.contrastWith as string]))
              : null;
          return html`<div class="field color-setting">
            <label for="opt_${key}">${o.label}</label>
            <span class="swatch-row"><input id="opt_${key}" type="color" name="opt_${key}" value="${String(values[key])}" /></span>
            ${
              ratio === null || !other
                ? ""
                : html`<small class="contrast-note ${ratio >= 4.5 ? "ok" : "low"}" data-contrast="${key},${o.contrastWith}">Against ${other.label.toLowerCase()}: <strong>${ratio.toFixed(1)} to 1</strong> <span>${ratio >= 4.5 ? "Easy to read." : "Too faint for many readers. Aim for at least 4.5 to 1."}</span></small>`
            }
            ${help(o)}
          </div>`;
        }
        case "font":
          return html`<div class="field"><span class="label">${o.label}</span>${segmented(
            key,
            o.label,
            Object.keys(o.choices).map((n) => [n, n]),
          )}${help(o)}</div>`;
        case "choice":
          return html`<div class="field"><span class="label">${o.label}</span>${segmented(key, o.label, Object.entries(o.choices))}${help(o)}</div>`;
        case "text":
          return html`<div class="field"><label for="opt_${key}">${o.label}</label>${
            o.multiline
              ? html`<textarea id="opt_${key}" name="opt_${key}" rows="3" maxlength="${o.maxLength}" placeholder="${o.placeholder ?? ""}">${String(values[key])}</textarea>`
              : html`<input id="opt_${key}" type="text" name="opt_${key}" value="${String(values[key])}" maxlength="${o.maxLength}" placeholder="${o.placeholder ?? ""}" />`
          }${help(o)}</div>`;
        case "number":
          return html`<div class="field"><label for="opt_${key}">${o.label}</label><input id="opt_${key}" class="number" type="number" name="opt_${key}" value="${String(values[key])}" ${o.min !== undefined ? html`min="${o.min}"` : ""} ${o.max !== undefined ? html`max="${o.max}"` : ""} step="${o.step ?? "any"}" />${help(o)}</div>`;
        case "select":
          return html`<div class="field"><label for="opt_${key}">${o.label}</label><select id="opt_${key}" name="opt_${key}">${Object.entries(
            o.choices,
          ).map(
            ([id, name]) =>
              html`<option value="${id}" ${values[key] === id ? "selected" : ""}>${name}</option>`,
          )}</select>${help(o)}</div>`;
        case "multiselect": {
          const picked = new Set(values[key] as string[]);
          return html`<fieldset class="field checks"><legend>${o.label}</legend>${help(o)}<input type="hidden" name="opt_${key}" value="" />${Object.entries(
            o.choices,
          ).map(
            ([id, name]) =>
              html`<label class="check"><input type="checkbox" name="opt_${key}" value="${id}" ${picked.has(id) ? "checked" : ""} /> ${name}</label>`,
          )}</fieldset>`;
        }
        case "image":
          return mediaInput(
            `opt-${key}`,
            `opt_${key}`,
            { kind: "media", label: o.label, accept: ["image/*"] } as FieldDef & { kind: "media" },
            values[key],
            help(o),
          );
        case "boolean":
          return html`<div class="field"><input type="hidden" name="opt_${key}" value="0" />
            <label class="toggle"><input type="checkbox" name="opt_${key}" value="1" ${values[key] ? "checked" : ""} /> ${o.label}</label>${help(o)}</div>`;
      }
    };
    return html`<div class="theme-options">${Object.entries(declared).map(control)}</div>`;
  }

  // The values from `opt_<name>` form fields, kept only for options the theme declares.
  function themeOptionsFrom(body: Record<string, unknown>): Record<string, ThemeOptionValue> {
    const declared = declaredOptions();
    return resolveThemeOptions(declared, sentOptions(declared, body));
  }

  // The same before they're checked: what was typed or picked for each setting.
  function sentOptions(
    declared: Record<string, ThemeOption>,
    body: Record<string, unknown>,
  ): Record<string, unknown> {
    const raw: Record<string, unknown> = {};
    for (const [key, o] of Object.entries(declared)) {
      const v = body[`opt_${key}`];
      const all = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string");
      const last = all[all.length - 1];
      // A list of checkboxes sends an empty marker too, so ticking none still saves "none".
      if (o.type === "multiselect") {
        if (all.length) raw[key] = all.filter(Boolean);
      } else if (o.type === "boolean" && last !== undefined) raw[key] = last === "1";
      else if (last !== undefined) raw[key] = last;
    }
    return raw;
  }

  // The home page with the style that's picked, beside the choices.
  // The home page with the saved settings, for the Theme page and the Customize preview.
  function designPreviewSrc(doc: Doc | null): string {
    const query = new URLSearchParams(
      Object.entries(
        resolveThemeOptions(declaredOptions(), themeSettingsFor(doc?.data, currentThemeId())),
      ).flatMap(([k, v]): [string, string][] =>
        Array.isArray(v)
          ? [[`opt_${k}`, ""], ...v.map((x): [string, string] => [`opt_${k}`, x])]
          : [[`opt_${k}`, typeof v === "boolean" ? (v ? "1" : "0") : String(v)]],
      ),
    );
    return `/admin/design/preview?${query.toString()}`;
  }

  function designPanel(doc: Doc | null): Html {
    return options.site
      ? html`<section class="card design-preview">
          <h2>Preview</h2>
          <iframe name="design-preview" title="Preview of the home page" src="${designPreviewSrc(doc)}"></iframe>
        </section>`
      : html``;
  }

  // The menu as rows people can read: label, address (with the site's pages offered), position and
  // whether it's in the dropdown of the row above. Plain form fields, so it works without scripts.
  function menuInput(value: unknown): Html {
    const rows = flattenMenu(value);
    const blank = { label: "", url: "", level: 0 };
    const all = [...rows, blank, blank, blank];
    const targets = Object.entries(broker.types).flatMap(([t, d]) =>
      d.route && !broker.isPrivateType(t)
        ? broker
            .query(me(), t, { limit: 500 })
            .filter((doc) => doc.slug)
            .map((doc) => ({
              url: d.route?.replace(":slug", String(doc.slug)) ?? "",
              title: `${String(doc.data[d.title ?? "title"] ?? doc.slug)} (${singular(t).toLowerCase()})`,
            }))
        : [],
    );
    return html`<fieldset class="menu">
      <legend>Links</legend>
      <p class="muted">Drag the ⠿ handle to reorder, or change the numbers (2.5 goes between 2 and 3). Put a link in the dropdown of the link above it with "In dropdown". Clear a label to remove that link. The empty rows at the end add new links.</p>
      <input type="hidden" name="menu_rows" value="1" />
      <datalist id="menu-targets">${targets.map((t) => html`<option value="${t.url}">${t.title}</option>`)}</datalist>
      <table>
        <thead><tr><th scope="col">Order</th><th scope="col">Label</th><th scope="col">Address</th><th scope="col">Where</th></tr></thead>
        <tbody>
          ${all.map(
            (r, i) => html`<tr class="${r.level ? "child" : ""}">
              <td><input name="menu_order" type="number" min="0" step="any" value="${i + 1}" aria-label="Order of link ${i + 1}" /></td>
              <td><input name="menu_label" value="${r.label}" aria-label="Label of link ${i + 1}" /></td>
              <td><input name="menu_url" value="${r.url}" list="menu-targets" placeholder="/about or https://…" aria-label="Address of link ${i + 1}" /></td>
              <td><select name="menu_level" aria-label="Where link ${i + 1} goes">
                <option value="0" ${r.level ? "" : "selected"}>In the menu</option>
                <option value="1" ${r.level ? "selected" : ""}>In dropdown</option>
              </select></td>
            </tr>`,
          )}
        </tbody>
      </table>
    </fieldset>`;
  }

  // One image from the library: the current one, then a grid of recent images to choose from
  // with radio buttons, so it works without scripts and with a keyboard. The stored value stays
  // the media id.
  function mediaInput(
    id: string,
    name: string,
    field: FieldDef & { kind: "media" },
    value: unknown,
    help: Html | string,
  ): Html {
    const current = typeof value === "string" && value ? value : null;
    let chosen: Media | null = null;
    if (current) {
      try {
        chosen = broker.media(me(), current);
      } catch {
        chosen = null;
      }
    }
    const images = (m: Media) =>
      !field.accept ||
      field.accept.some(
        (a) => a === m.mime || (a.endsWith("/*") && m.mime.startsWith(a.slice(0, -1))),
      );
    const recent = broker.listMedia(me(), { limit: 48 }).items.filter(images);
    const options =
      chosen && !recent.some((m) => m.id === chosen.id) ? [chosen, ...recent] : recent;
    const nameOf = field.label ?? label(name);
    return html`<fieldset class="field media-field" id="${id}" data-name="${name}" data-accept="${(field.accept ?? []).join(",")}" ${field.required ? "data-required" : ""}>
      <legend>${nameOf}${field.required ? " *" : ""}</legend>
      <div class="media-current">
        ${
          chosen
            ? html`<img src="${chosen.url}" alt="" /><div><strong>${chosen.filename}</strong><span class="muted">${chosen.alt ? `Description: ${chosen.alt}` : "No description yet"}</span><a href="/admin/media/${chosen.id}">Edit image details</a></div>`
            : current
              ? html`<p class="muted">The chosen image is missing. Choose another.</p>`
              : html`<p class="muted">No image chosen.</p>`
        }
      </div>
      <details class="media-choose">
        <summary class="button small">${chosen ? "Change image" : "Choose image"}</summary>
        ${
          options.length
            ? html`<div class="media-options">
                ${field.required ? "" : html`<label class="media-option none"><input type="radio" name="${name}" value="" ${current ? "" : "checked"} /><span>No image</span></label>`}
                ${options.map(
                  (m) =>
                    html`<label class="media-option"><input type="radio" name="${name}" value="${m.id}" ${m.id === current ? "checked" : ""} /><img src="${m.url}" alt="" loading="lazy" /><span>${m.filename}</span></label>`,
                )}
              </div>`
            : html`<p class="muted">There are no images yet.</p>`
        }
        <p class="muted">${options.length >= 48 ? "Showing the newest images. " : ""}<a href="/admin/media" target="_blank" rel="noopener">Upload or find images in the library</a>, then reload this page to see them.</p>
      </details>
      ${current && !options.some((m) => m.id === current) ? html`<input type="hidden" name="${name}" value="${current}" />` : ""}
      ${help}
    </fieldset>`;
  }

  // Says why the page looks shorter than someone might expect.
  function limitedNote(
    type: string,
    def: TypeDef,
    access: ReturnType<typeof broker.fieldAccess>,
  ): Html | "" {
    const names = Object.keys(def.fields);
    if (names.every((n) => covers(access.edit, n))) return "";
    const hidden = names.some((n) => !covers(access.read, n));
    return html`<p class="muted">Your role opens some of this ${singular(type).toLowerCase()}'s fields.${hidden ? " The others aren't shown." : ""}</p>`;
  }

  // A field someone can read but not change.
  function fieldShown(name: string, field: FieldDef, value: unknown): Html {
    const empty =
      value === null ||
      value === undefined ||
      value === "" ||
      (Array.isArray(value) && !value.length);
    const ids = (Array.isArray(value) ? value : [value]).filter((v) => typeof v === "string");
    const names = () => {
      const known = new Map(
        broker.choices(me(), (field as { to: string }).to, ids).map((o) => [o.id, o.name]),
      );
      return ids.map((id) => known.get(id) ?? "One you can't see").join(", ");
    };
    const shown =
      field.kind === "boolean"
        ? value
          ? "Yes"
          : "No"
        : empty
          ? "Empty"
          : field.kind === "richText"
            ? docToMarkdown(value)
            : field.kind === "reference"
              ? names()
              : field.kind === "datetime"
                ? when(String(value))
                : typeof value === "object"
                  ? JSON.stringify(value, null, 2)
                  : String(value);
    return html`<div class="field read-only"><span class="label">${field.label ?? label(name)} <span class="muted">(read only)</span></span><div class="${empty ? "muted" : ""}">${shown}</div></div>`;
  }

  function fieldInput(
    name: string,
    field: FieldDef,
    value: unknown,
    visual = false,
    focus = false,
  ): Html {
    const id = `f-${name}`;
    const req = field.required ? "required" : "";
    const lbl = html`<label for="${id}">${field.label ?? label(name)}${field.required ? " *" : ""}</label>`;
    const help = field.help ? html`<p class="muted">${field.help}</p>` : "";
    switch (field.kind) {
      case "richText":
        // With the visual editor, the box carries the document as JSON for the script to load;
        // the script falls back to this Markdown box when it can't hold the document exactly.
        // Focus sits by the text it focuses; a checkbox, so no script is needed.
        return html`<div class="field rich">${
          focus
            ? html`<div class="field-head">${lbl}<label class="button small focus-toggle"><input type="checkbox" id="focus" />Focus</label><button name="_then" value="save" class="small focus-save">Save draft</button><label for="focus" class="button small focus-exit">Exit focus</label></div>`
            : lbl
        }<textarea id="${id}" name="${name}" rows="18" class="mono" ${
          visual
            ? html`data-rich-json="${JSON.stringify(value ?? null)}" data-rich-plugins="${JSON.stringify(textPieces())}" data-rich-blocks="${JSON.stringify(options.site?.blocks?.() ?? [])}"`
            : ""
        }>${docToMarkdown(value)}</textarea>
          <p class="muted md-help">Write in Markdown: **bold**, *italic*, ## heading, - list, [link](https://…), footnotes[^1]. A YouTube link alone on its line shows the video. For a callout, banner or row of features, see <a href="https://contentflurry.com/guides/writing-and-publishing#blocks" target="_blank" rel="noopener">the guide</a>.</p>
          <p class="muted">${
            visual
              ? html`<a href="?markdown">Edit as Markdown instead</a> (save first: unsaved changes are lost)`
              : html`<a href="?">Use the visual editor</a> (save first: unsaved changes are lost)`
          }</p>${help}</div>`;
      case "boolean":
        return html`<div class="field"><label class="check"><input type="checkbox" id="${id}" name="${name}" value="true" ${value ? "checked" : ""} /> ${field.label ?? label(name)}</label>${help}</div>`;
      case "enum":
        return html`<div class="field">${lbl}<select id="${id}" name="${name}"><option value=""></option>${field.values.map((v) => html`<option ${v === value ? "selected" : ""}>${v}</option>`)}</select>${help}</div>`;
      case "reference": {
        const picked: unknown[] = Array.isArray(value) ? value : value ? [value] : [];
        const chosen = new Set(picked);
        // The chosen ones come first, in their saved order, so the list keeps that order.
        const rank = (id: string) => (chosen.has(id) ? picked.indexOf(id) : picked.length);
        const offered = broker.choices(me(), field.to);
        // Something picked by someone who can see more stays picked when this form is saved.
        const known = new Set(offered.map((o) => o.id));
        const hiddenPicks = picked
          .filter((x): x is string => typeof x === "string" && !known.has(x))
          .map((x) => ({ id: x, name: `A ${singular(field.to)} you can't see` }));
        const options = [...hiddenPicks, ...offered]
          .map((o, i) => ({ o, i }))
          .sort((a, b) => rank(a.o.id) - rank(b.o.id) || a.i - b.i)
          .map(({ o }) => o);
        // An empty list is a dead end, so say where its choices come from instead.
        if (!options.length) {
          const one = singular(field.to);
          const what = [
            plural(field.to).toLowerCase(),
            `${/^[aeiou]/.test(one) ? "an" : "a"} ${one}`,
          ];
          return html`<div class="field"><span class="label">${field.label ?? label(name)}${field.required ? " *" : ""}</span>${
            field.many ? "" : html`<input type="hidden" name="${name}" value="" />`
          }<small class="muted">No ${what[0]} to pick from yet. ${
            broker.may(me(), "create", { type: field.to })
              ? html`<a href="/admin/new/${field.to}">Add ${what[1]}</a>, then choose it here.`
              : "Someone who manages the site can add one."
          }</small></div>`;
        }
        return html`<div class="field">${lbl}<select id="${id}" name="${name}" data-picker ${field.many ? "multiple" : ""}>
          ${field.many ? "" : html`<option value=""></option>`}
          ${options.map((o) => html`<option value="${o.id}" ${chosen.has(o.id) ? "selected" : ""}>${o.name}</option>`)}
          </select>${help}</div>`;
      }
      case "datetime":
        return html`<div class="field">${lbl}<input type="datetime-local" id="${id}" name="${name}" value="${typeof value === "string" ? toZoned(value, siteZone.getStore() ?? "UTC") : ""}" /><input type="hidden" name="${name}__was" value="${typeof value === "string" ? value : ""}" />${help}</div>`;
      case "number":
        return html`<div class="field">${lbl}<input type="number" id="${id}" name="${name}" value="${value ?? ""}" ${req} />${help}</div>`;
      case "media":
        if (!field.many) return mediaInput(id, name, field, value, help);
        return html`<div class="field">${lbl}<textarea id="${id}" name="${name}" rows="4" class="mono">${value === undefined || value === null ? "" : JSON.stringify(value, null, 2)}</textarea>${help}</div>`;
      case "json":
        return html`<div class="field">${lbl}<textarea id="${id}" name="${name}" rows="4" class="mono">${value === undefined || value === null ? "" : JSON.stringify(value, null, 2)}</textarea>${help}</div>`;
      default:
        if (field.kind === "text" && field.format === "timeZone")
          return html`<div class="field">${lbl}${zonePicker(id, name, value)}${help}</div>`;
        return field.kind === "text" && field.multiline
          ? html`<div class="field">${lbl}<textarea id="${id}" name="${name}" rows="3" ${req}>${String(value ?? "")}</textarea>${help}</div>`
          : html`<div class="field">${lbl}<input id="${id}" name="${name}" value="${String(value ?? "")}" ${req} />${help}</div>`;
    }
  }
}

/** Fields under the headings they ask for (`group`), in order; the ones without come first. */
function grouped(fields: [string, FieldDef][]): [string, [string, FieldDef][]][] {
  const groups = new Map<string, [string, FieldDef][]>([["", []]]);
  for (const e of fields) {
    const heading = e[1].group ?? "";
    groups.set(heading, [...(groups.get(heading) ?? []), e]);
  }
  return [...groups].filter(([, mine]) => mine.length);
}

/** Every time zone by region, with how far it is from UTC today: "Chicago (UTC−6)". */
function zonePicker(id: string, name: string, value: unknown, guess = false): Html {
  const regions = Map.groupBy(timeZones(), ([z]) => (z.includes("/") ? z.split("/")[0] : "UTC"));
  const ahead = (minutes: number) => {
    const m = Math.abs(minutes);
    const rest = m % 60 ? `:${String(m % 60).padStart(2, "0")}` : "";
    return minutes ? `UTC${minutes < 0 ? "−" : "+"}${Math.floor(m / 60)}${rest}` : "UTC";
  };
  const place = (z: string) => z.split("/").slice(1).join(", ").replaceAll("_", " ");
  return html`<select id="${id}" name="${name}" data-picker ${guess ? "data-guess-zone" : ""}>
    <option value="">Not chosen (UTC)</option>
    ${typeof value === "string" && isTimeZone(value) && !timeZones().some(([z]) => z === value) ? html`<option value="${value}" selected>${ahead(zoneOffset(value, Date.now()))}${value.startsWith("Etc/") ? ", without daylight saving" : ` (${value})`}</option>` : ""}
    ${[...regions].map(
      ([region, zones]) =>
        html`<optgroup label="${region ?? ""}">${zones.map(([z, m]) => html`<option value="${z}" ${z === value ? "selected" : ""}>${place(z) ? `${place(z)} (${ahead(m)})` : z}</option>`)}</optgroup>`,
    )}
  </select>`;
}

/** Put the descriptions typed next to "This picture has no description" on those pictures. */
function describePictures(data: Data, body: Record<string, unknown>): Data {
  for (const [key, typed] of Object.entries(body)) {
    const [, field, src] = /^_alt:([^:]+):(.+)$/s.exec(key) ?? [];
    const alt = typeof typed === "string" ? typed.trim().slice(0, 500) : "";
    if (!field || !alt || !Object.hasOwn(data, field)) continue;
    const walk = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(walk);
      if (!node || typeof node !== "object") return node;
      const n = node as { type?: unknown; attrs?: Data; content?: unknown };
      if (n.type === "image" && n.attrs?.src === src && !String(n.attrs?.alt ?? "").trim())
        return { ...n, attrs: { ...n.attrs, alt } };
      return n.content ? { ...n, content: walk(n.content) } : n;
    };
    data[field] = walk(data[field]);
  }
  return data;
}

function readFields(def: TypeDef, body: Record<string, string | string[] | File>): Data {
  const data: Data = {};
  for (const [name, field] of Object.entries(def.fields)) {
    if (body[`${name}__theme`] === "1" && body[name] === body[`${name}__shown`]) {
      data[name] = null;
      continue;
    }
    if (name === "items" && body.menu_rows === "1") {
      data[name] = readMenu(body);
      continue;
    }
    const raw = body[name];
    const str = typeof raw === "string" ? raw : undefined;
    switch (field.kind) {
      case "richText": {
        // The visual editor sends JSON (validated against the schema on save); the Markdown box text.
        const json = body[`${name}__json`];
        if (typeof json === "string" && json) {
          try {
            data[name] = normalizeDoc(JSON.parse(json));
          } catch {
            throw new ContentFlurryError("CF-DOC009", { field: name });
          }
        } else data[name] = str?.trim() ? markdownToDoc(str) : null;
        break;
      }
      case "boolean":
        data[name] = str === "true";
        break;
      case "number":
        data[name] = str ? Number(str) : null;
        break;
      case "datetime": {
        // The box shows minutes only; an untouched date keeps its seconds.
        const zone = siteZone.getStore() ?? "UTC";
        const was = body[`${name}__was`];
        if (str && typeof was === "string" && was && toZoned(was, zone) === str) {
          data[name] = was;
          break;
        }
        data[name] = str ? fromZoned(str, zone).toISOString() : null;
        break;
      }
      case "reference":
        data[name] = field.many
          ? ([] as unknown[])
              .concat(raw ?? [])
              .map(String)
              .filter(Boolean)
          : str || null;
        break;
      case "media": {
        // The picker sends a bare id; a many-image field still sends JSON.
        const raw = str?.trim() ?? "";
        data[name] = !raw ? null : /^["[{]/.test(raw) ? (JSON.parse(raw) as unknown) : raw;
        break;
      }
      case "json":
        data[name] = str?.trim() ? (JSON.parse(str) as unknown) : null;
        break;
      default:
        data[name] = str === "" && !field.required ? null : (str ?? null);
    }
  }
  // An address typed as words ("My first post") is tidied up instead of refused.
  for (const [name, field] of Object.entries(def.fields))
    if (field.kind === "slug" && typeof data[name] === "string")
      data[name] = slugify(data[name]) || data[name];
  // An empty address is made from the field it follows (usually the title), as people expect.
  for (const [name, field] of Object.entries(def.fields)) {
    if (
      field.kind !== "slug" ||
      !field.from ||
      (typeof data[name] === "string" && data[name] !== "")
    )
      continue;
    const made = slugify(String(data[field.from] ?? ""));
    if (made) data[name] = made;
  }
  return data;
}

function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}

// "People" in the admin means who works on the site, so the built-in `person` type reads as an author.
const singular = (s: string) => label(s === "person" ? "author" : s).toLowerCase();
const statusLabel = (s: string) =>
  ({
    draft: "Draft",
    published: "Live",
    published_with_changes: "Live, with changes",
    archived: "Unpublished",
  })[s] ?? s;
// Line icons for the sidebar, drawn inline (no icon font or third-party request).
const iconPaths: Record<string, string> = {
  Home: '<path d="M3 10.5 12 3l9 7.5V21H3z"/>',
  Content: '<path d="M5 3h10l4 4v14H5z"/><path d="M9 12h6M9 16h6"/>',
  Design:
    '<circle cx="12" cy="12" r="9"/><circle cx="8.5" cy="10" r="1.2"/><circle cx="15.5" cy="10" r="1.2"/><circle cx="12" cy="15.5" r="1.2"/>',
  Plugins: '<path d="M9 3v4M15 3v4M6 7h12v5a6 6 0 0 1-12 0zM12 18v3"/>',
  People:
    '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
  Settings:
    '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
  "Site health": '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  "View site": '<path d="M14 4h6v6M20 4 10 14M18 14v6H4V6h6"/>',
  Add: '<path d="M12 5v14M5 12h14"/>',
  Check: '<path d="m4 12.5 5 5L20 6.5"/>',
  More: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  Search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
};
const icon = (name: string) =>
  iconPaths[name]
    ? raw(`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${iconPaths[name]}</svg>`)
    : "";
const initials = (name: string) =>
  name
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("") || "?";
// The site's time zone for the request being answered; none until the owner chooses one.
const siteZone = new AsyncLocalStorage<string | undefined>();
const clockZone = () =>
  siteZone.getStore() ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
const when = (iso: string) => toZoned(iso, siteZone.getStore() ?? "UTC").replace("T", " ");
// "Today 4:45 PM", "Aug 10", or "Aug 10, 2025" for older years.
const shortDate = (iso: string, today = new Date()) => {
  const d = new Date(iso);
  const timeZone = clockZone();
  const [day, now] = [localDay(iso), localDay(today.toISOString())];
  if (day === now)
    return `Today ${d.toLocaleTimeString("en", { timeZone, hour: "numeric", minute: "2-digit" })}`;
  return d.toLocaleDateString("en", {
    timeZone,
    month: "short",
    day: "numeric",
    ...(day.slice(0, 4) === now.slice(0, 4) ? {} : { year: "numeric" }),
  });
};
// The day where the site is, as a date field wants it.
const localDay = (iso: string) => toZoned(iso, clockZone()).slice(0, 10);
const localTime = (iso: string) =>
  new Date(iso).toLocaleString("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: clockZone(),
  });

interface MenuItem {
  label: string;
  url?: string;
  children?: MenuItem[];
}

/** The stored menu as rows: top-level links, each followed by its dropdown links. */
function flattenMenu(value: unknown): { label: string; url: string; level: number }[] {
  const items = Array.isArray(value) ? (value as MenuItem[]) : [];
  return items.flatMap((item) => [
    { label: String(item.label ?? ""), url: String(item.url ?? ""), level: 0 },
    ...(item.children ?? []).map((c) => ({
      label: String(c.label ?? ""),
      url: String(c.url ?? ""),
      level: 1,
    })),
  ]);
}

/** Rows back into the stored menu: sorted by their order number; a dropdown row joins the link above. */
function readMenu(body: Record<string, string | string[] | File>): MenuItem[] {
  const list = (k: string) => [body[k] ?? []].flat().map((v) => (typeof v === "string" ? v : ""));
  const labels = list("menu_label");
  const urls = list("menu_url");
  const levels = list("menu_level");
  const orders = list("menu_order");
  const rows = labels
    .map((label, i) => ({
      label: label.trim(),
      url: (urls[i] ?? "").trim(),
      level: levels[i] === "1" ? 1 : 0,
      order: Number(orders[i]) || i + 1,
      i,
    }))
    .filter((r) => r.label)
    .sort((a, b) => a.order - b.order || a.i - b.i);
  const menu: MenuItem[] = [];
  for (const r of rows) {
    const item: MenuItem = { label: r.label, ...(r.url ? { url: r.url } : {}) };
    const parent = menu.at(-1);
    if (r.level === 1 && parent) parent.children = [...(parent.children ?? []), item];
    else menu.push(item);
  }
  return menu;
}

const roleHelp: Record<string, string> = {
  admin: "Everything, including people, plugins, Claude's permissions, settings and backups.",
  editor: "Write, publish and delete anything, and manage images and redirects.",
  author:
    "Write, publish and delete their own posts and pages, edit and publish ones shared with them, and add images.",
  contributor:
    "Write drafts of their own, and edit ones shared with them, for someone else to publish.",
  viewer: "Read everything, drafts included, without changing anything.",
};
