import {
  all,
  type Broker,
  ContentFlurryError,
  errorFields,
  type Logger,
  type Permission,
  type PluginState,
  type Principal,
  published,
} from "@contentflurry/core";
import {
  type InteractiveFile,
  type InteractiveParts,
  runInSandbox,
  SandboxError,
  type SandboxLimits,
  type SandboxRun,
} from "@contentflurry/render";
import type { LoadedPlugin } from "./definition.ts";
import { type About, callEntry, type Given } from "./handler.ts";
import { Asks } from "./host/asks.ts";
import { Checks } from "./host/checks.ts";
import { withPermission } from "./host/content.ts";
import { Drawing } from "./host/drawing.ts";
import { Forms } from "./host/forms.ts";
import { Hooks } from "./host/hooks.ts";
import { handlerFor, Jobs } from "./host/jobs.ts";
import { Notes } from "./host/notes.ts";
import { AdminPages } from "./host/pages.ts";
import { type Asking, type Calling, type Running, systemPrincipal } from "./host/running.ts";
import { PluginServices } from "./host/services.ts";
import { PluginSettings } from "./host/settings.ts";
import { Widgets } from "./host/widgets.ts";
import { startOf } from "./load.ts";
import {
  describePermission,
  docAsk,
  isAllowed,
  isAsk,
  type Kinds,
  kindOf,
  permissionsOf,
} from "./permissions.ts";
import { type PluginAsk, riskOf } from "./risk.ts";
import { type OutsideRequest, type RequestBudget, Services } from "./services.ts";
import { explain } from "./where.ts";

export interface PluginStatus {
  plugin: LoadedPlugin;
  state: PluginState;
  /** Permissions the plugin asks for that the owner hasn't approved (yet). */
  unapproved: string[];
  /** What the plugin asks for, in plain words and with how risky it is. */
  asks: PluginAsk[];
}

/** Email the plugins sent the owner. Kept in memory until the site has mail settings. */
export interface OwnerMessage {
  at: string;
  plugin: string;
  /** Someone who gave the plugin their address, or a kind of people. Left out for staff. */
  to?: string;
  subject: string;
  text: string;
}

/** A plugin turns itself off after this many failed calls in a row. */
export const maxFailures = 3;

/** What a role a plugin stays within says nothing about. */
const besidesContent: Permission = {
  can: ["see", "create", "write"],
  tables: ["images", "readers", "comments"],
  fields: [all],
  whose: "any",
  if: true,
};

/**
 * Runs plugin handlers in the sandbox. Each call gets a fresh runtime, the plugin's own principal
 * (what the owner approved, plus its own types), and a time and memory budget. Failures are
 * counted; after `maxFailures` in a row the plugin is turned off and the site carries on without it.
 */
export class PluginHost {
  private readonly plugins: Map<string, LoadedPlugin>;
  private readonly siteUrl: string | null;
  readonly outbox: OwnerMessage[] = [];
  private readonly broker: Broker;
  private readonly log: Logger | undefined;
  private readonly limits: Partial<SandboxLimits>;
  private readonly clock: () => Date;
  private readonly keepOn: boolean;
  private readonly outside: Services | undefined;
  /** Of versions replaced lately, for pages that are still open. */
  private otherParts: InteractiveParts["files"][] = [];
  private readonly stopping = new AbortController();
  private readonly asks: Asks;
  readonly widgets: Widgets;
  readonly notes: Notes;
  readonly settings: PluginSettings;
  readonly services: PluginServices;
  readonly forms: Forms;
  readonly hooks: Hooks;
  readonly jobs: Jobs;
  readonly pages: AdminPages;
  readonly checks: Checks;
  readonly drawing: Drawing;
  /** Called with what plugins send each other, for a plugin's own tests. */
  onSend?: (event: string, data: Record<string, unknown>) => void;
  /** Called when a plugin's email to someone is on its way, so it can go now. */
  onMail?: () => void;

