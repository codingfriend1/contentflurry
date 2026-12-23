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
import { logActivity } from "./access-log.ts";
import { type Cdn, type CdnRequest, startCdn } from "./cdn.ts";
import { fillSizes, startChores } from "./chores.ts";
import { stopLink } from "./comment-pages.ts";
import type { Broken } from "./extensions/extensions.ts";
import type { NpmKeys } from "./extensions/npm-signature.ts";
import { SitePlugins } from "./extensions/plugins.ts";
import { SiteThemes } from "./extensions/themes.ts";
import { FolderPlugins } from "./folder-plugins.ts";
import { type FolderChange, watchTheme } from "./folder-watch.ts";
import { type Mailer, type SendMail, startMail } from "./mail.ts";
import { memberLetter } from "./member-letters.ts";
import { helpLink } from "./member-pages.ts";
import { News } from "./news.ts";
import { type Offsite, startOffsite } from "./offsite.ts";
import { startPluginJobs } from "./plugin-jobs.ts";
import { answerRequests } from "./requests.ts";
import { builtInPlugins, builtInThemes, installCommand, themeDir } from "./shelf.ts";
import { subscribeForm } from "./subscribe-pages.ts";
import { startTimers } from "./timers.ts";
import { startUpdates, type Updater } from "./updates.ts";
import { startWebhooks } from "./webhooks.ts";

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
  mkdirSync(dataDir, { recursive: true });
  // Everything logged as an error is also kept for the owner's Errors page.
  const errors = options.noErrorLog ? undefined : new ErrorLog(join(dataDir, "errors.json"));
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
  folders.register(broker);
  const plugins = new PluginHost({
    broker,
    plugins: folders.loaded,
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
    folders: folders.loaded,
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
      const drawn = await plugins.widgets.draw(slot, path, page, inText, visitor);
      // Pages without the form carry the tag too, so turning it on draws them again.
      const here = !options.noMail && broker.subscribers.settings()?.place === slot;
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
    backups: !options.noBackups && !options.staticSite,
    webhooks,
    updates,
    log,
    proxies: env.proxies ?? 0,
    showErrors: Boolean(options.showErrors) && !env.publicUrl?.startsWith("https:"),
    version: options.version,
    updater: options.updater,
    installWith: installCommand(siteDir),
    pluginProblems: () => [...folders.problems.values()],
    agents: !options.staticSite,
  });
  startChores({ broker, renderer, log, timers, offsite, backups: !options.noBackups });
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
