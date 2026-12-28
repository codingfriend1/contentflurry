import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Broker,
  type Principal as CorePrincipal,
  checkSettings,
  inTheText,
  openDatabase,
  pluginKind,
  type View,
} from "@contentflurry/core";
import type { ActionResponse, EventName, WebhookResponse } from "@contentflurry/plugin-sdk";
import type { ContentType, PluginContentType } from "@contentflurry/schema";
import type { Given } from "./handler.ts";
import { widgetGiven } from "./host/widgets.ts";
import { PluginHost } from "./host.ts";
import { loadPlugin, pluginTypes } from "./load.ts";
import { siteEvent } from "./permissions.ts";
import { accountTokenAddress } from "./services.ts";

const owner: CorePrincipal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };

export interface TestPluginOptions {
  /** Which of its permissions the owner approved. Default: all it asks for. */
  approved?: string[];
  /** More kinds of content, beside posts, pages and those in the site's settings file. */
  content?: Record<string, PluginContentType>;
  /** What the owner chose in the plugin's settings. Default: the plugin's own defaults. */
  settings?: Record<string, string | number | boolean | string[]>;
  /** The time the plugin sees as `now`. Default: the real time. */
  now?: string;
  /** The site's address, as `siteUrl`. Default: `https://site.example`. */
  siteUrl?: string | null;
  /**
   * What outside services answer. Default: 200 and `{}`. A `Uint8Array` body is sent as it is, such
   * as an image for `content.media.upload`. Throw to act as one that's down.
   */
  answer?: (request: SentRequest) => {
    status?: number;
    body?: unknown;
    headers?: Record<string, string>;
  };
  /** Which of its services the owner connected. Default: all. */
  connected?: string[];
}

interface SentRequest {
  service: string;
  method: string;
  path: string;
  body: string | undefined;
  /** Names are in lowercase. */
  headers: Record<string, string>;
}

/** Something you `add`ed, for what happens to it or is drawn on its page. */
export interface TestItem {
  id: string;
  type?: string;
  locale?: string;
  path?: string;
}

/** A view of a page, as the site counts one. Anything left out is a phone opening `/`, direct. */
export interface TestView extends Partial<Omit<View, "id">> {
  /** Default: today, by `now`. */
  day?: string;
}

/** Who is looking or pressing. Each `name` counts once, as each browser does on a site. */
export interface TestVisitor {
  name?: string;
  member?: boolean;
  /** A member who's signed in with this address, for `user.me` and what counts once for each member. */
  email?: string;
}

export interface TestPlugin {
  /**
   * The HTML of one of its widgets, on the `page` at a path or of something you `add`ed, and for whom.
   * Default: on the home page, in the area it starts in, with the options as they come.
   */
  widget(
    name: string,
    on?: TestVisitor & {
      page?: string | TestItem;
      area?: string;
      options?: Record<string, unknown>;
    },
  ): Promise<string>;
  /** Send a form to one of the plugin's actions. Returns what the action answered. */
  action(
    name: string,
    form?: Record<string, string>,
    /** The page a widget that `answers` was on, and who sent it. Default: someone called `sam`. */
    from?: TestVisitor & { page?: TestItem },
  ): Promise<ActionResponse>;
  /**
   * A service sends a message to one of the plugin's webhooks. It arrives `signed` unless you say not,
   * as the site passes on only what it checked when the service signs. Returns what the handler answered.
   */
  webhook(
    name: string,
    body: unknown,
    options?: { headers?: Record<string, string>; signed?: boolean },
  ): Promise<WebhookResponse>;
  /**
   * Call any handler directly, by where it is in the definition, with what it's told, such as
   * `plugin.call("notes/find", { doc: plugin.add("posts", {…}), texts: ["…"] })`.
   */
  call(handler: string, given?: Given): Promise<unknown>;
  /**
   * Put a published item on the site for the plugin to find. Its address is made up if you give none.
   * Returns what the plugin would be told about it, for `happen`.
   */
  add(type: string, data: Record<string, unknown>): TestItem;
  /** Tell the plugin something happened, the way the site does: `happen("posts.published", plugin.add("posts", {...}))`. */
  happen(event: EventName, about: TestItem | Record<string, unknown>): Promise<void>;
  /** Ask the plugin about something before it's published. Returns its reasons to stop it, or none. */
  check(type: string, data: Record<string, unknown>, live?: boolean): string[];
  /** What the plugin told other plugins, oldest first. */
  sent(): { event: string; data: Record<string, unknown> }[];
  /** What the plugin asked outside services, oldest first. Nothing really leaves this computer. */
  requests(): SentRequest[];
  /** Run one of its schedules now. */
  run(schedule: string): Promise<void>;
  /** The fields of everything in one of its own kinds of content, drafts too, such as `stored("order")`. */
  stored(type: string): Record<string, unknown>[];
  /** What the plugin emailed, oldest first: staff, or `to` an address or a kind of people. */
  emails(): { to?: string; subject: string; text: string }[];
  /** Count these views, for `insights`. A read is worked out as on a site. */
  views(...views: TestView[]): void;
  /** The HTML of one of its admin pages, with what's after `?` in its address. */
  adminPage(name: string, query?: Record<string, string>): Promise<string>;
}

