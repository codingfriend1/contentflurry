import type { PluginService } from "../services.ts";
import type { Running } from "./running.ts";

/** Messages outside services send a plugin. */
export class Hooks {
  private readonly host: Running;

  constructor(host: Running) {
    this.host = host;
  }

  /** The handler for `POST /_hook/<plugin>/<hook>` and the service that sends it, or null. */
  get(name: string, hook: string): { run: string; from: string; service: PluginService } | null {
    const plugin = this.host.installed.get(name);
    const it =
      plugin && Object.hasOwn(plugin.info.webhooks, hook) ? plugin.info.webhooks[hook] : null;
    const service = it && plugin?.info.services[it.from];
    return it && service ? { ...it, service } : null;
  }

  /**
   * Whether a message to a plugin's hook was signed by its service (D-206): null when the service
   * doesn't sign, so the plugin has to ask it.
   */
  signed(
    name: string,
    hook: string,
    body: string,
    header: (name: string) => string | undefined,
  ): boolean | null {
    const it = this.get(name, hook);
    if (!it || !this.host.outside) return false;
    return this.host.outside.signed(name, it.from, it.service, body, header, Date.now());
  }
}
