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
import type { Cdn } from "./background/cdn.ts";
import type { Mailer } from "./background/mail.ts";
import type { Offsite } from "./background/offsite.ts";
import type { startUpdates, Updater } from "./background/updates.ts";
import type { startWebhooks } from "./background/webhooks.ts";
import { pluginForms } from "./extensions/plugin-forms.ts";
import { pluginHooks } from "./extensions/plugin-hooks.ts";
import type { SitePlugins } from "./extensions/plugins.ts";
import type { SiteThemes } from "./extensions/themes.ts";
import type { memberLetter } from "./members/member-letters.ts";
import { memberPages } from "./members/member-pages.ts";
import { memberCss } from "./members/member-styles.ts";
import type { News } from "./members/news.ts";
import { stopMailPages } from "./members/stop-mail-pages.ts";
import { subscribePages } from "./members/subscribe-pages.ts";
import { logEachRequest } from "./middleware/access-log.ts";
import { Answers, publicHeaders } from "./middleware/answers.ts";
import { handleErrors } from "./middleware/errors.ts";
import { limitBodies } from "./middleware/visitors.ts";
import { WhoAsks } from "./middleware/who-asks.ts";
import { siteFeeds } from "./public/feeds.ts";
import { sitePages } from "./public/pages.ts";
import { previewPages } from "./public/previews.ts";
import { readingCounts } from "./public/reading.ts";
import { siteFiles } from "./public/site-files.ts";
import { apiProblem, keyGate, runAs, siteApi } from "./web-api/api.ts";
import { agentAddress } from "./web-api/mcp.ts";
import { oauthAddresses } from "./web-api/oauth.ts";
import { describeApi } from "./web-api/openapi.ts";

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
  app.route("/", previewPages(answering));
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
    ...(site.version ? { version: site.version } : {}),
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
  if (mail) app.route("/", stopMailPages({ broker, secret, siteName }));
  if (mail)
    app.route(
      "/",
      subscribePages({
        broker,
        secret,
        siteName,
        css: () => memberCss(renderer.theme.css, chosenDesign()),
        flush: () => void mail.flush(),
        hasPage: (path) => renderer.pages.at(path, true) !== null,
      }),
    );
  if (mail)
    app.route(
      "/",
      memberPages({
        broker,
        secret,
        publicUrl,
        siteName,
        css: () => memberCss(renderer.theme.css, chosenDesign()),
        send: (letter) => mail.send(letter),
        letter: letterTo,
        flush: () => void mail.flush(),
      }),
    );
  const gate = keyGate(broker, publicUrl, {
    agentId: desktopAgentId,
    resourceMetadata: (c) => `${answers.origin(c)}/.well-known/oauth-protected-resource/mcp`,
  });
  app.route("/api/v1", siteApi({ broker, gate, publicUrl, team: (c) => who.team(c) }));
  if (site.agents)
    app.route("/", oauthAddresses({ broker, publicUrl, origin: (c) => answers.origin(c) }));
  if (site.agents)
    app.route(
      "/mcp",
      agentAddress({
        broker,
        gate: gate.agents,
        secret,
        siteUrl: (c) => answers.origin(c),
        version: site.version,
        log,
        blocks: () => renderer.theme.blocks,
      }),
    );
  app.route(
    "/",
    readingCounts({
      broker,
      renderer,
      isMember: (c) => who.groups(c),
      isTeam: (c) => who.team(c) !== null,
    }),
  );
  app.route("/", pluginHooks(plugins));
  app.route(
    "/",
    pluginForms({
      plugins,
      pageAt: (path, c) => renderer.pages.at(path, who.groups(c)),
      visitor: (c) => who.visitor(c),
      member: (c) => who.member(c),
      secure: publicUrl?.startsWith("https:") ?? false,
      headers: publicHeaders,
    }),
  );
  app.route("/", siteFiles({ ...answering, plugins, design: chosenDesign }));
  app.route("/", siteFeeds(answering));
  app.route("/", sitePages(answering));
  return app;
}
