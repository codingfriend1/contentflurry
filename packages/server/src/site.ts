import { existsSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { mountAdmin, sessionCookie } from "@contentflurry/admin";
import {
  Broker,
  ContentFlurryError,
  Counter,
  can,
  checkToken,
  designCss,
  type Env,
  ErrorLog,
  ensureSecret,
  errorFields,
  fillMediaSizes,
  imageWorker,
  isContentFlurryError,
  keepCrashes,
  keepErrors,
  type Logger,
  loadConfig,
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
import { logActivity, logRequests } from "./access-log.ts";
import { apiProblem, keyGate, siteApi } from "./api.ts";
import { type Cdn, type CdnRequest, cdnSeconds, startCdn } from "./cdn.ts";
import { developerPage, handleErrors, mayShowDetails, sendProblem } from "./errors.ts";
import { type Mailer, type SendMail, startMail } from "./mail.ts";
import { agentAddress } from "./mcp.ts";
import { memberLetter } from "./member-letters.ts";
import { helpLink, memberCookie, memberPages } from "./member-pages.ts";
import { memberCss } from "./member-styles.ts";
import { type Offsite, startOffsite } from "./offsite.ts";
import { sendOutside } from "./outbound.ts";
import { type PluginJobs, startPluginJobs } from "./plugin-jobs.ts";
import { SitePlugins } from "./plugin-versions.ts";
import { type PluginChange, watchPlugins } from "./plugin-watch.ts";
import type { S3Options } from "./s3.ts";
import { SiteThemes } from "./themes.ts";
import { startUpdates, type Updater } from "./updates.ts";
import { limitBodies, noteVisitors, visitorOf } from "./visitors.ts";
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
  pluginJobs?: PluginJobs;
  /** The public address from CONTENTFLURRY_PUBLIC_URL or the config, if either is set. */
  publicUrl: string | undefined;
  /** Stops the site's timers and closes its database, for hosts that start and stop sites. */
  close(): void;
}

const previewCss = `.cf-preview-bar{position:sticky;top:0;z-index:2147483647;display:flex;gap:.75rem;justify-content:center;align-items:center;flex-wrap:wrap;padding:.5rem 1rem;background:#2f6f5e;color:#fff;font:14px/1.4 system-ui,sans-serif;text-align:center}.cf-preview-bar a{color:#fff;font-weight:600;text-decoration:underline}`;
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
    id: "newsletter",
    pkg: "@contentflurry/plugin-newsletter",
    label: "Newsletter signup",
    blurb:
      "A form at the bottom of every page that collects email addresses. You send the newsletter yourself, with the email service you like.",
  },
  {
    id: "mailerlite",
    pkg: "@contentflurry/plugin-mailerlite",
    label: "MailerLite",
    blurb:
      "Adds people who sign up with the Newsletter signup plugin to your list in MailerLite, a service that sends newsletters. You need an account there.",
  },
  {
    id: "related-posts",
    pkg: "@contentflurry/plugin-related-posts",
    label: "Related posts",
    blurb:
      "Shows a few posts about the same things under each post, going by the tags and categories they share.",
  },
  {
    id: "book",
    pkg: "@contentflurry/plugin-book",
    label: "Books",
    blurb:
      "Books made of chapters, with a contents list on each book and links from one chapter to the next. You write them like posts.",
  },
  {
    id: "contact",
    pkg: "@contentflurry/plugin-contact",
    label: "Contact form",
    blurb: "A form on your contact page, so people can write to you without seeing your address.",
    page: { title: "Contact", slugs: ["contact", "contact-us"] },
  },
  {
    id: "weekly-summary",
    pkg: "@contentflurry/plugin-weekly-summary",
    label: "Weekly summary",
    blurb:
      "An email every Monday with the posts that went live last week, and ones that turned a year old. Your site needs email for it.",
  },
  {
    id: "slack",
    pkg: "@contentflurry/plugin-slack",
    label: "Slack",
    blurb: "Posts in a Slack channel when a post goes live, so your team knows.",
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
  grants: ["content:read:design"],
};

const mediaPrincipal: Principal = {
  id: "system:media",
  kind: "system",
  name: "Image server",
  grants: ["media:read"],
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
  /** How mail goes out, for tests. */
  sendMail?: SendMail;
  /**
   * Show the full error in the browser, to someone on this computer (see `mayShowDetails`). Only
   * `contentflurry dev` turns it on.
   */
  showErrors?: boolean;
  /**
   * Use changes to plugin folders as they're saved, and hear about each. Only `contentflurry dev`
   * turns it on. A failing plugin also stays on then, so its author can keep trying.
   */
  onPluginChange?: (change: PluginChange) => void;
}

