import type { Running } from "./running.ts";

/** What the forms of a plugin do. */
export class Forms {
  private readonly host: Running;

  constructor(host: Running) {
    this.host = host;
  }

  /** The handler for `POST /_p/<plugin>/<action>`, or null when there's none. */
  get(name: string, action: string): string | null {
    const plugin = this.host.installed.get(name);
    return plugin && Object.hasOwn(plugin.info.actions, action)
      ? (plugin.info.actions[action] ?? null)
      : null;
  }

  /** Whether a route may send a visitor to this address: one of its services' `redirects` (D-209). */
  mayRedirect(name: string, to: unknown): to is string {
    if (typeof to !== "string" || !URL.canParse(to)) return false;
    const url = new URL(to);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    const plugin = this.host.installed.get(name);
    return Object.values(plugin?.info.services ?? {}).some((s) =>
      (s.redirects ?? []).includes(url.hostname),
    );
  }
}
