import type { Principal } from "@contentflurry/core";
import type { ServiceStatus } from "../services.ts";
import type { Running } from "./running.ts";

/** The outside services a plugin contacts, and what the owner fills in for them. */
export class PluginServices {
  private readonly host: Running;

  constructor(host: Running) {
    this.host = host;
  }

  /** The services a plugin contacts, and what the owner still has to fill in. */
  find(p: Principal, name: string): ServiceStatus[] {
    const saved = this.host.broker.pluginServices.find(p, name);
    return Object.entries(this.host.status(name).plugin.info.services).map(
      ([service, declared]) => {
        const mine = saved.find((s) => s.service === service);
        const host = declared.host ?? mine?.host ?? null;
        const hasKey = Boolean(mine?.hasKey && mine.host === host);
        const hasSigning = Boolean(mine?.hasSigning && mine.host === host);
        const { key, signs } = declared;
        return {
          service,
          why: declared.why,
          host,
          asksHost: declared.host === undefined,
          help: declared.help,
          optional: declared.optional ?? false,
          key: key
            ? { label: key.label, url: key.url, saved: hasKey, account: Boolean(key.account) }
            : null,
          signs: signs ? { label: signs.label, url: signs.url, saved: hasSigning } : null,
          ready: host !== null && (!key || hasKey) && (!signs || hasSigning),
        };
      },
    );
  }

  /** Save what the owner filled in for a service. Returns what's wrong instead, when something is. */
  save(
    p: Principal,
    name: string,
    service: string,
    sent: { host?: string; key?: string; signing?: string },
  ): string[] {
    const { services } = this.host.status(name).plugin.info;
    const declared = Object.hasOwn(services, service) ? services[service] : undefined;
    if (!declared || !this.host.outside) return ["This plugin doesn't contact that service here."];
    this.host.outside.forget(name);
    return this.host.outside.save(p, name, service, declared, sent);
  }
}
