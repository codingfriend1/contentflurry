import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { mountAdmin, sessionCookie } from "@contentflurry/admin";
import {
  Broker,
  ContentFlurryError,
  checkToken,
  createBackup,
  type Doc,
  designCss,
  type Env,
  ErrorLog,
  ensureSecret,
  errorFields,
  fillMediaSizes,
  isContentFlurryError,
  keepCrashes,
  keepErrors,
  type Logger,
  loadConfig,
  logoIcon,
  type MemberMail,
  openDatabase,
  type Principal,
  pagePolicy,
  problemFor,
  publicMessage,
  signedToken,
  themeSettingsFor,
} from "@contentflurry/core";
import {
  type LoadedPlugin,
  loadPlugin,
  type OutsideRequest,
  PluginHost,
  pluginTypes,
} from "@contentflurry/plugins";
import {
  feedUrl,
  llmsTxt,
  originMarker,
  Renderer,
  type RenderResult,
  rssFeed,
  sitemap,
} from "@contentflurry/render";
import { type Context, Hono } from "hono";
import { getCookie } from "hono/cookie";
import { etag } from "hono/etag";
import { html as page } from "hono/html";
import { logActivity, logRequests } from "./access-log.ts";
import { apiProblem, keyGate, siteApi } from "./api.ts";
import { type Cdn, type CdnRequest, cdnSeconds, startCdn } from "./cdn.ts";
import { stopLink } from "./comment-pages.ts";
import { compressAnswers } from "./compress.ts";
import { developerPage, handleErrors, mayShowDetails, sendProblem } from "./errors.ts";
import type { NpmKeys } from "./extensions/npm-signature.ts";
import { SitePlugins } from "./extensions/plugins.ts";
import { SiteThemes } from "./extensions/themes.ts";
import { type FolderChange, watchPlugins, watchTheme } from "./folder-watch.ts";
import { type Mailer, type SendMail, startMail } from "./mail.ts";
import { agentAddress } from "./mcp.ts";
import { memberLetter } from "./member-letters.ts";
import { helpLink, memberCookie, memberPages } from "./member-pages.ts";
import { memberCss } from "./member-styles.ts";
import { News } from "./news.ts";
import { type Offsite, startOffsite } from "./offsite.ts";
import { sendOutside } from "./outbound.ts";
import { plainPage } from "./plain-page.ts";
import { pluginForms } from "./plugin-forms.ts";
import { pluginHooks } from "./plugin-hooks.ts";
import { startPluginJobs } from "./plugin-jobs.ts";
import { readingCounts } from "./reading.ts";
import type { S3Options } from "./s3.ts";
import { stopMailPages } from "./stop-mail-pages.ts";
import { subscribeForm, subscribePages } from "./subscribe-pages.ts";
import { hours, minutes, seconds, startTimers } from "./timers.ts";
import { startUpdates, type Updater } from "./updates.ts";
import { limitBodies, noteVisitors } from "./visitors.ts";
import { startWebhooks } from "./webhooks.ts";

const require = createRequire(import.meta.url);

export interface Site {
  app: Hono;
  broker: Broker;
  renderer: Renderer;
  secret: string;
  dataDir: string;
  plugins: PluginHost;
  themes: SiteThemes;
  pluginVersions: SitePlugins;
  /** Absent in a static copy, where nothing runs by itself. */
  runPluginJobs?: () => Promise<void>;
  /** The public address from CONTENTFLURRY_PUBLIC_URL or the config, if either is set. */
  publicUrl: string | undefined;
  /** Stops the site's timers and closes its database, for hosts that start and stop sites. */
  close(): void;
}

