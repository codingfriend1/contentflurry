import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  Broker,
  createBackup,
  type Env,
  ErrorLog,
  ensureSecret,
  keepCrashes,
  keepErrors,
  type Logger,
  loadConfig,
  type MemberMail,
  openDatabase,
} from "@contentflurry/core";
import { sendOutside } from "@contentflurry/outbound";
import { type OutsideRequest, PluginHost } from "@contentflurry/plugins";
import { Renderer } from "@contentflurry/render";
import type { S3Options } from "@contentflurry/storage";
import type { Hono } from "hono";
import { type Cdn, type CdnRequest, startCdn } from "./background/cdn.ts";
import { fillSizes, startChores } from "./background/chores.ts";
import { type Mailer, type SendMail, startMail } from "./background/mail.ts";
import { type Offsite, startOffsite } from "./background/offsite.ts";
import { startTimers } from "./background/timers.ts";
import { startUpdates, type Updater } from "./background/updates.ts";
import { startWebhooks } from "./background/webhooks.ts";
import type { Broken } from "./extensions/extensions.ts";
import { FolderPlugins } from "./extensions/folder-plugins.ts";
import { type FolderChange, watchTheme } from "./extensions/folder-watch.ts";
import type { NpmKeys } from "./extensions/npm-signature.ts";
import { startPluginJobs } from "./extensions/plugin-jobs.ts";
import { SitePlugins } from "./extensions/plugins.ts";
import { builtInPlugins, builtInThemes, installCommand, themeDir } from "./extensions/shelf.ts";
import { SiteThemes } from "./extensions/themes.ts";
import { stopLink } from "./members/comment-pages.ts";
import { memberLetter } from "./members/member-letters.ts";
import { helpLink } from "./members/member-pages.ts";
import { News } from "./members/news.ts";
import { subscribeForm } from "./members/subscribe-pages.ts";
import { logActivity } from "./middleware/access-log.ts";
import { answerRequests } from "./requests.ts";
import { ownVersion } from "./version.ts";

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
  /** Themes and plugins that don't work with this version, so an update can go back (D-240). */
  broken(): Broken[];
  /**
   * Starts no more jobs, and waits for the ones under way, such as an email being sent, for this long at
   * most. Pages still work. `close` comes after it.
   */
  finish(limitMs: number): Promise<void>;
  /** Stops the site's timers and closes its database, for hosts that start and stop sites. */
  close(): void;
}

/**
 * One option for each part of the site. Leave one out for the usual. `false` turns a part off, as the
 * demo does for anything a visitor could aim at someone else. A function stands in for how the part
 * reaches the world, for tests.
 */
