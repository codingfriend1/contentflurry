import { mountAdmin } from "@contentflurry/admin";
import {
  type Broker,
  designCss,
  type Logger,
  type MemberMail,
  type Principal,
  themeSettingsFor,
} from "@contentflurry/core";
import {
  compressAnswers,
  httpsOnly,
  keepNothingPrivate,
  noteVisitors,
  oneAddress,
} from "@contentflurry/middleware";
import type { PluginHost } from "@contentflurry/plugins";
import type { Renderer } from "@contentflurry/render";
import { type Context, Hono } from "hono";
import { logEachRequest } from "./access-log.ts";
import { Answers, publicHeaders } from "./answers.ts";
import { apiProblem, keyGate, runAs, siteApi } from "./api.ts";
import type { Cdn } from "./cdn.ts";
import { handleErrors } from "./errors.ts";
import type { SitePlugins } from "./extensions/plugins.ts";
import type { SiteThemes } from "./extensions/themes.ts";
import { siteFeeds } from "./feeds.ts";
import type { Mailer } from "./mail.ts";
import { agentAddress } from "./mcp.ts";
import type { memberLetter } from "./member-letters.ts";
import { memberPages } from "./member-pages.ts";
import { memberCss } from "./member-styles.ts";
import type { News } from "./news.ts";
import type { Offsite } from "./offsite.ts";
import { describeApi } from "./openapi.ts";
import { sitePages } from "./pages.ts";
import { pluginForms } from "./plugin-forms.ts";
import { pluginHooks } from "./plugin-hooks.ts";
import { previewPages } from "./previews.ts";
import { readingCounts } from "./reading.ts";
import { siteFiles } from "./site-files.ts";
import { stopMailPages } from "./stop-mail-pages.ts";
import { subscribePages } from "./subscribe-pages.ts";
import type { startUpdates, Updater } from "./updates.ts";
import { limitBodies } from "./visitors.ts";
import type { startWebhooks } from "./webhooks.ts";
import { WhoAsks } from "./who-asks.ts";

const designPrincipal: Principal = {
  id: "system:design",
  kind: "system",
  name: "Design settings",
  permissions: [
    { can: ["see"], tables: ["design"], fields: ["all"], whose: "any", if: { published: true } },
  ],
};

/** The agent identity Claude acts as from the desktop app; the owner manages its permissions in the admin. */
export const desktopAgentId = "agent:claude-desktop";

/** What answering needs from the site that's open. What's undefined is off, such as email on the demo. */
export interface OpenSite {
  broker: Broker;
  secret: string;
  renderer: Renderer;
  plugins: PluginHost;
  pluginVersions: SitePlugins;
  themes: SiteThemes;
  mail: Mailer | undefined;
  news: News;
  letterTo: (notice: MemberMail) => ReturnType<typeof memberLetter>;
  siteName: () => string;
  publicUrl: string | undefined;
  cdn: Cdn | undefined;
  offsite: Offsite | undefined;
  /** Whether the site makes backups. A copy that doesn't, such as the demo's, isn't warned about them. */
  backups: boolean;
  webhooks: ReturnType<typeof startWebhooks> | undefined;
  updates: ReturnType<typeof startUpdates> | undefined;
  log: Logger;
  /** How many proxies of the owner's are in front of the site. */
  proxies: number;
  showErrors: boolean;
  version: string | undefined;
  updater: Updater | undefined;
  /** The words that install one exact version, for whoever updates by hand. */
  installWith: string;
  /** Why plugins in the site's folder didn't load. */
  pluginProblems: () => string[];
  /** Whether AI agents can reach it at `/mcp`. */
  agents: boolean;
}

/**
 * Who answers what. The order matters: the first that answers is the last to be asked, so what guards
 * every request comes first, and pages, which take any address, come last.
 */
