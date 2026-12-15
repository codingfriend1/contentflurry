import { Broker, type Principal as CorePrincipal, openDatabase } from "@contentflurry/core";
import type { RouteResponse, TypeDef } from "@contentflurry/plugin-sdk";
import { fragmentToHtml } from "./fragment.ts";
import { loadPlugin, PluginHost, pluginTypes } from "./host.ts";

const owner: CorePrincipal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };

export interface TestPluginOptions {
  /** Which of its permissions the owner approved. Default: all it asks for. */
  approved?: string[];
  /** Content types of the site, beside posts, pages and the others every site has. */
  types?: Record<string, TypeDef>;
  /** What the owner chose in the plugin's settings. Default: the plugin's own defaults. */
  settings?: Record<string, string | number | boolean | string[]>;
  /** The time the plugin sees as `ctx.now`. Default: the real time. */
  now?: string;
}

export interface TestPlugin {
  /** The HTML the plugin adds to a theme slot, on the page at `path`. */
  slot(name: string, path?: string): Promise<string>;
  /** Send a form to one of the plugin's routes; returns what the handler answered. */
  post(route: string, form?: Record<string, string>): Promise<RouteResponse>;
  /** Call any handler directly. */
  call(handler: string, input?: unknown): Promise<unknown>;
  /** Put a published item on the site for the plugin to find. Its address is made up if you give none. */
  add(type: string, data: Record<string, unknown>): void;
  /** The fields of everything of a type, drafts too: what the plugin stored. */
  stored(type: string): Record<string, unknown>[];
  /** What the plugin sent the owner, oldest first. */
  emails(): { subject: string; text: string }[];
}

/**
 * Runs the plugin in `dir` on a small site in memory: the same sandbox, permissions and checks as a
 * real one, with nothing written to disk or sent.
 */
export async function testPlugin(
  dir: string,
  options: TestPluginOptions = {},
): Promise<TestPlugin> {
  const plugin = await loadPlugin(dir);
  const { name, permissions, fragments, routes } = plugin.info;
  const clock = options.now ? { clock: () => new Date(options.now as string) } : {};
  const broker = new Broker({ db: openDatabase(":memory:"), types: options.types ?? {}, ...clock });
  broker.setPluginTypes(pluginTypes([plugin]));
  // A test may fail a handler on purpose, more often than a site would put up with.
  const host = new PluginHost({ broker, plugins: [plugin], keepOn: true, ...clock });
  broker.approvePlugin(owner, name, options.approved ?? permissions);
  const listed = (what: string, all: Record<string, unknown>) =>
    `${name} has no ${what}. It has: ${Object.keys(all).join(", ") || "none"}.`;
  const problems = options.settings ? host.saveSettings(owner, name, options.settings) : [];
  if (problems.length) throw new Error(problems.join(" "));
  const unknown = Object.keys(options.settings ?? {}).find((k) => !(k in plugin.info.settings));
  if (unknown) throw new Error(listed(`setting called "${unknown}"`, plugin.info.settings));
  const call = async (handler: string, input: unknown = null) => {
    try {
      return await host.call(name, handler, input);
    } catch (cause) {
      // What the site keeps about it says where in the plugin it happened.
      throw new Error(broker.pluginState(name).lastError ?? String(cause), { cause });
    }
  };
  let added = 0;
  return {
    call,
    async slot(slot, path = "/") {
      const handler = fragments[slot];
      if (!handler) throw new Error(listed(`fragment for the slot "${slot}"`, fragments));
      return fragmentToHtml(await call(handler, { slot, path }), name);
    },
    async post(route, form = {}) {
      const handler = routes[route];
      if (!handler) throw new Error(listed(`route called "${route}"`, routes));
      return (await call(handler, { route, form })) as RouteResponse;
    },
    add(type, data) {
      // An address is required to publish, but seldom what a test is about.
      const slug = broker.types[type]?.fields.slug ? { slug: `${type}-${++added}` } : {};
      broker.publish(owner, broker.createDraft(owner, type, { ...slug, ...data }).id);
    },
    stored: (type) => broker.query(owner, type, { drafts: true, limit: 200 }).map((d) => d.data),
    emails: () => host.outbox.map(({ subject, text }) => ({ subject, text })).reverse(),
  };
}