export async function createSite(
  siteDir: string,
  env: Env,
  serverLog: Logger,
  options: SiteOptions = {},
): Promise<Site> {
  const config = await loadConfig(siteDir);
  const dataDir = resolve(siteDir, env.dataDir);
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
  const db = openDatabase(join(dataDir, "site.db"));
  const broker = new Broker({
    db,
    types: config.types,
    defaultLocale: config.site.defaultLocale,
    siteUrl: env.publicUrl ?? config.site.url,
    mediaDir: join(dataDir, "media"),
    backupDir: join(dataDir, "backups"),
    keepVersions: config.site.keepVersions,
    keepActivityDays: config.site.keepActivityDays,
    onActivity: logActivity(log),
    ...(errors ? { errorLog: errors } : {}),
    confirmChanges: !options.noConfirm,
  });
  const pruned = broker.pruneAllVersions();
  if (pruned) log.info("Removed old versions", { count: pruned, keep: config.site.keepVersions });
  // The settings file may have changed since last time. The site still starts if this can't be done,
  // such as with a full disk: nothing is lost, and it's tried again at the next start.
  try {
    const fitted = broker.fitContent();
    if (fitted)
      log.info("Moved content to its types' new fields, after a backup", { items: fitted });
  } catch (err) {
    log.error("Couldn't move content to its types' new fields", { error: String(err) });
  }
  // Only a plugin added in the admin has a base; a new version of a folder's plugin doesn't.
  const added = () =>
    broker.activePluginVersions().flatMap((v) => {
      const from = v.source
        ? `${v.source.package} from npm`
        : "a plugin that comes with ContentFlurry";
      return v.base ? [[from, v.name] as const] : [];
    });
  for (const [entry, name] of [...folderNames]) {
    try {
      refuseTaken(entry, name, added());
    } catch (err) {
      notLoaded(entry, err);
      folderNames.delete(entry);
      loaded.splice(
        loaded.findIndex((plugin) => plugin.info.name === name),
        1,
      );
    }
  }
  // Plugin data (e.g. newsletter subscribers) stays away from AI agents unless the owner allows it.
  broker.setPluginTypes(pluginTypes(loaded));
  const secret = ensureSecret(dataDir, env.secret);
  const plugins = new PluginHost({
    broker,
    plugins: loaded,
    log,
    keepOn: Boolean(options.onPluginChange),
    siteUrl: env.publicUrl ?? config.site.url,
    outside:
      options.staticSite || options.noPluginRequests
        ? undefined
        : { secret, request: options.requestOutside ?? sendOutside },
  });
  const pluginVersions = new SitePlugins({
    broker,
    host: plugins,
    folders: loaded,
    log,
    shelf: builtInPlugins.map((b) => ({ ...b, folder: themeDir(siteDir, b.pkg) })),
    // Only where ContentFlurry itself comes from npm: not on the demo or in a static copy.
    ...(options.version ? { npm: options.askNpm ?? fetch } : {}),
  });
  await pluginVersions.start();
  const themes = new SiteThemes({
    broker,
    folder: themeDir(siteDir, config.theme),
    log,
    gallery: builtInThemes.map((t) => ({ ...t, folder: themeDir(siteDir, t.pkg) })),
    ...(options.version ? { npm: options.askNpm ?? fetch } : {}),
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
    slots: (slot, path, page, inText) => plugins.renderSlot(slot, path, page, inText),
    pieces: (plugin, slot, path, page) => plugins.renderInText(plugin, slot, path, page),
    staticSite: options.staticSite ?? false,
  });
  themes.attach(renderer);
  const stopPlugins = options.onPluginChange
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
          tell: options.onPluginChange,
          log,
        },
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

  const pluginJobs = options.staticSite ? undefined : startPluginJobs({ broker, plugins, log });
  const webhooks =
    options.staticSite || options.noWebhooks
      ? undefined
      : startWebhooks({ broker, secret, siteUrl: publicUrl, log });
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
        ...(options.askNpm ? { fetch: options.askNpm } : {}),
        also: async () => {
          await pluginVersions.checkAllNpm();
          await themes.checkNpmDaily();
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
    });
  };
  const mail: Mailer | undefined =
    options.staticSite || options.noMail
      ? undefined
      : startMail({
          broker,
          secret,
          siteUrl,
          siteName,
          memberLetter: letterTo,
          log,
          ...(options.sendMail ? { sender: options.sendMail } : {}),
        });
  const chosenDesign = () => {
    const design = broker.query(designPrincipal, "design", { limit: 1 })[0];
    return designCss(
      { ...design?.data, options: themeSettingsFor(design?.data, renderer.themeId) },
      renderer.options,
    );
  };
  const app = new Hono();
  noteVisitors(app, env.proxies ?? 0);
  logRequests(app, log);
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
  const isMember = (c: Context) =>
    Boolean(mail && broker.members.session(getCookie(c, memberCookie) ?? ""));
  const mayLook = (person: Principal, path: string) => {
    try {
      const match = broker.resolvePath(person, path);
      return (
        match.kind === "document" && broker.fieldAccess(person, { id: match.doc.id }).read === "all"
      );
    } catch {
      return false; // Their role doesn't let them read this kind of content.
    }
  };
  // What a signed-in member gets is never kept, and the same address can show something else after
  // signing in or out, so nothing on the way may keep a guest's copy for someone else either.
  const pageHeaders = (forMember: boolean): Record<string, string> => ({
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
    ...(mail ? { sendMail: (letter) => mail.send(letter) } : {}),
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
      blocks: () => renderer.blocks,
      renderWithDesign: (path, data) => renderer.renderWithDesign(path, data),
    },
    publicUrl,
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
  // Plugin routes: forms on the site post here. Only same-site posts, small bodies and a few a minute
  // per visitor; the plugin gets the form fields and nothing about the visitor.
  const sent = new Counter(10);
  app.post("/_p/:plugin/:route", async (c) => {
    const name = c.req.param("plugin");
    const route = c.req.param("route");
    const handler = plugins.routeHandler(name, route);
    if (!handler || !plugins.isActive(name)) return c.notFound();
    const origin = c.req.header("origin") ?? c.req.header("referer") ?? "";
    let sameSite = false;
    try {
      sameSite = new URL(origin).host === c.req.header("host");
    } catch {}
    if (!sameSite)
      return sendProblem(c, problemFor(403, "This form must be sent from the site itself."));
    const visitor = `${name}:${visitorOf(c)}`;
    if (sent.full(visitor)) return sendProblem(c, problemFor(429));
    sent.add(visitor);
    const body = await c.req.parseBody();
    const form: Record<string, string> = {};
    for (const [k, v] of Object.entries(body))
      if (typeof v === "string") form[k] = v.slice(0, 5000);
    let result: unknown;
    try {
      result = await plugins.call(name, handler, { route, form }, { visitor: true });
    } catch {
      return c.html(
        messagePage("Sorry, that didn't work. Please try again later.", "/"),
        500,
        publicHeaders,
      );
    }
    const r = (result ?? {}) as { redirect?: unknown; message?: unknown; back?: unknown };
    const isPath = (v: unknown): v is string => typeof v === "string" && /^\/(?!\/)/.test(v);
    if (isPath(r.redirect)) return c.redirect(r.redirect, 303);
    const back = isPath(r.back) ? r.back : sameSitePath(origin);
    return c.html(
      messagePage(typeof r.message === "string" ? r.message : "Done.", back),
      200,
      publicHeaders,
    );
  });

  app.get("/_theme/styles.css", (c) =>
    c.body(renderer.css, 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-cache",
      ...keptByCdn([]),
    }),
  );
  // The owner's design settings, as CSS variables that override the theme's defaults.
  app.get("/_theme/tokens.css", (c) =>
    c.body(chosenDesign(), 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-cache",
      ...keptByCdn(["type:design"]),
    }),
  );
  app.get("/_theme/interactive/:name", (c) => {
    const file = renderer.interactiveFile(c.req.param("name"));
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
    const font = renderer.font(c.req.param("name"));
    if (!font) return c.notFound();
    return c.body(new Uint8Array(font), 200, {
      "Content-Type": "font/woff2",
      // A theme's interactive parts count as another website, and browsers ask for this for fonts.
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    });
  });
  app.get("/media/:id/:name", async (c) => {
    const id = c.req.param("id");
    const open = broker.mediaIsPublic(id);
    if (!open && !(broker.mediaIsForMembers(id) && isMember(c))) {
      const person = broker.sessionPrincipal(getCookie(c, sessionCookie) ?? "");
      const allowed =
        (person && can(person, "media:read")) ||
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
      `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /_preview/\nDisallow: /_p/\nDisallow: /api/\n\nSitemap: ${origin(c)}/sitemap.xml\n`,
    ),
  );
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
  for (const old of ["/feed", "/feed/", "/rss", "/rss/"]) {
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
    let result = await renderer.render(url.pathname, undefined, forMember);
    if (result.private) {
      // People who work on the site can look at these pages without being members.
      const person = broker.sessionPrincipal(getCookie(c, sessionCookie) ?? "");
      if (person && mayLook(person, url.pathname)) {
        forMember = true;
        result = await renderer.render(url.pathname, undefined, true);
      } else if (hasMembers()) {
        c.header("Cache-Control", "private, no-store");
        c.header("X-Robots-Tag", "noindex");
        const next = encodeURIComponent(url.pathname + url.search);
        return c.redirect(`/account/sign-in?next=${next}`, 303);
      }
    }
    const failed = failure(c, result);
    if (failed) return failed;
    if (result.location) return c.redirect(result.location, result.status as 301);
    const kept = forMember
      ? {}
      : keptByCdn(
          result.tags,
          renderer.mayKeep(result, changes, cdnSeconds),
          // Anything on the site can matter to a part that's drawn again.
          Boolean(result.fresh),
        );
    return c.body(withOrigin(result.html ?? "", c), result.status as 200, {
      ...kept,
      ...pageHeaders(forMember),
    });
  });
  // Scheduled publishing: check every 30 seconds, and once now for anything due while the site was off.
  const publishDue = () => {
    try {
      // With pages kept elsewhere, nobody may ask for one, which is when this is noticed otherwise.
      if (broker.cdnOn()) renderer.checkOutside();
      for (const r of broker.publishDue()) {
        if (r.published) log.info("Published on schedule", { id: r.id });
        else if (r.error)
          log.error("Didn't publish on schedule", { id: r.id, ...errorFields(r.error) });
        else log.warn("Didn't publish on schedule", { id: r.id, reason: r.reason });
      }
    } catch (err) {
      log.error("Scheduled publishing failed", {
        ...errorFields(err),
      });
    }
  };
  publishDue();
  // unref: the timer alone never keeps the process (or a test) running.
  const publishTimer = setInterval(publishDue, 30_000).unref();

  // A daily backup: checked hourly, and at start for a site that was off when one was due.
  const backupIfDue = () => {
    try {
      const b = broker.backupIfDue();
      if (b) log.info("Backed up the site", { backup: b.name });
      // Also when none was due: the last one may not have arrived yet. A little later, so a command
      // that only opens the site for a moment doesn't send anything.
      setTimeout(() => void offsite?.send(), 10_000).unref();
    } catch (err) {
      log.error("Automatic backup failed", {
        ...errorFields(err),
      });
    }
  };
  // Personal data past its stated lifetime (see the Privacy page) goes before the backup is taken,
  // and whether or not backups are on or work.
  const tidy = () => {
    try {
      const activity = broker.pruneActivity();
      if (activity) log.info("Removed old activity", { count: activity });
      const signIns = broker.pruneSignIns();
      if (signIns) log.info("Removed ended sign-ins and used links", { count: signIns });
      const trash = broker.pruneTrash();
      if (trash) log.info("Deleted what was in the trash for 30 days", { count: trash });
      const messages = broker.pruneDeliveries();
      if (messages) log.info("Removed old webhook messages", { count: messages });
      const jobs = broker.prunePluginJobs();
      if (jobs) log.info("Forgot what plugins couldn't finish a month ago", { count: jobs });
      const calls = broker.prunePluginCalls();
      if (calls) log.info("Removed the week-old list of plugins' requests", { count: calls });
      const unsent = broker.pruneMail();
      if (unsent)
        log.warn("Gave up on messages to the owner that couldn't be sent", { count: unsent });
    } catch (err) {
      log.error("Couldn't remove old activity and sign-ins", {
        ...errorFields(err),
      });
    }
  };
  tidy();
  const tidyTimer = setInterval(tidy, 3_600_000).unref();
  let backupTimer: ReturnType<typeof setInterval> | undefined;
  if (!options.noBackups) {
    backupIfDue();
    backupTimer = setInterval(backupIfDue, 3_600_000).unref();
  }

  // Images stored before uploads removed photo locations are cleaned once.
  try {
    const stripped = broker.stripStoredLocations(imageWorker);
    if (stripped) log.info("Removed location data from images", { count: stripped });
  } catch (err) {
    log.error("Couldn't remove location data from images", {
      ...errorFields(err),
    });
  }

  // Smaller copies of images that don't have them yet (older uploads and imports), in the background.
  if (!options.staticSite) {
    void fillMediaSizes(broker)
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
    webhooks?.stop();
    pluginJobs?.stop();
    plugins.stop();
    mail?.stop();
    offsite?.stop();
    cdn?.stop();
    updates?.stop();
    clearInterval(publishTimer);
    stopWatching?.();
    stopPlugins?.();
    errors?.flush();
    clearInterval(tidyTimer);
    if (backupTimer) clearInterval(backupTimer);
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
    ...(pluginJobs ? { pluginJobs } : {}),
    publicUrl,
    close,
  };
}

const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function sameSitePath(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return "/";
  }
}

// A plain page for a plugin's reply, written by core so the plugin can't add markup to it.
function messagePage(message: string, back: string): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(message.slice(0, 80))}</title><link rel="stylesheet" href="/_theme/styles.css"><body><main class="wrap narrow empty"><p>${escapeHtml(message.slice(0, 500))}</p><p><a href="${escapeHtml(back)}">Go back</a></p></main></body></html>`;
}