export interface SiteOptions {
  /** Render for `contentflurry export`: no search box, forms or plugin slots, and nothing runs by itself. */
  staticSite?: boolean;
  /** The daily backup, and where backups are kept off the server. */
  backups?: false | { storage?: S3Options };
  /** The owner's list of errors. */
  errorLog?: false;
  /** Asking people to confirm it's them before sensitive changes. The demo has no passkeys. */
  confirm?: false;
  /** Webhooks, which a demo visitor could point at anyone. */
  webhooks?: false;
  /** How plugins contact other services. */
  outside?: false | OutsideRequest;
  /** How email goes out. `false` sends none, and doesn't offer to set it up. */
  mail?: false | SendMail;
  /** A content delivery network, and how Cloudflare and the site's own address are asked. */
  cdn?: false | CdnRequest;
  /**
   * Where ContentFlurry itself comes from npm: this version, what installs a newer one, and how npm is
   * asked. Without it, the admin doesn't offer updates, also not of themes and plugins from npm.
   */
  updates?: { version: string; install?: Updater; npm?: typeof fetch; npmKeys?: NpmKeys };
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

/** Open the site in a folder: read its settings, get every part ready, and say who answers what. */
export async function createSite(
  siteDir: string,
  env: Env,
  serverLog: Logger,
  options: SiteOptions = {},
): Promise<Site> {
  const config = await loadConfig(siteDir);
  const dataDir = resolve(siteDir, env.dataDir);
  const places = { mediaDir: join(dataDir, "media"), backupDir: join(dataDir, "backups") };
  // It holds people's addresses, so nobody else with an account on the same server can open it.
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  // Everything logged as an error is also kept for the owner's Errors page.
  const errors =
    options.errorLog === false ? undefined : new ErrorLog(join(dataDir, "errors.json"));
  const log = errors ? keepErrors(serverLog, errors) : serverLog;
  const stopWatching = errors && keepCrashes(errors);
  const folders = new FolderPlugins(siteDir, config.plugins, log);
  await folders.load();
  const db = openDatabase(join(dataDir, "site.db"), (before) => {
    const { name } = createBackup(before, places, "before-update", new Date());
    log.info("Backed up the site, to bring its database up to date", { backup: name });
  });
  const secret = ensureSecret(dataDir, env.secret);
  const broker = new Broker({
    db,
    secret,
    types: config.content,
    peopleFields: config.people.fields,
    defaultLocale: config.site.defaultLocale,
    siteUrl: env.publicUrl ?? config.site.url,
    ...places,
    keepVersions: config.site.keepVersions,
    keepActivityDays: config.site.keepActivityDays,
    onActivity: logActivity(log),
    ...(errors ? { errorLog: errors } : {}),
    confirmChanges: options.confirm !== false,
  });
  const pruned = broker.history.prune();
  if (pruned) log.info("Removed old versions", { count: pruned, keep: config.site.keepVersions });
  folders.register(broker);
  const plugins = new PluginHost({
    broker,
    plugins: folders.loaded,
    log,
    keepOn: Boolean(options.onFolderChange),
    siteUrl: env.publicUrl ?? config.site.url,
    outside:
      options.staticSite || options.outside === false
        ? undefined
        : { secret, request: options.outside ?? sendOutside },
  });
  // Only where ContentFlurry itself comes from npm: not on the demo or in a static copy.
  const { updates: fromNpm } = options;
  const npm = fromNpm ? { npm: fromNpm.npm ?? fetch, npmKeys: fromNpm.npmKeys } : {};
  const pluginVersions = new SitePlugins({
    broker,
    host: plugins,
    folders: folders.loaded,
    log,
    shelf: builtInPlugins.map((b) => ({ ...b, folder: themeDir(siteDir, b.pkg) })),
    ...npm,
  });
  await pluginVersions.start();
  // The settings file or a plugin may have changed since last time. The site still starts if this can't
  // be done, such as with a full disk: nothing is lost, and it's tried again at the next start.
  try {
    const fitted = broker.fitting.apply();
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
    options.staticSite || options.cdn === false
      ? undefined
      : startCdn({ broker, secret, log, ...(options.cdn ? { send: options.cdn } : {}) });
  const renderer = new Renderer({
    broker,
    ...(cdn ? { onPurge: cdn.changed } : {}),
    theme: themes.live(),
    log,
    slots: async (slot, path, page, inText, visitor) => {
      const drawn = await plugins.widgets.draw(slot, path, page, inText, visitor);
      // Pages without the form carry the tag too, so turning it on draws them again.
      const here = options.mail !== false && broker.subscribers.settings()?.place === slot;
      return {
        ...drawn,
        html: (here ? subscribeForm(broker) : "") + drawn.html,
        tags: [...drawn.tags, "subscribers"],
      };
    },
    pieces: (plugin, name, path, page, visitor) =>
      plugins.widgets.drawInText(plugin, name, path, page, visitor),
    notes: (page, texts, draft) => plugins.notes.find(page, texts, draft),
    staticSite: options.staticSite ?? false,
  });
  themes.attach(renderer);
  const stopPlugins = options.onFolderChange
    ? folders.watch({ broker, pluginVersions, renderer, tell: options.onFolderChange })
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
  const timers = startTimers(log);
  const runPluginJobs = options.staticSite
    ? undefined
    : startPluginJobs({ broker, plugins, log, timers });
  const webhooks =
    options.staticSite || options.webhooks === false
      ? undefined
      : startWebhooks({ broker, secret, siteUrl: publicUrl, log, timers });
  const offsite: Offsite | undefined =
    options.staticSite || options.backups === false
      ? undefined
      : startOffsite({
          broker,
          secret,
          log,
          ...(options.backups?.storage ? { s3: options.backups.storage } : {}),
        });
  const updates = fromNpm
    ? startUpdates({
        broker,
        version: fromNpm.version,
        log,
        timers,
        ...(fromNpm.npm ? { fetch: fromNpm.npm } : {}),
        also: async () => {
          await pluginVersions.checkAllNpm();
          await themes.checkAllNpm();
        },
      })
    : undefined;
  const siteUrl = () => (publicUrl ?? `http://localhost:${env.port}`).replace(/\/+$/, "");
  const siteName = () => renderer.site.words().title || new URL(siteUrl()).host;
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
    options.staticSite || options.mail === false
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
          ...(options.mail ? { sender: options.mail } : {}),
        });
  // A receipt goes as soon as it's asked for, not at the next turn.
  if (mail) plugins.onMail = () => void mail.flush();
  const app = answerRequests({
    broker,
    secret,
    renderer,
    plugins,
    pluginVersions,
    themes,
    mail,
    news,
    letterTo,
    siteName,
    publicUrl,
    cdn,
    offsite,
    backups: options.backups !== false && !options.staticSite,
    webhooks,
    updates,
    log,
    proxies: env.proxies ?? 0,
    showErrors: Boolean(options.showErrors) && !env.publicUrl?.startsWith("https:"),
    version: fromNpm?.version ?? ownVersion,
    updater: fromNpm?.install,
    installWith: installCommand(siteDir),
    pluginProblems: () => [...folders.problems.values()],
    agents: !options.staticSite,
  });
  startChores({ broker, renderer, log, timers, offsite, backups: options.backups !== false });
  if (!options.staticSite) fillSizes(broker, log, timers.ending);

  const close = () => {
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
    broken: () => [
      ...themes.broken(),
      ...[...folders.problems].map(([entry, why]) => ({ what: `the plugin in ${entry}`, why })),
      ...pluginVersions.broken(),
    ],
    finish: timers.finish,
    close,
  };
}
