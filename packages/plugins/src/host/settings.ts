import { checkSettings, type Principal, settingValues } from "@contentflurry/core";
import type { Running } from "./running.ts";

/** What the owner chose for a plugin. */
export class PluginSettings {
  private readonly host: Running;

  constructor(host: Running) {
    this.host = host;
  }

  /** A plugin's settings as it sees them: the owner's choices, and its defaults for the rest. */
  get(name: string): ReturnType<typeof settingValues> {
    return settingValues(
      this.host.status(name).plugin.info.settings,
      this.host.broker.plugins.settings(name),
    );
  }

  /** Save what the owner sent. Returns what's wrong instead, and saves nothing, when something is. */
  save(p: Principal, name: string, sent: Record<string, unknown>): string[] {
    const { changed, problems } = checkSettings(this.host.status(name).plugin.info.settings, sent);
    if (!problems.length) this.host.broker.plugins.saveSettings(p, name, changed);
    return problems;
  }
}