/**
 * Runs the plugin in `dir` on a small site in memory: the same sandbox, permissions and checks as a
 * real one, with nothing sent, and only images it saves written to a temporary folder. `siteTypes` are
 * the content types of the site it's in.
 */
export async function testPlugin(
  dir: string,
  options: TestPluginOptions = {},
  siteTypes: Record<string, ContentType> = {},
): Promise<TestPlugin> {
  const plugin = await loadPlugin(dir);
  const { name, permissions, widgets, actions, events, schedules } = plugin.info;
  // A view of an earlier day is added with the clock set to that day.
  let viewedOn: string | undefined;
  const clock = {
    clock: () =>
      viewedOn
        ? new Date(`${viewedOn}T12:00:00Z`)
        : options.now
          ? new Date(options.now)
          : new Date(),
  };
  const db = openDatabase(":memory:");
  // Images a plugin saves go in a folder that's thrown away with the system's other temporary files.
  const mediaDir = mkdtempSync(join(tmpdir(), "cf-plugin-test-"));
  const types = { ...siteTypes };
  for (const [name, type] of Object.entries(options.content ?? {})) types[name] = type;
  const broker = new Broker({ db, types, mediaDir, ...clock });
  broker.pluginKinds.set(pluginTypes([plugin]));
  // A test may fail a handler on purpose, more often than a site would put up with.
  const requests: SentRequest[] = [];
  const host = new PluginHost({
    broker,
    plugins: [plugin],
    keepOn: true,
    siteUrl:
      options.siteUrl === undefined ? "https://site.example" : (options.siteUrl ?? undefined),
    ...clock,
    outside: {
      secret: "test",
      async request(address, { method, body, headers: sentHeaders }) {
        // Signing in to Google with a service account isn't what a plugin's test is about.
        if (address === accountTokenAddress)
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({ access_token: "test-token", expires_in: 3600 }),
          };
        const url = new URL(address);
        const service = url.hostname.endsWith(".filled-in.example")
          ? (url.hostname.split(".")[0] ?? "")
          : (Object.entries(plugin.info.services).find(([, s]) => s.host === url.host)?.[0] ?? "");
        const request = {
          service,
          method,
          path: url.pathname + url.search,
          body,
          headers: Object.fromEntries(
            Object.entries(sentHeaders).map(([k, v]) => [k.toLowerCase(), v]),
          ),
        };
        requests.push(request);
        try {
          const { status = 200, body = {}, headers = {} } = options.answer?.(request) ?? {};
          if (body instanceof Uint8Array) return { status, headers, body: "", bytes: body };
          return {
            status,
            headers,
            body: typeof body === "string" ? body : JSON.stringify(body),
          };
        } catch (err) {
          return { problem: (err as Error).message };
        }
      },
    },
  });
  broker.plugins.approve(owner, name, options.approved ?? permissions);
  for (const [service, about] of Object.entries(plugin.info.services)) {
    if (options.connected && !options.connected.includes(service)) continue;
    host.services.save(owner, name, service, {
      host: `${service}.filled-in.example`,
      key: about.key?.account ? testAccount() : "test-key",
    });
  }
  const listed = (what: string, all: Record<string, unknown>) =>
    `${name} has no ${what}. It has: ${Object.keys(all).join(", ") || "none"}.`;
  const problems = options.settings ? host.settings.save(owner, name, options.settings) : [];
  if (problems.length) throw new Error(problems.join(" "));
  const unknown = Object.keys(options.settings ?? {}).find((k) => !(k in plugin.info.settings));
  if (unknown) throw new Error(listed(`setting called "${unknown}"`, plugin.info.settings));
  const explained = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (cause) {
      // What the site keeps about it says where in the plugin it happened.
      throw new Error(broker.plugins.state(name).lastError ?? String(cause), { cause });
    }
  };
  const call = (handler: string, given: Given = {}) =>
    explained(() => host.call(name, handler, given));
  const sent: { event: string; data: Record<string, unknown> }[] = [];
  host.onSend = (event, data) => void sent.push({ event, data });
  const at = () => options.now ?? new Date().toISOString();
  let added = 0;
  const aboutOf = ({ id, type = "" }: TestItem) => ({ id, type });
  const kindOf = ({ member }: TestVisitor) =>
    member === undefined ? null : member ? "member" : "guest";
  return {
    call,
    async widget(widget, { page = "/", area, options: chosen = {}, email, ...as } = {}) {
      const it = Object.hasOwn(widgets, widget) ? widgets[widget] : undefined;
      if (!it) throw new Error(listed(`widget called "${widget}"`, widgets));
      const { problems } = checkSettings(it.options, chosen);
      const strange = Object.keys(chosen).find((k) => !Object.hasOwn(it.options, k));
      if (strange) problems.push(listed(`option called "${strange}"`, it.options));
      if (problems.length) throw new Error(problems.join(" "));
      const on =
        typeof page === "string"
          ? { path: page, doc: null }
          : { path: page.path ?? null, doc: aboutOf(page) };
      const voter = as.name === undefined ? undefined : { key: as.name, place: as.name };
      return explained(() =>
        host.drawing.fragment(
          name,
          it.run,
          {
            widget: widgetGiven(it, area ?? it.start ?? inTheText, chosen),
            ...on,
            visitor: kindOf(email ? { member: true } : as),
          },
          new Set(),
          { voter, member: email ? { id: as.name ?? "sam", email } : null },
        ),
      );
    },
    async action(action, form = {}, { page, name: who = "sam", email, ...as } = {}) {
      const handler = Object.hasOwn(actions, action) ? actions[action] : undefined;
      if (!handler) throw new Error(listed(`action called "${action}"`, actions));
      const about = page ? aboutOf(page) : null;
      return explained(() =>
        host.call(
          name,
          handler,
          {
            req: { form },
            path: page?.path ?? null,
            doc: about,
            visitor: kindOf(email ? { member: true } : as),
          },
          { voter: { key: who, place: who }, member: email ? { id: who, email } : null },
        ),
      ) as Promise<ActionResponse>;
    },
    async webhook(hook, sent, { headers = {}, signed } = {}) {
      const it = plugin.info.webhooks[hook];
      if (!it) throw new Error(listed(`webhook called "${hook}"`, plugin.info.webhooks));
      const body = typeof sent === "string" ? sent : JSON.stringify(sent);
      const lower = Object.fromEntries(
        Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
      );
      return explained(() =>
        host.call(
          name,
          it.run,
          {
            req: {
              body,
              headers: lower,
              signed: signed ?? Boolean(plugin.info.services[it.from]?.signs),
            },
          },
          { visitor: true },
        ),
      ) as Promise<WebhookResponse>;
    },
    add(type, data) {
      // An address is required to publish, but seldom what a test is about.
      const slug = broker.types[type]?.fields.slug ? { slug: `${type}-${++added}` } : {};
      const { id } = broker.publish(
        owner,
        broker.createDraft(owner, type, { ...slug, ...data }).id,
      );
      const doc = broker.get(owner, id);
      const path =
        doc.slug && broker.types[type]?.route?.replace(":slug", () => doc.slug as string);
      return { id, type, locale: doc.locale, ...(path ? { path } : {}) };
    },
    async happen(event, data) {
      const known = siteEvent(event);
      const [what = "", type] = known.split(":");
      const content = what.startsWith("content.");
      const handler = events[known] ?? (content && type ? events[`${what}:*`] : undefined);
      if (!handler)
        throw new Error(
          listed(
            `handler for "${event}"`,
            Object.fromEntries(
              Object.values(events).map((run) => [run.slice("events/".length), run]),
            ),
          ),
        );
      const about = data as TestItem;
      await call(handler, {
        event: { id: "test", name: event, at: at(), data: { ...data } },
        doc: content ? aboutOf(about) : null,
        path: content ? (about.path ?? null) : null,
      });
    },
    check(type, data, live = false) {
      const item = { id: "test", type, path: `/${String(data.slug ?? "test")}`, live, data };
      const found = host.checks.publish(item, false).find((x) => x.plugin === name);
      if (!found) throw new Error(listed(`check before "publish:${type}"`, plugin.info.before));
      if (found.failed) throw new Error(found.failed);
      return found.reasons;
    },
    sent: () => [...sent],
    requests: () => [...requests],
    async run(schedule) {
      const found = schedules[schedule];
      if (!found) throw new Error(listed(`schedule called "${schedule}"`, schedules));
      await call(found.run, { event: { id: "test", name: schedule, at: at(), data: {} } });
    },
    stored: (kind) => {
      const own = pluginKind(name, kind);
      const type = Object.hasOwn(plugin.info.types, own) ? own : kind;
      return broker.find(owner, type, { drafts: true, limit: 1000 }).map((d) => d.data);
    },
    emails: () =>
      host.outbox
        .map(({ to, subject, text }) => ({ ...(to ? { to } : {}), subject, text }))
        .reverse(),
    views(...views) {
      if (!broker.views.since()) broker.views.turn(owner, true);
      for (const { day, ...view } of views) {
        const id = `test-view-${++added}`;
        viewedOn = day;
        broker.views.add({
          path: "/",
          documentId: null,
          seconds: 60,
          depth: 100,
          source: "direct",
          site: "",
          campaign: "",
          cameFrom: "",
          device: "phone",
          ...view,
          id,
        });
        viewedOn = undefined;
      }
      // What a widget shows, which a site works out every ten minutes.
      broker.insights.rank();
    },
    adminPage: (page, query = {}) =>
      explained(async () => (await host.pages.draw(name, page, query)).html),
  };
}

/** A service account's key file, as Google gives one, made up for the test. */
function testAccount(): string {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return JSON.stringify({
    type: "service_account",
    client_email: "test@test-project.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
  });
}
