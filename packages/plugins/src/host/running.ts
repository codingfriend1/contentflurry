import {
  type Broker,
  isRecord,
  type Logger,
  type PluginJob,
  type Principal,
} from "@contentflurry/core";
import { SandboxError, type SandboxLimits, type SandboxRun } from "@contentflurry/render";
import type { LoadedPlugin, PluginInfo } from "../definition.ts";
import type { Given, Voter } from "../handler.ts";
import type { OwnerMessage, PluginStatus } from "../host.ts";
import { asWritten } from "../permissions.ts";
import type { Services } from "../services.ts";

/** What to write when a plugin needs something its code doesn't show. */
export const needing = (what: string, can: string, table: string): string =>
  `${what} needs something the plugin isn't allowed. If its code can't show that, add ${asWritten(can, table)} to its \`permissions\`, and the owner approves it.`;

/** What each part of the plugin host works with. */
export interface Running {
  readonly broker: Broker;
  readonly log: Logger | undefined;
  readonly limits: Partial<SandboxLimits>;
  readonly clock: () => Date;
  /** How plugins reach other services, where they can. */
  readonly outside: Services | undefined;
  readonly installed: ReadonlyMap<string, LoadedPlugin>;
  readonly outbox: OwnerMessage[];
  onMail(): void;
  onSend(event: string, data: Record<string, unknown>): void;
  active(): LoadedPlugin[];
  isActive(name: string): boolean;
  status(name: string): PluginStatus;
  principalOf(name: string): Principal;
  principalAbout(name: string, type: string): Principal;
  setup(
    plugin: LoadedPlugin,
    handler: string,
    given: Omit<Given, "doc"> & { doc?: object | null },
    answer: (p: Principal, fn: string, args: unknown) => unknown,
  ): SandboxRun;
  call(name: string, handler: string, given: Given, how?: Calling): Promise<unknown>;
}

/** How a handler is called. */
export interface Calling {
  job?: PluginJob;
  /** It got what a visitor typed, so failing on it says nothing about the plugin. */
  visitor?: boolean;
  /** A page or a check waits for it, so it changes nothing and contacts no service. */
  still?: boolean;
  /** For a widget: gets what it read. */
  tags?: Set<string>;
  /** Whoever is asking, when it's for one visitor. The plugin is never told. */
  voter?: Voter | undefined;
  /** The member who's signed in and sent a form, for `user.me` (D-211). */
  member?: { id: string; email: string } | null | undefined;
}

/** A plugin that asks the site for something while one of its handlers runs. */
export interface Asking extends Pick<Calling, "tags" | "voter" | "member"> {
  p: Principal;
  info: PluginInfo;
  still: boolean;
  /** How many events it sent in this call. */
  sent: number;
}

export const systemPrincipal: Principal = {
  id: "system:plugin-host",
  kind: "system",
  name: "Plugin host",
  permissions: [
    { can: ["see"], tables: ["images"], fields: ["all"], whose: "any", if: true },
    { can: ["see"], tables: ["branding"], fields: ["all"], whose: "any", if: { published: true } },
  ],
};

/** What a plugin sent along, as an object whatever it was. */
export const given = (args: unknown): Record<string, unknown> => (isRecord(args) ? args : {});

/** A mistake in the plugin, in words for its author. */
export const mistake = (problem: string) => new SandboxError("error", problem);

/** For what changes something, or takes a while. */
export function notWhileWaiting({ still }: { still: boolean }, what: string): void {
  if (still)
    throw mistake(
      `${what} doesn't work while a page or a check waits. Use it in an action, a webhook, an event or a schedule.`,
    );
}

/** For what a page can't follow, so a widget would go on showing what was true before. */
export function notInWidget({ tags }: Pick<Asking, "tags">, what: string, when: string): void {
  if (tags)
    throw mistake(
      `${what} doesn't work in a widget, which isn't drawn again when ${when}. Use it on an admin page, or in an action, an event or a schedule.`,
    );
}