const previewCss = `.cf-preview-bar{position:sticky;top:0;z-index:2147483647;display:flex;gap:.75rem;justify-content:center;align-items:center;flex-wrap:wrap;padding:.5rem 1rem;background:#2f6f5e;color:#fff;font:14px/1.4 system-ui,sans-serif;text-align:center}.cf-preview-bar a{color:#fff;font-weight:600;text-decoration:underline}`;
/** How long a network in front of the site may keep a page for everyone (D-203). */
const sharedSeconds = 60;
const escapeAttr = (text: string) =>
  text.replace(
    /[&"<>]/g,
    (ch) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[ch] ?? ch,
  );

export const publicHeaders: Record<string, string> = {
  "Content-Security-Policy": pagePolicy("'self'"),
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

// Themes that ship with ContentFlurry, offered on the admin's Theme page.
const builtInThemes = [
  {
    id: "editorial",
    pkg: "@contentflurry/theme-editorial",
    name: "Editorial",
    blurb: "A magazine-style front page with a featured story, serif headings and roomy articles.",
  },
  {
    id: "starter",
    pkg: "@contentflurry/theme-starter",
    name: "Starter",
    blurb: "A plain, fast layout: a list of posts and simple pages. A good base to build on.",
  },
];

// Plugins that ship with ContentFlurry, offered on the admin's Plugins page.
const builtInPlugins = [
  {
    id: "related-posts",
    pkg: "@contentflurry/plugin-related-posts",
    label: "Related posts",
    blurb:
      "Shows a few posts about the same things under each post, going by the tags and categories they share.",
  },
  {
    id: "reactions",
    pkg: "@contentflurry/plugin-reactions",
    label: "Reactions",
    blurb:
      "Visitors can give a heart, a thumbs up or stars to what you write. Each counts once, and nobody has to say who they are.",
  },
  {
    id: "insights",
    pkg: "@contentflurry/plugin-insights",
    label: "Insights",
    blurb:
      "A page of charts in the admin: what's read, where readers came from, how far they got and on what device. It uses the count of readers under Readers, which never knows who anyone is.",
  },
  {
    id: "contact",
    pkg: "@contentflurry/plugin-contact",
    label: "Contact form",
    blurb: "A form on your contact page, so people can write to you without seeing your address.",
    page: { title: "Contact", slugs: ["contact", "contact-us"] },
  },
  {
    id: "mailchimp",
    pkg: "@contentflurry/plugin-mailchimp",
    label: "Mailchimp",
    blurb:
      "For a list you keep in Mailchimp: a signup form, and an email there for each new post. You need an account. Without one, use Subscribers under Members instead.",
  },
];

export function themeDir(siteDir: string, theme: string): string {
  if (theme.startsWith(".") || theme.startsWith("/")) return resolve(siteDir, theme);
  return dirname(require.resolve(`${theme}/package.json`));
}

/** The words that install one exact version, for the package manager this site was made with. */
function installCommand(siteDir: string): string {
  const uses = (file: string) => existsSync(join(siteDir, file));
  if (uses("pnpm-lock.yaml")) return "pnpm add --save-exact";
  if (uses("yarn.lock")) return "yarn add --exact";
  if (uses("bun.lock")) return "bun add --exact";
  return "npm install --save-exact";
}

const designPrincipal: Principal = {
  id: "system:design",
  kind: "system",
  name: "Design settings",
  permissions: [
    { can: ["see"], tables: ["design"], fields: ["all"], whose: "any", if: { published: true } },
  ],
};

const mediaPrincipal: Principal = {
  id: "system:media",
  kind: "system",
  name: "Image server",
  permissions: [{ can: ["see"], tables: ["images"], fields: ["all"], whose: "any", if: true }],
};

/** The agent identity Claude acts as from the desktop app; the owner manages its permissions in the admin. */
export const desktopAgentId = "agent:claude-desktop";

export interface SiteOptions {
  /** Render for `contentflurry export`: no search box, forms or plugin slots (see Renderer). */
  staticSite?: boolean;
  /** Skip the automatic daily backup (for short-lived sites such as demo sandboxes). */
  noBackups?: boolean;
  /** Keep no list of errors for the owner (for demo sandboxes, where anyone is the owner). */
  noErrorLog?: boolean;
  /** Don't ask people to confirm it's them before sensitive changes (for demo sandboxes, which have no passkeys). */
  noConfirm?: boolean;
  /** Send no webhooks (for demo sandboxes, where a visitor could point them at anyone). */
  noWebhooks?: boolean;
  /** Let plugins contact no other services (for demo sandboxes, where a visitor could call anyone). */
  noPluginRequests?: boolean;
  /** How plugins' requests go out, for tests. */
  requestOutside?: OutsideRequest;
  /** Send no email, and don't offer to set it up (for demo sandboxes, where a visitor could email anyone). */
  noMail?: boolean;
  /** Don't offer a content delivery network, such as for a site that's only for trying things. */
  noCdn?: boolean;
  /** Stands in for Cloudflare and the site's own address. For tests. */
  askCdn?: CdnRequest;
  /** How backup storage is reached, for tests. */
  backupStorage?: S3Options;
  /** The version of ContentFlurry that's running. Without it, the admin doesn't offer updates. */
  version?: string;
  /** What can install a newer version. Without it, the admin explains how to do it by hand. */
  updater?: Updater;
  /** How npm is asked for a newer version, for tests. */
  askNpm?: typeof fetch;
  /** The keys that npm signs with, for tests. */
  npmKeys?: NpmKeys;
  /** How mail goes out, for tests. */
  sendMail?: SendMail;
  /**
   * Show the full error in the browser, to someone on this computer (see `mayShowDetails`). Only
   * `contentflurry dev` turns it on.
   */
  showErrors?: boolean;
  /**
   * Use changes to plugin and theme folders as they're saved, and hear about each. Only `contentflurry dev`
   * turns it on. A failing plugin also stays on then, so its author can keep trying.
   */
  onFolderChange?: (change: FolderChange) => void;
}

export async function createSite(
  siteDir: string,
  env: Env,
  serverLog: Logger,
  options: SiteOptions = {},
): Promise<Site> {
  const config = await loadConfig(siteDir);
  const dataDir = resolve(siteDir, env.dataDir);
  const places = { mediaDir: join(dataDir, "media"), backupDir: join(dataDir, "backups") };
  mkdirSync(dataDir, { recursive: true });
  // Everything logged as an error is also kept for the owner's Errors page.
  const errors = options.noErrorLog ? undefined : new ErrorLog(join(dataDir, "errors.json"));
  const log = errors ? keepErrors(serverLog, errors) : serverLog;
  const stopWatching = errors && keepCrashes(errors);
  // A plugin that won't load is reported and skipped; the site still starts (invariant 8).
  const loaded: LoadedPlugin[] = [];
  const pluginProblems = new Map<string, string>();
  const folderNames = new Map<string, string>();
  // A plugin's name says whose data, events and approvals are whose, so the first to have it keeps it.
  const refuseTaken = (
    entry: string,
    name: string,
    others: readonly (readonly [string, string])[],
  ) => {
    const other = others.find(([from, taken]) => taken === name && from !== entry)?.[0];
    if (other) throw new ContentFlurryError("CF-PLG015", { dir: entry, name, other });
  };
  const notLoaded = (entry: string, err: unknown) => {
    pluginProblems.set(entry, publicMessage(err, log, "Plugin not loaded"));
    if (isContentFlurryError(err))
      log.error("Plugin not loaded", { plugin: entry, ...errorFields(err) });
  };
  for (const entry of config.plugins) {
    try {
      const plugin = await loadPlugin(resolve(siteDir, entry));
      refuseTaken(entry, plugin.info.name, [...folderNames]);
      loaded.push(plugin);
      folderNames.set(entry, plugin.info.name);
    } catch (err) {
      notLoaded(entry, err);
    }
  }
  const db = openDatabase(join(dataDir, "site.db"), (before) => {
    const { name } = createBackup(before, places, "before-update", new Date());
    log.info("Backed up the site, to bring its database up to date", { backup: name });
  });
  const secret = ensureSecret(dataDir, env.secret);
  const broker = new Broker({
    db,
    secret,
    types: config.content,
    defaultLocale: config.site.defaultLocale,
    siteUrl: env.publicUrl ?? config.site.url,
    ...places,
    keepVersions: config.site.keepVersions,
    keepActivityDays: config.site.keepActivityDays,
    onActivity: logActivity(log),
    ...(errors ? { errorLog: errors } : {}),
    confirmChanges: !options.noConfirm,
  });
  const pruned = broker.pruneAllVersions();
  if (pruned) log.info("Removed old versions", { count: pruned, keep: config.site.keepVersions });
  // Only a plugin added in the admin has a base; a new version of a folder's plugin doesn't.
  const added = () =>
    broker.activeVersions("plugin").flatMap((v) => {
      const from = v.source
        ? `${v.source.package} from npm`
        : "a plugin that comes with ContentFlurry";
      return v.base ? [[from, v.name] as const] : [];
    });
  for (const [entry, name] of [...folderNames]) {
    try {
      refuseTaken(entry, name, added());
      // Plugin data (e.g. messages from a form) stays away from AI agents unless the owner allows it.
      broker.setPluginTypes(pluginTypes(loaded.filter((plugin) => plugin.info.name === name)));
    } catch (err) {
      notLoaded(entry, err);
      folderNames.delete(entry);
      loaded.splice(
        loaded.findIndex((plugin) => plugin.info.name === name),
        1,
      );
    }
  }
  const plugins = new PluginHost({
    broker,
    plugins: loaded,
    log,
    keepOn: Boolean(options.onFolderChange),
    siteUrl: env.publicUrl ?? config.site.url,
    outside:
      options.staticSite || options.noPluginRequests
        ? undefined
        : { secret, request: options.requestOutside ?? sendOutside },
  });
  // Only where ContentFlurry itself comes from npm: not on the demo or in a static copy.
  const npm = options.version ? { npm: options.askNpm ?? fetch, npmKeys: options.npmKeys } : {};
  const pluginVersions = new SitePlugins({
    broker,
    host: plugins,
    folders: loaded,
    log,
    shelf: builtInPlugins.map((b) => ({ ...b, folder: themeDir(siteDir, b.pkg) })),
    ...npm,
  });
  await pluginVersions.start();
  // The settings file or a plugin may have changed since last time. The site still starts if this can't
  // be done, such as with a full disk: nothing is lost, and it's tried again at the next start.
  try {
    const fitted = broker.fitContent();
    if (fitted)
      log.info("Moved content to its types' new fields, after a backup", { items: fitted });
  } catch (err) {
    log.error("Couldn't move content to its types' new fields", { error: String(err) });
  }
  const themes = new SiteThemes({
    broker,
    folder: themeDir(siteDir, config.theme),
    log,
    gallery: builtInThemes.map((t) => ({ ...t, folder: themeDir(siteDir, t.pkg) })),
    ...npm,
  });
  const cdn: Cdn | undefined =
    options.staticSite || options.noCdn
      ? undefined
      : startCdn({ broker, secret, log, ...(options.askCdn ? { send: options.askCdn } : {}) });
  const renderer = new Renderer({
    broker,
    ...(cdn ? { onPurge: cdn.changed } : {}),
    theme: themes.live(),
    log,
    slots: async (slot, path, page, inText, visitor) => {
      const drawn = await plugins.renderSlot(slot, path, page, inText, visitor);
      // Pages without the form carry the tag too, so turning it on draws them again.
      const here = !options.noMail && broker.subscribers.settings()?.place === slot;
      return {
        ...drawn,
        html: (here ? subscribeForm(broker) : "") + drawn.html,
        tags: [...drawn.tags, "subscribers"],
      };
    },
    pieces: (plugin, name, path, page, visitor) =>
      plugins.renderInText(plugin, name, path, page, visitor),
    notes: (page, texts, draft) => plugins.notes(page, texts, draft),
    staticSite: options.staticSite ?? false,
  });
  themes.attach(renderer);
  const stopPlugins = options.onFolderChange
    ? watchPlugins(
        config.plugins.map((entry) => ({ entry, dir: resolve(siteDir, entry) })),
        {
          loaded: (entry, plugin) => {
            refuseTaken(entry, plugin.info.name, [...folderNames, ...added()]);
            const kind = pluginVersions.reload(plugin, folderNames.get(entry));
            folderNames.set(entry, plugin.info.name);
            pluginProblems.delete(entry);
            renderer.purge(["*"]);
            return kind;
          },
          failed: (entry, problem) => pluginProblems.set(entry, problem),
          tell: options.onFolderChange,
          log,
        },
      )
    : undefined;
  const stopTheme =
    options.onFolderChange && config.theme.startsWith(".")
      ? watchTheme(
          { entry: config.theme, dir: themeDir(siteDir, config.theme) },
          { reload: () => themes.reload(), tell: options.onFolderChange, log },
        )
      : undefined;

  // The site's own address, for absolute links in feeds and head tags: the configured one, else this request's.
  const publicUrl = env.publicUrl ?? config.site.url;
  const origin = (c: Context) => publicUrl ?? new URL(c.req.url).origin;
  const withOrigin = (text: string, c: Context) => text.replaceAll(originMarker, origin(c));

  type Preview = { id: string; by: string; token: string };
  const previewHref = ({ id, by, token }: Preview, path: string) =>
    `/_preview/${encodeURIComponent(id)}?${new URLSearchParams({ by, token, path })}`;
  // A draft's images aren't public yet, so each one's address gets an hour's pass of its own.
  const withMediaPasses = (html: string) =>
    html.replace(/\/media\/([0-9a-f-]{36})\/[\w.%-]+/g, (url, media: string) =>
      broker.mediaIsPublic(media)
        ? url
        : `${url}?pass=${signedToken(secret, "media", media, Date.now() + 3_600_000)}`,
    );
  // Same-site page links stay in preview; assets (/_theme, /_media …), admin and other sites don't.
  const withPreviewBar = (html: string, preview: Preview, path?: string) =>
    html
      .replace(
        /(<a\b[^>]*?\shref=")(\/(?!\/|_|admin\b)[^"]*)"/g,
        (_, start: string, href: string) => {
          const link = previewHref(preview, href.replaceAll("&amp;", "&"));
          return `${start}${link.replaceAll("&", "&amp;")}"`;
        },
      )
      .replace("</head>", '<link rel="stylesheet" href="/_cf/preview.css"></head>')
      .replace(
        /<body([^>]*)>/,
        (m) =>
          `${m}<div class="cf-preview-bar" role="status">You're previewing a draft. Links keep you in preview. <a href="${escapeAttr(path ?? "/")}">Leave preview</a></div>`,
      );

  const timers = startTimers(log);
  const runPluginJobs = options.staticSite
    ? undefined
    : startPluginJobs({ broker, plugins, log, timers });
  const webhooks =
    options.staticSite || options.noWebhooks
      ? undefined
      : startWebhooks({ broker, secret, siteUrl: publicUrl, log, timers });
  const offsite: Offsite | undefined =
    options.staticSite || options.noBackups
      ? undefined
      : startOffsite({
          broker,
          secret,
          log,
          ...(options.backupStorage ? { s3: options.backupStorage } : {}),
        });
  const updates = options.version
    ? startUpdates({
        broker,
        version: options.version,
        log,
        timers,
        ...(options.askNpm ? { fetch: options.askNpm } : {}),
        also: async () => {
          await pluginVersions.checkAllNpm();
          await themes.checkAllNpm();
        },
      })
    : undefined;
  const siteUrl = () => (publicUrl ?? `http://localhost:${env.port}`).replace(/\/+$/, "");
  const siteName = () => renderer.siteInfo().title || new URL(siteUrl()).host;
  const letterTo = (notice: MemberMail) => {
    const settings = broker.members.settings();
    return memberLetter(notice, {
      name: siteName(),
      url: siteUrl(),
      replyTo: settings?.helpAddress ?? "",
      waitDays: settings?.waitDays ?? 0,
      helpUrl: (id) => helpLink(secret, siteUrl(), id),
      stopUrl: (id) => stopLink(secret, siteUrl(), id),
    });
  };
  const news = new News({
    broker,
    renderer,
    secret,
    site: () => ({ name: siteName(), url: siteUrl() }),
    log,
  });
  const mail: Mailer | undefined =
    options.staticSite || options.noMail
      ? undefined
      : startMail({
          broker,
          secret,
          siteUrl,
          siteName,
          memberLetter: letterTo,
          subscriberLetter: (notice) => news.letter(notice),
          log,
          timers,
          ...(options.sendMail ? { sender: options.sendMail } : {}),
        });
  // A receipt goes as soon as it's asked for, not at the next turn.
  if (mail) plugins.onMail = () => void mail.flush();
  const chosenDesign = () => {
    const design = broker.query(designPrincipal, "design", { limit: 1 })[0];
    return designCss(themeSettingsFor(design?.data, renderer.themeId), renderer.options);
  };
  const app = new Hono();
  noteVisitors(app, env.proxies ?? 0);
  logRequests(app, log);
  // The site's name with or without "www." gets a copy of every page from many hosts, which search
  // engines count twice. Only that one other name is sent on (D-204): a host may reach the site by a
  // name of its own, and sending that away would leave nobody able to reach it.
  const home = publicUrl ? new URL(publicUrl) : null;
  const twin = home
    ? home.hostname.startsWith("www.")
      ? home.hostname.slice(4)
      : `www.${home.hostname}`
    : null;
  app.use("*", async (c, next) => {
    const at = new URL(c.req.url);
    if (!home || at.hostname !== twin || !["GET", "HEAD"].includes(c.req.method)) return next();
    c.header("Cache-Control", "public, max-age=3600");
    return c.redirect(`${home.origin}${at.pathname}${at.search}`, 301);
  });
  compressAnswers(app);
  limitBodies(app, (c) => broker.sessionPrincipal(getCookie(c, sessionCookie) ?? "") !== null);
  // Where a temporary redirect goes can depend on who asks, such as from /account to signing in. Some
  // hosts keep one that doesn't say otherwise and give it to the next visitor, signed in or not.
  app.use("*", async (c, next) => {
    await next();
    if ([302, 303, 307].includes(c.res.status) && !c.res.headers.has("Cache-Control"))
      c.header("Cache-Control", "no-store");
    // Some networks in front of a site keep whatever doesn't say otherwise, even the admin. Only what
    // was made for everyone may be kept.
    if (
      !c.res.headers.has("Cloudflare-CDN-Cache-Control") &&
      !c.res.headers.get("Cache-Control")?.startsWith("public")
    )
      c.header("CDN-Cache-Control", "no-store");
  });
  // Browsers ask each time, and Cloudflare answers them if it's set up.
  const keptByCdn = (tags: readonly string[], seconds = cdnSeconds, always = false) => {
    const headers = cdn?.headers(tags, seconds, always) ?? {};
    return Object.keys(headers).length ? { "Cache-Control": "no-cache", ...headers } : {};
  };
  const showErrors = Boolean(options.showErrors) && !env.publicUrl?.startsWith("https:");
  // Members sign in only where the site can send them codes (see memberPages).
  const hasMembers = () => Boolean(mail && broker.members.settings());
  /** False, or the groups of the member who's signed in, which can be none (D-212). */
  const isMember = (c: Context): false | string[] => {
    const signedIn = mail && broker.members.session(getCookie(c, memberCookie) ?? "");
    return signedIn ? signedIn.groups : false;
  };
  /**
   * The page at an address, for someone who works here and may see all of it. Also at its old address,
   * or with a slash too many, since a visitor's answer doesn't lead to a page for the team.
   */
  const lookAt = (person: Principal, path: string): Doc | null => {
    const bare = path.replace(/\/+$/, "");
    try {
      for (const at of new Set([path, bare, `${bare}/`])) {
        let match = broker.resolvePath(person, at);
        if (match.kind === "redirect") match = broker.resolvePath(person, match.to);
        if (match.kind === "document")
          return broker.fieldAccess(person, { id: match.doc.id }).read === "all" ? match.doc : null;
      }
    } catch {
      // Their role doesn't let them read this kind of content.
    }
    return null;
  };
  // What a signed-in member gets is never kept, and the same address can show something else after
  // signing in or out, so nothing on the way may keep a guest's copy for someone else either.
  const pageHeaders = (forMember: unknown): Record<string, string> => ({
    ...publicHeaders,
    "Content-Type": "text/html; charset=utf-8",
    ...(forMember
      ? { "Cache-Control": "private, no-store", Vary: "Cookie" }
      : hasMembers()
        ? { "Cache-Control": "private, no-cache", Vary: "Cookie" }
        : {}),
  });
  const isApi = (c: Context) => /^\/(api\/v1\/|mcp$)/.test(new URL(c.req.url).pathname);
  handleErrors(app, log, showErrors, (c, err) => (isApi(c) ? apiProblem(err) : undefined));
  // A page the theme failed to draw, for whoever is building the theme.
  const failure = (c: Context, result: RenderResult) =>
    result.failure !== undefined && mayShowDetails(c, showErrors)
      ? developerPage(c, result.failure)
      : undefined;
  // Preview mode: a draft shown in place of its published version. Links inside the page keep
  // you in preview, so a draft menu or site setting can be tried on any page of the site.
  app.get("/_cf/preview.css", (c) =>
    c.body(previewCss, 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-cache",
    }),
  );
  app.get("/_preview/:id", async (c) => {
    const id = c.req.param("id");
    const token = c.req.query("token") ?? "";
    const by = c.req.query("by") ?? "";
    if (!checkToken(secret, "preview", `${id}:${by}`, token) || !broker.mayPreview(by, id)) {
      return sendProblem(
        c,
        problemFor(403, "This preview link has expired or is not valid. Ask for a new one."),
      );
    }
    const asked = c.req.query("path");
    const path = asked?.startsWith("/") && !asked.startsWith("//") ? asked : undefined;
    const result = await renderer.renderPreview(id, path);
    const failed = failure(c, result);
    if (failed) return failed;
    if (result.location?.startsWith("/") && !result.location.startsWith("//")) {
      return c.redirect(previewHref({ id, by, token }, result.location));
    }
    return c.body(
      withPreviewBar(withMediaPasses(withOrigin(result.html ?? "", c)), { id, by, token }, path),
      result.status as 200,
      {
        ...publicHeaders,
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        // Drafts must never be indexed or shared onward.
        "X-Robots-Tag": "noindex",
        "Referrer-Policy": "no-referrer",
        // Only the admin's own device preview may show a draft in a frame.
        "Content-Security-Policy": `${publicHeaders["Content-Security-Policy"]}; frame-ancestors 'self'`,
      },
    );
  });
  mountAdmin(app, {
    broker,
    secret,
    ...(offsite ? { offsite } : {}),
    ...(cdn ? { cdn: { clear: cdn.clear, look: cdn.look } } : {}),
    ...(updates
      ? {
          updates: {
            ...updates,
            install: installCommand(siteDir),
            ...(options.updater ? { updater: options.updater } : {}),
          },
        }
      : {}),
    sendWebhook: (id) => webhooks?.send(id) ?? Promise.resolve(),
    ...(mail
      ? {
          sendMail: (letter) => mail.send(letter),
          news: {
            preview: (origin) => news.preview(origin),
            test: async (to) => {
              const letter = await news.test(to);
              return letter && { problem: await mail.send(letter) };
            },
            color: () => renderer.accent(chosenDesign()),
          },
        }
      : {}),
    agentId: desktopAgentId,
    plugins,
    pluginErrors: () => [...pluginProblems.values()],
    pluginHasFolder: (name) => pluginVersions.hasFolder(name),
    pluginShelf: pluginVersions,
    themes,
    site: {
      render: (path) => renderer.render(path),
      css: () => renderer.css,
      options: () => renderer.options,
      themeId: () => renderer.themeId,
      recommends: () => renderer.recommends,
      places: () => renderer.places,
      showsComments: () => renderer.showsComments,
      showsMostRead: () => renderer.showsMostRead,
      blocks: () => renderer.blocks,
      brand: () => ({ title: renderer.siteInfo().title, logo: renderer.logo() }),
      renderWithDesign: (path, data) => renderer.renderWithDesign(path, data),
    },
    publicUrl,
  });
  if (mail) stopMailPages(app, { broker, secret, siteName });
  if (mail)
    subscribePages(app, {
      broker,
      secret,
      siteName,
      css: () => memberCss(renderer.css, chosenDesign()),
      flush: () => void mail.flush(),
      hasPage: (path) => renderer.pageAt(path, true) !== null,
    });
  if (mail)
    memberPages(app, {
      broker,
      secret,
      publicUrl,
      siteName,
      css: () => memberCss(renderer.css, chosenDesign()),
      send: (letter) => mail.send(letter),
      letter: letterTo,
      flush: () => void mail.flush(),
    });
  const gate = keyGate(broker, publicUrl);
  app.route("/api/v1", siteApi({ broker, gate, publicUrl }));
  if (!options.staticSite)
    app.route(
      "/mcp",
      agentAddress({
        broker,
        gate,
        secret,
        siteUrl: origin,
        version: options.version,
        log,
        blocks: () => renderer.blocks,
      }),
    );
  readingCounts(app, {
    broker,
    renderer,
    isMember,
    isTeam: (c) => Boolean(broker.sessionPrincipal(getCookie(c, sessionCookie) ?? "")),
  });
  pluginHooks(app, plugins);
  pluginForms(app, {
    plugins,
    pageAt: (path, c) => renderer.pageAt(path, isMember(c)),
    visitor: (c) => (hasMembers() ? (isMember(c) ? "member" : "guest") : null),
    member: (c) => {
      const signedIn = mail ? broker.members.session(getCookie(c, memberCookie) ?? "") : null;
      return signedIn ? { id: signedIn.member.id, email: signedIn.member.email } : null;
    },
    secure: publicUrl?.startsWith("https:") ?? false,
    headers: publicHeaders,
  });

  // Browsers ask again before each use, and a fingerprint lets the site answer "unchanged" in a few bytes.
  app.use("/_theme/styles.css", etag());
  app.use("/_theme/tokens.css", etag());
  app.get("/_theme/styles.css", (c) =>
    // Pages name the styles with their fingerprint, so that address never changes and can be kept.
    c.body(
      renderer.css,
      200,
      c.req.query("v") === renderer.cssVersion
        ? {
            "Content-Type": "text/css; charset=utf-8",
            "Cache-Control": "public, max-age=31536000, immutable",
          }
        : {
            "Content-Type": "text/css; charset=utf-8",
            "Cache-Control": "no-cache",
            ...keptByCdn([]),
          },
    ),
  );
  // The owner's design settings, as CSS variables that override the theme's defaults.
  app.get("/_theme/tokens.css", (c) =>
    c.body(chosenDesign(), 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-cache",
      ...keptByCdn(["type:design"]),
    }),
  );
  app.get("/_interactive/:name", (c) => {
    const name = c.req.param("name");
    const file = renderer.interactiveFile(name) ?? plugins.interactiveFile(name);
    if (!file) return c.notFound();
    return c.body(file.body, 200, {
      "Content-Type": file.type,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...file.headers,
    });
  });
  app.get("/_theme/fonts/:name", (c) => {
    const name = c.req.param("name");
    const font = renderer.font(name);
    if (!font) return c.notFound();
    // Pages and styles name each font with its fingerprint, so that address never changes.
    const current = c.req.query("v") === renderer.fontVersion(name);
    return c.body(new Uint8Array(font), 200, {
      "Content-Type": "font/woff2",
      // Interactive parts count as another website, and browsers ask for this for fonts.
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": current ? "public, max-age=31536000, immutable" : "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    });
  });
  app.get("/media/:id/:name", async (c) => {
    const id = c.req.param("id");
    const open = broker.mediaIsPublic(id);
    const groups = open ? false : isMember(c);
    if (!open && !(groups && broker.mediaIsForMembers(id, groups))) {
      const person = broker.sessionPrincipal(getCookie(c, sessionCookie) ?? "");
      const allowed =
        (person && broker.may(person, "see", "images")) ||
        checkToken(secret, "media", id, c.req.query("pass") ?? "");
      // The same answer as an image that doesn't exist, so an address can't be tested.
      if (!allowed) {
        c.header("Cache-Control", "no-store");
        return c.notFound();
      }
    }
    let file: { path: string; mime: string; filename: string };
    try {
      file = broker.mediaFile(mediaPrincipal, c.req.param("id"));
    } catch {
      return c.notFound();
    }
    const name = c.req.param("name");
    const sized = /^w(\d{2,4})\.webp$/.exec(name);
    const sizedPath = sized
      ? broker.mediaSizeFile(mediaPrincipal, c.req.param("id"), Number(sized[1]))
      : null;
    if (file.filename !== name && !sizedPath) return c.notFound();
    return c.body(await readFile(sizedPath ?? file.path), 200, {
      "Content-Type": sizedPath ? "image/webp" : file.mime,
      // A media id always names the same bytes, so browsers may keep it forever. Shared caches ask
      // again after an hour, so one taken off the site doesn't stay there.
      "Cache-Control": open
        ? "public, max-age=31536000, s-maxage=3600, immutable"
        : "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
  });
  app.get("/robots.txt", (c) =>
    c.text(
      `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /_preview/\nDisallow: /_p/\nDisallow: /_hook/\nDisallow: /api/\n\nSitemap: ${origin(c)}/sitemap.xml\n`,
    ),
  );
  // Browsers ask for this by themselves. A site without an icon of its own shows ContentFlurry's.
  app.get("/favicon.ico", (c) => {
    const icon = renderer.siteIcon();
    c.header("Cache-Control", "public, max-age=3600");
    if (icon) return c.redirect(icon, 302);
    return c.body(logoIcon, 200, { "Content-Type": "image/svg+xml" });
  });
  app.get("/sitemap.xml", (c) =>
    c.body(withOrigin(sitemap(renderer.sitemapEntries()), c), 200, {
      "Content-Type": "application/xml; charset=utf-8",
    }),
  );
  app.get("/feed.xml", (c) =>
    c.body(withOrigin(rssFeed(renderer.siteInfo(), renderer.feedItems()), c), 200, {
      "Content-Type": "application/rss+xml; charset=utf-8",
    }),
  );
  // WordPress's feed addresses, which feed readers already follow.
  // And their sitemaps'. A comments feed has no match, so it's the site's feed.
  for (const old of ["/wp-sitemap.xml", "/sitemap_index.xml"]) {
    app.get(old, (c) => c.redirect("/sitemap.xml", 301));
  }
  for (const old of ["/feed", "/feed/", "/rss", "/rss/", "/comments/feed", "/comments/feed/"]) {
    app.get(old, (c) => c.redirect("/feed.xml", 301));
  }
  // A feed for each category and tag, next to its page.
  app.get("/:page{.+}/feed.xml", (c, next) => {
    const page = new URL(c.req.url).pathname.slice(0, -"/feed.xml".length);
    const feed = renderer.feedAt(page);
    if (!feed) return next();
    return c.body(withOrigin(rssFeed(feed, feed.items, feed.url), c), 200, {
      "Content-Type": "application/rss+xml; charset=utf-8",
    });
  });
  for (const old of ["/:page{.+}/feed", "/:page{.+}/feed/"]) {
    app.get(old, (c, next) => {
      const feed = renderer.feedAt(new URL(c.req.url).pathname.replace(/\/feed\/?$/, ""));
      return feed ? c.redirect(feedUrl(feed.url), 301) : next();
    });
  }
  app.get("/llms.txt", (c, next) => {
    const sections = renderer.guideForAgents();
    if (!sections) return next();
    return c.text(withOrigin(llmsTxt(renderer.siteInfo(), sections), c));
  });
  app.get("/search", async (c) => {
    const member = isMember(c);
    const result = await renderer.renderSearch(
      c.req.query("q") ?? "",
      Number(c.req.query("show")) || undefined,
      undefined,
      member,
    );
    const failed = failure(c, result);
    if (failed) return failed;
    return c.body(withOrigin(result.html ?? "", c), result.status as 200, {
      ...pageHeaders(member),
      // Result pages are endless and thin; search engines should index the articles instead.
      "X-Robots-Tag": "noindex",
    });
  });
  app.get("*", async (c) => {
    const url = new URL(c.req.url);
    // WordPress searched at /?s=words; send old links and bookmarks to the search page.
    const wpSearch = url.pathname === "/" ? url.searchParams.get("s") : null;
    if (wpSearch !== null) return c.redirect(`/search?q=${encodeURIComponent(wpSearch)}`, 301);
    let forMember = isMember(c);
    const changes = renderer.changes;
    const address = url.pathname + url.search;
    let result = await renderer.render(address, undefined, forMember);
    if (result.status === 404) {
      // People who work on the site can open what visitors can't.
      const person = broker.sessionPrincipal(getCookie(c, sessionCookie) ?? "");
      const doc = person && lookAt(person, url.pathname);
      if (doc?.audience === "team") {
        const shown = await renderer.renderForTeam(doc, url.search);
        return (
          failure(c, shown) ??
          c.body(withMediaPasses(withOrigin(shown.html ?? "", c)), shown.status as 200, {
            ...pageHeaders(true),
            "X-Robots-Tag": "noindex",
          })
        );
      }
      if (doc?.audience === "members") {
        forMember = doc.group ? [doc.group] : [];
        result = await renderer.render(address, undefined, forMember);
      } else if (result.private && forMember) {
        // Signed in, but not in the group it's kept for.
        c.header("Cache-Control", "private, no-store");
        c.header("X-Robots-Tag", "noindex");
        const kept = broker.groupAt(url.pathname);
        const group = kept ? broker.groups.get(kept) : null;
        return plainPage(c, {
          siteName: renderer.siteInfo().title,
          title: group ? `For ${group.label}` : "For members",
          css: "/account/style.css",
          status: 403,
          body: page`<h1>${group ? `This page is for ${group.label}` : "This page isn't open to you"}</h1>
            ${group?.join ? page`<p><a class="button" href="${group.join}">How to join</a></p>` : page`<p class="soft">Ask whoever runs the site.</p>`}`,
        });
      } else if (result.private && hasMembers()) {
        c.header("Cache-Control", "private, no-store");
        c.header("X-Robots-Tag", "noindex");
        const next = encodeURIComponent(url.pathname + url.search);
        return c.redirect(`/account/sign-in?next=${next}`, 303);
      }
    }
    const failed = failure(c, result);
    if (failed) return failed;
    if (result.location) {
      // Search engines still take a 301 as moved for good, but a browser asks again within the hour,
      // since the owner can change addresses again, and without this it would keep it forever.
      c.header("Cache-Control", "public, max-age=3600");
      return c.redirect(result.location, result.status as 301);
    }
    // At an address without a page, someone who works here may find one for the team.
    const kept =
      forMember || result.status === 404
        ? {}
        : keptByCdn(
            result.tags,
            renderer.mayKeep(result, changes, cdnSeconds),
            // Anything on the site can matter to a part that's drawn again.
            Boolean(result.fresh),
          );
    const html = withOrigin(result.html ?? "", c);
    // A page for everyone is the same for whoever asks, signed in or not, so a network in front of
    // the site may keep it a minute, and a browser asks whether it changed (D-203). Cloudflare, when
    // it's set up, is told of each change instead.
    const shared = !forMember && result.status === 200 && !Object.keys(kept).length;
    if (!shared) return c.body(html, result.status as 200, { ...kept, ...pageHeaders(forMember) });
    const tag = `"${createHash("sha256").update(html).digest("base64url").slice(0, 27)}"`;
    const headers = {
      ...publicHeaders,
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": `public, max-age=0, s-maxage=${sharedSeconds}`,
      ETag: tag,
    };
    const asked = c.req.header("if-none-match") ?? "";
    if (asked.split(",").some((t) => t.trim().replace(/^W\//, "") === tag))
      return c.body(null, 304, headers);
    return c.body(html, 200, headers);
  });
  // The first time at once, for what came due while the site was off.
  timers.every(
    30 * seconds,
    "Publishing on schedule",
    () => {
      // With pages kept elsewhere, nobody may ask for one, which is when this is noticed otherwise.
      if (broker.cdnOn()) renderer.checkOutside();
      for (const r of broker.publishDue()) {
        if (r.published) log.info("Published on schedule", { id: r.id });
        else if (r.error)
          log.error("Didn't publish on schedule", { id: r.id, ...errorFields(r.error) });
        else log.warn("Didn't publish on schedule", { id: r.id, reason: r.reason });
      }
    },
    { after: 0 },
  );
  timers.every(10 * minutes, "Working out what's read most", () => broker.insights.rank(), {
    after: 0,
  });
  // Personal data past its stated lifetime (see the Privacy page) goes before the backup is taken,
  // and whether or not backups are on or work.
  timers.every(
    1 * hours,
    "Removing what's old",
    () => {
      const removed = {
        activity: broker.pruneActivity(),
        "sign-ins and links": broker.pruneSignIns(),
        trash: broker.pruneTrash(),
        "messages and jobs": broker.tidyQueues(),
        "plugins' requests": broker.prunePluginCalls(),
        views: broker.views.prune(),
        "things kept for visitors": broker.remembered.prune(),
        "places in groups that ended": broker.groups.prune(),
        "people plugins kept": broker.users.prune(),
        "items about people": broker.pruneKeptAbout(),
        "subscribers who never confirmed": broker.subscribers.prune(),
      };
      for (const [what, count] of Object.entries(removed))
        if (count) log.info(`Removed old ${what}`, { count });
    },
    { after: 0 },
  );
  if (!options.noBackups)
    timers.every(
      1 * hours,
      "The daily backup",
      () => {
        const b = broker.backupIfDue();
        if (b) log.info("Backed up the site", { backup: b.name });
      },
      { after: 0 },
    );
  // Also when no backup was due: the last one may not have arrived yet. A little later, so a command
  // that only opens the site for a moment doesn't send anything.
  if (offsite)
    timers.every(1 * hours, "Sending backups", async () => void (await offsite.send()), {
      after: 10 * seconds,
    });

  // Smaller copies of images that don't have them yet (older uploads and imports), in the background.
  const filling = new AbortController();
  if (!options.staticSite) {
    void fillMediaSizes(broker, filling.signal)
      .then((count) => {
        if (count) log.info("Made smaller copies of images", { count });
      })
      .catch((err: unknown) =>
        log.error("Couldn't make smaller copies of images", {
          ...errorFields(err),
        }),
      );
  }

  const close = () => {
    filling.abort();
    timers.stop();
    plugins.stop();
    offsite?.stop();
    cdn?.stop();
    stopWatching?.();
    stopPlugins?.();
    stopTheme?.();
    errors?.flush();
    db.close();
  };
  return {
    app,
    broker,
    renderer,
    secret,
    dataDir,
    plugins,
    themes,
    pluginVersions,
    ...(runPluginJobs ? { runPluginJobs } : {}),
    publicUrl,
    close,
  };
}