  constructor(options: {
    broker: Broker;
    plugins: readonly LoadedPlugin[];
    log?: Logger;
    limits?: Partial<SandboxLimits>;
    clock?: () => Date;
    /** Don't turn a failing plugin off: its author is working on it. */
    keepOn?: boolean;
    /** How plugins reach other services, and what locks the owner's keys. Without it, they can't. */
    outside?: { secret: string; request: OutsideRequest } | undefined;
    /** The site's public address, if the owner set one. */
    siteUrl?: string | undefined;
  }) {
    this.siteUrl = options.siteUrl?.replace(/\/+$/, "") || null;
    this.broker = options.broker;
    this.plugins = new Map(options.plugins.map((p) => [p.info.name, p]));
    this.log = options.log;
    this.limits = { timeoutMs: 1000, memoryBytes: 32 * 1024 * 1024, ...options.limits };
    this.clock = options.clock ?? (() => new Date());
    this.keepOn = options.keepOn ?? false;
    this.outside =
      options.outside &&
      new Services(options.broker, options.outside.secret, options.outside.request);
    const context = this.context();
    this.asks = new Asks(context);
    this.drawing = new Drawing(context);
    this.widgets = new Widgets(context, this.drawing);
    this.notes = new Notes(context);
    this.settings = new PluginSettings(context);
    this.services = new PluginServices(context);
    this.forms = new Forms(context);
    this.hooks = new Hooks(context);
    this.jobs = new Jobs(context);
    this.pages = new AdminPages(context, this.drawing);
    this.checks = new Checks(context, this.asks);
    this.broker.publishing.setCheck((item, ahead) => this.checks.publish(item, ahead));
    this.broker.groups.declared = () => this.asks.people.allGroups();
    this.broker.pluginAs = (name) => this.principalOf(name);
    this.broker.users.kinds = () => this.asks.people.kinds();
    this.broker.rules.setIdeas(() =>
      this.active().flatMap(({ info }) =>
        Object.entries(info.suggests).map(([name, rule]) => ({ plugin: info.name, name, rule })),
      ),
    );
    this.broker.insights.counted = () =>
      this.active().map(({ info }) => ({
        plugin: info.name,
        events: info.insights,
      }));
    this.broker.pluginJobs.listen((event, type) =>
      [...this.plugins.values()]
        .filter(({ info }) => handlerFor(info, event, type) && this.isActive(info.name))
        .map(({ info }) => info.name),
    );
  }

  /** What the parts above work with. */
  private context(): Running {
    return {
      broker: this.broker,
      log: this.log,
      limits: this.limits,
      clock: this.clock,
      outside: this.outside,
      installed: this.plugins,
      outbox: this.outbox,
      onMail: () => this.onMail?.(),
      onSend: (event, data) => this.onSend?.(event, data),
      active: () => this.active(),
      isActive: (name) => this.isActive(name),
      status: (name) => this.status(name),
      principalOf: (name) => this.principalOf(name),
      principalAbout: (name, type) => this.principalAbout(name, type),
      setup: (...args) => this.setup(...args),
      call: (...args) => this.call(...args),
    };
  }

  /** How a plugin is doing, and what it asks for. */
  status(name: string): PluginStatus {
    const plugin = this.plugins.get(name);
    if (!plugin) throw new ContentFlurryError("CF-PLG002", { name, reason: "it isn't installed" });
    const state = this.broker.plugins.state(name);
    // A token Google gave it outlives nothing: not turning it off, nor a new version or key.
    if (state.status !== "active") this.outside?.forget(name);
    return {
      plugin,
      state,
      unapproved: plugin.info.permissions.filter((p) => !this.allows(state, p)),
      asks: this.asksOf(plugin.info.permissions),
    };
  }

  /** What the owner reads about each permission, with what other plugins here say they send. */
  asksOf(permissions: readonly string[]): PluginAsk[] {
    return permissions.map((permission) => ({
      permission,
      words: this.describe(permission),
      ...riskOf(permission, this.kinds),
    }));
  }

  private describe(permission: string): string {
    return describePermission(
      permission,
      (plugin, event) => {
        const sends = this.plugins.get(plugin)?.info.sends ?? {};
        return Object.hasOwn(sends, event) ? sends[event] : undefined;
      },
      this.kinds,
    );
  }

  /** Whether the owner already allowed this, by itself or as part of something else. */
  allows({ approved }: Pick<PluginState, "approved">, ask: string): boolean {
    return approved.includes(ask) || isAllowed(ask, approved, this.kinds);
  }

