import type { Principal } from "../../access/principal.ts";
import { openPassword, sealPassword } from "../../security/sealed-password.ts";
import { uuidv7 } from "../broker/helpers.ts";
import type { BrokerHost } from "../members.ts";
import { keepCallDays, maxPluginCalls, type PluginCall } from "../plugin-jobs.ts";
import { serviceHost } from "../webhooks.ts";

/** The outside services plugins contact, with the keys the owner gave (D-117). */
export class PluginServices {
  private readonly host: BrokerHost;

  constructor(host: BrokerHost) {
    this.host = host;
  }

  /** Which addresses the owner filled in, and whether there's a key. Never the key itself. */
  find(
    p: Principal,
    plugin: string,
  ): { service: string; host: string; hasKey: boolean; hasSigning: boolean }[] {
    this.host.allow(p, { can: "write", table: "plugins", to: "see plugins" });
    const rows = this.host.db.pluginServices.find({ plugin }).all();
    return rows.map((r) => ({
      service: r.service,
      host: r.host,
      hasKey: r.secretKey !== null,
      hasSigning: r.signingKey !== null,
    }));
  }

  /**
   * Save where a service is, its key and the secret it signs with. Without a key or a secret, the one
   * for the same address stays.
   */
  save(
    p: Principal,
    siteSecret: string,
    plugin: string,
    service: string,
    input: { host: string; key?: string; signing?: string },
  ): void {
    this.host.allow(p, {
      can: "write",
      table: "plugins",
      to: "change which services a plugin contacts",
      confirm: true,
    });
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "change which services a plugin contacts",
      person: true,
    });
    if (serviceHost(input.host) !== input.host)
      throw new Error("The address wasn't checked first.");
    const before = this.host.db.pluginServices.find({ plugin, service }).first();
    const same = before?.host === input.host;
    if (same && !input.key && !input.signing) return;
    // A key never follows to another address, or changing the address would give it away.
    const sealed = input.key
      ? sealPassword(siteSecret, input.key, "plugin-key")
      : same
        ? (before?.secretKey ?? null)
        : null;
    const signing = input.signing
      ? sealPassword(siteSecret, input.signing, "plugin-signing")
      : same
        ? (before?.signingKey ?? null)
        : null;
    const what = [input.key && "its key", input.signing && "its signing secret"].filter(Boolean);
    this.host.change(() => {
      this.host.db.pluginServices.put({
        plugin,
        service,
        host: input.host,
        secretKey: sealed,
        signingKey: signing,
      });
      this.host.audit(
        p,
        "plugin.service",
        `plugin:${plugin}`,
        `Set ${input.host}${what.length ? ` and ${what.join(" and ")}` : ""} for plugin ${plugin}`,
      );
    });
  }

  /** For the plugin host, which adds the key to a request. The key is null when there's none it can open. */
  account(
    siteSecret: string,
    plugin: string,
    service: string,
  ): { host: string; key: string | null; signing: string | null } | null {
    const row = this.host.db.pluginServices.find({ plugin, service }).first();
    return row
      ? {
          host: row.host,
          key: row.secretKey && openPassword(siteSecret, row.secretKey, "plugin-key"),
          signing: row.signingKey && openPassword(siteSecret, row.signingKey, "plugin-signing"),
        }
      : null;
  }
}

/** The requests plugins made to those services. */
export class PluginCalls {
  private readonly host: BrokerHost;

  constructor(host: BrokerHost) {
    this.host = host;
  }

  /** The latest requests a plugin made, newest first. */
  find(p: Principal, plugin: string, limit = 50): PluginCall[] {
    this.host.allow(p, { can: "write", table: "plugins", to: "see plugins" });
    return this.host.db.pluginCalls
      .find({ plugin })
      .newest("at")
      .limit(limit)
      .only("service", "host", "method", "at", "status", "problem", "took")
      .all();
  }

  /** Note a request before it goes out. Null when the plugin has made all it may this hour. */
  start(call: { plugin: string; service: string; host: string; method: string }): string | null {
    const hourAgo = new Date(Date.parse(this.host.now()) - 3_600_000).toISOString();
    const n = this.host.db.pluginCalls.find({ plugin: call.plugin, at: { $gt: hourAgo } }).count();
    if (n >= maxPluginCalls) return null;
    const id = uuidv7();
    this.host.db.pluginCalls.add({
      id,
      plugin: call.plugin,
      service: call.service,
      host: call.host,
      method: call.method,
      at: this.host.now(),
    });
    return id;
  }

  finish(id: string, result: { took: number; status?: number; problem?: string }): void {
    this.host.db.pluginCalls
      .find({ id })
      .set({ status: result.status ?? null, problem: result.problem ?? null, took: result.took });
  }

  prune(): number {
    const cutoff = new Date(Date.parse(this.host.now()) - keepCallDays * 86_400_000).toISOString();
    return this.host.db.pluginCalls.find({ at: { $lt: cutoff } }).remove();
  }
}