export function answerRequests(site: OpenSite): Hono {
  const { broker, secret, renderer, plugins, pluginVersions, themes, mail, news, letterTo } = site;
  const { siteName, publicUrl, cdn, offsite, webhooks, updates, log, showErrors } = site;
  const chosenDesign = () => {
    const design = broker.find(designPrincipal, "design", { limit: 1 })[0];
    return designCss(themeSettingsFor(design?.data, renderer.theme.id), renderer.theme.options);
  };
  const app = new Hono();
  app.use(noteVisitors(site.proxies));
  app.use(logEachRequest(log));
  app.use(httpsOnly(publicUrl));
  app.use(oneAddress(publicUrl));
  app.use(compressAnswers());
  const who = new WhoAsks(broker, Boolean(mail));
  limitBodies(app, (c) => who.team(c) !== null);
  app.use(keepNothingPrivate());
  const isApi = (c: Context) => /^\/(api\/v1\/|mcp$)/.test(new URL(c.req.url).pathname);
  handleErrors(app, log, showErrors, (c, err) => (isApi(c) ? apiProblem(err) : undefined));
  const answers = new Answers({ broker, secret, who, publicUrl, cdn, showErrors });
  const answering = { broker, renderer, secret, who, answers };
  previewPages(app, answering);
  mountAdmin(app, {
    broker,
    secret,
    ...(offsite ? { offsite } : {}),
    ...(site.backups ? {} : { backups: false }),
    ...(cdn ? { cdn: { clear: cdn.clear, look: cdn.look } } : {}),
    ...(updates
      ? {
          updates: {
            ...updates,
            install: site.installWith,
            ...(site.updater ? { updater: site.updater } : {}),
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
            color: () => renderer.theme.accent(chosenDesign()),
          },
        }
      : {}),
    api: { describe: (who, origin) => describeApi(broker, who, origin), run: runAs(broker) },
    agentId: desktopAgentId,
    plugins,
    pluginErrors: () => site.pluginProblems(),
    pluginHasFolder: (name) => pluginVersions.hasFolder(name),
    pluginShelf: pluginVersions,
    themes,
    site: {
      render: (path) => renderer.render(path),
      css: () => renderer.theme.css,
      options: () => renderer.theme.options,
      themeId: () => renderer.theme.id,
      recommends: () => renderer.theme.recommends,
      places: () => renderer.theme.places,
      showsComments: () => renderer.theme.showsComments,
      showsMostRead: () => renderer.theme.showsMostRead,
      blocks: () => renderer.theme.blocks,
      brand: () => ({ title: renderer.site.words().title, logo: renderer.site.logo() }),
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
      css: () => memberCss(renderer.theme.css, chosenDesign()),
      flush: () => void mail.flush(),
      hasPage: (path) => renderer.pages.at(path, true) !== null,
    });
  if (mail)
    memberPages(app, {
      broker,
      secret,
      publicUrl,
      siteName,
      css: () => memberCss(renderer.theme.css, chosenDesign()),
      send: (letter) => mail.send(letter),
      letter: letterTo,
      flush: () => void mail.flush(),
    });
  const gate = keyGate(broker, publicUrl);
  app.route("/api/v1", siteApi({ broker, gate, publicUrl, team: (c) => who.team(c) }));
  if (site.agents)
    app.route(
      "/mcp",
      agentAddress({
        broker,
        gate,
        secret,
        siteUrl: (c) => answers.origin(c),
        version: site.version,
        log,
        blocks: () => renderer.theme.blocks,
      }),
    );
  readingCounts(app, {
    broker,
    renderer,
    isMember: (c) => who.groups(c),
    isTeam: (c) => who.team(c) !== null,
  });
  pluginHooks(app, plugins);
  pluginForms(app, {
    plugins,
    pageAt: (path, c) => renderer.pages.at(path, who.groups(c)),
    visitor: (c) => who.visitor(c),
    member: (c) => who.member(c),
    secure: publicUrl?.startsWith("https:") ?? false,
    headers: publicHeaders,
  });
  siteFiles(app, { ...answering, plugins, design: chosenDesign });
  siteFeeds(app, answering);
  sitePages(app, answering);
  return app;
}