  /** This site's kinds of content, for what a plugin asks about them. */
  private get kinds(): Kinds {
    const { broker } = this;
    const kinds: Kinds = {
      every: broker.roles.types().filter((t) => !broker.isCollected(t)),
      // A plugin's permissions follow a link to one type; one to several leads nowhere.
      fields: (type) =>
        Object.hasOwn(broker.types, type)
          ? Object.fromEntries(
              Object.entries(broker.types[type]?.fields ?? {}).map(([name, f]) => [
                name,
                {
                  kind: f.kind,
                  ...(f.kind === "reference" && typeof f.to === "string" ? { to: f.to } : {}),
                },
              ]),
            )
          : undefined,
      titleOf: (type) => broker.types[type]?.titleField ?? "title",
      idsOf: (type, slug) => broker.idsAt(type, slug),
      isSensitive: (table, name) =>
        Boolean(broker.types[kindOf(table, kinds) ?? ""]?.fields[name]?.sensitive),
      isPrivate: (table) => {
        const type = kindOf(table, kinds) ?? "";
        return Object.hasOwn(broker.types, type) && broker.isPrivateType(type);
      },
    };
    return kinds;
  }

  /** Swap in another version of a plugin, or add a new one. Its permissions are checked on each call. */
  save(plugin: LoadedPlugin): void {
    const before = this.plugins.get(plugin.info.name)?.interactive.files;
    if (before?.size) this.otherParts = [before, ...this.otherParts].slice(0, 10);
    this.plugins.set(plugin.info.name, plugin);
    this.outside?.forget(plugin.info.name);
  }

  /** A file an interactive part needs, from a plugin that's on or was just updated. */
  interactiveFile(file: string): InteractiveFile | undefined {
    const now = this.active().map((plugin) => plugin.interactive.files);
    return [...now, ...this.otherParts].find((files) => files.has(file))?.get(file);
  }

  /** Take a plugin off the site. What it stored stays. */
  remove(name: string): void {
    this.plugins.delete(name);
    this.outside?.forget(name);
  }

  has(name: string): boolean {
    return this.plugins.has(name);
  }

  find(): PluginStatus[] {
    return [...this.plugins.keys()].map((n) => this.status(n));
  }

  /** The identity a plugin's calls run as: approved permissions plus its own types, nothing else. */
  principalOf(name: string): Principal {
    const { plugin, state } = this.status(name);
    const approved = plugin.info.permissions.filter((p) => !isAsk(p) && this.allows(state, p));
    const people = approved.filter((p) => p.startsWith("people:"));
    const own = {
      can: ["see", "create", "write", "delete"],
      tables: Object.keys(plugin.info.types),
      // What it stores is its own, so it sees all of that.
      fields: [
        all,
        published,
        ...Object.values(plugin.info.types).flatMap(({ fields }) =>
          Object.keys(fields).filter((name) => fields[name]?.sensitive),
        ),
      ],
      whose: "any",
      if: true,
    } as const satisfies Permission;
    const as = { id: `plugin:${name}`, kind: "plugin", name } as const;
    return {
      ...as,
      people: people.map((p) => p.slice("people:".length)),
      permissions: [
        ...permissionsOf(
          approved.filter((p) => !people.includes(p)),
          this.kinds,
          this.broker.plugins.settings(name),
        ),
        own,
      ],
      // A role is about content, so it leaves the rest as the owner approved it.
      ...(state.role === null
        ? {}
        : {
            within: [
              { ...as, permissions: [...this.broker.openedBy(state.role), own, besidesContent] },
            ],
          }),
    };
  }

  /** The same, while it's about an item of this kind, which it may have been allowed to read whatever it is. */
  principalAbout(name: string, type: string): Principal {
    const p = this.principalOf(name);
    const { plugin, state } = this.status(name);
    if (!plugin.info.permissions.includes(docAsk) || !this.allows(state, docAsk)) return p;
    if (!this.kinds.every.includes(type)) return p;
    const it = {
      can: ["see"],
      tables: [type],
      fields: [all],
      whose: "any",
      if: { published: true },
    };
    return { ...p, permissions: [...(p.permissions ?? []), it as Permission] };
  }

  /** Whether plugins can contact other services on this site at all. */
  get reachesOut(): boolean {
    return this.outside !== undefined;
  }

  /** Give up on requests that are still going, before the database closes. */
  stop(): void {
    this.stopping.abort();
  }

