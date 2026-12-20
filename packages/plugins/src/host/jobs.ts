import type { PluginJob } from "@contentflurry/core";
import type { PluginInfo } from "../definition.ts";
import type { Given } from "../handler.ts";
import { explain } from "../where.ts";
import type { Running } from "./running.ts";

/** The handler for an event. One for that type goes before one for everything. */
export function handlerFor(
  info: PluginInfo,
  event: string,
  type: string | null,
): string | undefined {
  return type === null
    ? info.events[event]
    : (info.events[`${event}:${type}`] ?? info.events[`${event}:*`]);
}

/** What plugins react to, and do at set times. */
export class Jobs {
  private readonly host: Running;

  constructor(host: Running) {
    this.host = host;
  }

  /**
   * Do something a plugin reacts to or has scheduled. Returns what went wrong, or null. Failing here
   * never turns the plugin off, since its forms and widgets may work fine: the job is tried
   * again, and the owner is told when it's given up on.
   */
  async run(job: PluginJob): Promise<string | null> {
    const info = this.host.installed.get(job.plugin)?.info;
    const { id, at, name, data } = job;
    // Only the site's own events are about a kind of content.
    const type =
      job.kind === "event" && !name.includes(":") ? ((data.type as string) ?? null) : null;
    const event = { id, at, name: type ? `${type}.${name.split(".")[1]}` : name, data };
    const gone = { "content.unpublished": "draft", "content.trashed": "archived" }[name];
    const [handler, given]: [string | undefined, Given] =
      job.kind === "event"
        ? [
            info && handlerFor(info, name, type),
            {
              event,
              doc: type ? { id: String(data.id), type, ...(gone ? { status: gone } : {}) } : null,
              path: typeof data.path === "string" ? data.path : null,
            },
          ]
        : job.kind === "notes"
          ? [info?.notes?.prepare, { event: { ...event, data: {} }, missing: data.missing }]
          : [info?.schedules[name]?.run, { event: { ...event, data: {} } }];
    // The plugin changed since, and doesn't do this any more.
    if (!handler) return null;
    try {
      await this.host.call(job.plugin, handler, given, { job });
      return null;
    } catch (err) {
      const plugin = this.host.installed.get(job.plugin);
      return plugin ? explain(err, plugin.sources) : null;
    }
  }
}