  /** What every call to a plugin runs with. */
  private setup(
    plugin: LoadedPlugin,
    handler: string,
    { visitor = null, ...given }: Omit<Given, "doc"> & { doc?: object | null },
    host: (p: Principal, fn: string, args: unknown) => unknown,
  ): SandboxRun {
    const principal = this.principalOf(plugin.info.name);
    return {
      entry: callEntry(startOf(plugin.modules)),
      modules: plugin.modules,
      host: (fn, args) => {
        try {
          return host(principal, fn, args);
        } catch (err) {
          throw withPermission(err, fn, args);
        }
      },
      input: {
        ...given,
        handler,
        signedIn: visitor && visitor === "member",
        now: this.clock().toISOString(),
        today: this.broker.today(),
        locale: this.broker.localeOf((given.doc as About | null | undefined)?.id),
        siteUrl: this.siteUrl,
        settings: this.settings.get(plugin.info.name),
      },
      limits: this.limits,
      kind: "plugin",
    };
  }

  /** The plugins that would run now. */
  active(): LoadedPlugin[] {
    return [...this.plugins.values()].filter(({ info }) => this.isActive(info.name));
  }

  /** Run a handler, by where it is in the plugin, such as `actions/sign`. */
  async call(
    name: string,
    handler: string,
    given: Given,
    { job, visitor = false, still = false, tags, voter, member }: Calling = {},
  ): Promise<unknown> {
    const { plugin, state, unapproved } = this.status(name);
    if (state.status === "disabled") {
      throw new ContentFlurryError("CF-PLG002", {
        name,
        reason: state.lastError ?? "it was turned off",
      });
    }
    if (state.status === "pending" || unapproved.length) {
      throw new ContentFlurryError("CF-PLG002", { name, reason: "it's waiting for your approval" });
    }
    const budget: RequestBudget = { requests: 0, waited: 0, failed: false };
    const { signal } = this.stopping;
    // While it waited, the site may have begun to stop, or the owner turned it off or changed it.
    const stillOn = () => {
      if (signal.aborted) throw new SandboxError("error", "The site is stopping.");
      if (budget.requests && (this.plugins.get(name) !== plugin || !this.isActive(name)))
        throw new SandboxError("error", "The plugin was turned off or changed meanwhile.");
    };
    try {
      const by: Asking = {
        p: this.principalOf(name),
        info: plugin.info,
        still: still || Boolean(tags),
        sent: 0,
        ...(tags ? { tags } : {}),
        voter,
        member,
      };
      const about = given.doc ? this.principalAbout(name, given.doc.type) : by.p;
      const doc = this.asks.content.about(about, given, tags);
      const out = await runInSandbox({
        ...this.setup(plugin, handler, { ...given, doc }, (_, fn, args) => {
          stillOn();
          return this.broker.pluginJobs.causedBy(name, job?.depth ?? 0, () =>
            this.asks.answer(fn, args, by),
          );
        }),
        ...(still
          ? {}
          : {
              later: async (fn: string, args: unknown) => {
                stillOn();
                if (!this.outside)
                  throw new SandboxError(
                    "error",
                    "Plugins can't contact other services on this site.",
                  );
                if (fn !== "saveImage")
                  return this.outside.fetch(name, plugin.info.services, args, budget, signal);
                return this.asks.saveImage(name, plugin, args, budget, signal, job?.depth ?? 0);
              },
            }),
      });
      if (signal.aborted) throw new SandboxError("error", "The site is stopping.");
      if (!job) this.broker.plugins.worked(name);
      return (JSON.parse(out) as { value: unknown }).value;
    } catch (err) {
      if (signal.aborted) throw err;
      const message = explain(err, plugin.sources);
      // A service that's down isn't a reason to turn the plugin off.
      const failures =
        job || visitor || budget.failed ? 0 : this.broker.plugins.failed(name, message);
      this.log?.warn("Plugin call failed", {
        plugin: name,
        handler,
        ...(job ? { job: job.name } : { failures }),
        ...errorFields(err),
        problem: message,
      });
      if (failures >= maxFailures && !this.keepOn) {
        this.broker.plugins.turnOff(
          systemPrincipal,
          name,
          `it failed ${failures} times in a row (${message})`,
        );
        this.log?.error("Plugin turned off after repeated failures", { plugin: name });
      }
      throw err;
    }
  }

  /** Whether calls to the plugin would run now. */
  isActive(name: string): boolean {
    if (!this.plugins.has(name)) return false;
    const { state, unapproved } = this.status(name);
    return state.status === "active" && unapproved.length === 0;
  }
}
