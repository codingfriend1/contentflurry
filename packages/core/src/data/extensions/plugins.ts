import { increment } from "@contentflurry/query";
import type { Principal } from "../../access/principal.ts";
import type { Operation } from "../../access/role.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { PluginState } from "../broker/types.ts";
import { oneLine } from "../mail.ts";
import type { BrokerHost } from "../members.ts";
import type { OwnerMailQueue } from "../owner-mail.ts";
import type { RowOf } from "../tables.ts";
import type { ExtensionVersions } from "./versions.ts";

function toPluginState(r: RowOf<"plugins">): PluginState {
  return {
    name: r.name,
    status: r.status,
    approved: [...r.approved],
    role: r.role,
    failures: r.failures,
    lastError: r.lastError,
  };
}

interface PluginHost extends BrokerHost {
  versions: ExtensionVersions;
  ownerMail: OwnerMailQueue;
  may(p: Principal, op: Operation, on: string): boolean;
  confirmBefore(
    p: Principal,
    steps: readonly (readonly [Operation, string])[],
    action: string,
  ): void;
  changed(tags: string[]): void;
  roleExists(id: string): boolean;
}

/** What the owner lets each plugin do, and how it's set up. */
export class Plugins {
  private readonly host: PluginHost;

  constructor(host: PluginHost) {
    this.host = host;
  }

  /** State of every plugin the site has seen. Anyone who manages principals can see it. */
  find(p: Principal): PluginState[] {
    this.host.allow(p, { can: "write", table: "plugins", to: "see plugins" });
    return this.host.db.plugins.oldest("name").all().map(toPluginState);
  }

  /** State of one plugin, for the plugin host (a system principal). New plugins start pending. */
  state(name: string): PluginState {
    const row = this.host.db.plugins.find({ name }).first();
    if (row) return toPluginState(row);
    this.host.db.plugins.add({ name, status: "pending", updatedAt: this.host.now() });
    return { name, status: "pending", approved: [], role: null, failures: 0, lastError: null };
  }

  /**
   * The owner approves exactly the permissions they saw. The plugin's principal holds them as a role
   * would, so the broker checks every call the plugin makes against what the owner approved.
   */
  approve(p: Principal, name: string, permissions: readonly string[]): void {
    this.host.allow(p, { can: "write", table: "plugins", to: "approve plugins", confirm: true });
    this.state(name);
    this.host.change(() => {
      this.host.db.plugins.find({ name }).set({
        status: "active",
        approved: permissions,
        failures: 0,
        lastError: null,
        updatedAt: this.host.now(),
      });
      this.host.audit(
        p,
        "plugin.approve",
        `plugin:${name}`,
        `Approved plugin ${name}: ${permissions.join(", ") || "no permissions"}`,
      );
    });
    this.host.changed([`plugin:${name}`]);
  }

  /**
   * Keep a plugin within a role: with the site's content it then does only what both what it asked for
   * and the role allow. Null is all it asked for.
   */
  stayWithin(p: Principal, name: string, role: string | null): void {
    this.host.allow(p, { can: "write", table: "plugins", to: "approve plugins", confirm: true });
    this.state(name);
    if (role !== null && !this.host.roleExists(role))
      throw new ContentFlurryError("CF-DOC001", { what: "role", id: role });
    this.host.change(() => {
      this.host.db.plugins.find({ name }).set({ role, updatedAt: this.host.now() });
      this.host.audit(
        p,
        "plugin.approve",
        `plugin:${name}`,
        role === null
          ? `Let plugin ${name} do all it asked for`
          : `Kept plugin ${name} within a role`,
      );
    });
    this.host.changed([`plugin:${name}`]);
  }

  turnOff(p: Principal, name: string, reason: string | null = null): void {
    if (p.kind !== "system")
      this.host.allow(p, { can: "write", table: "plugins", to: "turn off plugins" });
    this.state(name);
    this.host.change(() => {
      this.host.db.plugins.find({ name }).set({
        status: "disabled",
        updatedAt: this.host.now(),
        ...(reason ? { lastError: reason } : {}),
      });
      // While it's off it misses what happens, so nothing from now runs when it's back on.
      this.host.db.pluginJobs.find({ plugin: name, nextAt: { $exists: true } }).remove();
      this.host.db.pluginSchedules.find({ plugin: name }).remove();
      this.host.audit(
        p,
        "plugin.disable",
        `plugin:${name}`,
        reason ? `Turned off plugin ${name}: ${reason}` : `Turned off plugin ${name}`,
      );
      if (p.kind === "system")
        this.host.ownerMail.tell("problem", {
          subject: `The ${oneLine(name, 60)} plugin turned itself off`,
          text: "It failed several times in a row, so your site turned it off. The rest of your site is fine. Open Plugins to see why and turn it back on.",
          path: "/admin/plugins",
        });
    });
    this.host.changed([`plugin:${name}`]);
  }

  /**
   * Take a plugin off the site. Its versions and what it stored stay; what the owner allowed it is
   * forgotten, so adding it again asks again. Never asks for a passkey, like turning one off.
   */
  async remove(p: Principal, name: string): Promise<void> {
    this.host.allow(p, { can: "write", table: "plugins", to: "remove plugins" });
    this.host.change(() => {
      this.host.db.extensionVersions
        .find({ kind: "plugin", name, status: "active" })
        .set({ status: "retired" });
      this.host.db.plugins.find({ name }).remove();
      this.host.db.pluginJobs.find({ plugin: name }).remove();
      this.host.db.pluginSchedules.find({ plugin: name }).remove();
      this.host.db.pluginServices.find({ plugin: name }).remove();
      this.host.db.pluginCalls.find({ plugin: name }).remove();
      this.host.audit(
        p,
        "plugin.remove",
        `plugin:${name}`,
        `Removed plugin ${name}. What it stored is kept`,
      );
    });
    await this.host.versions.changed("plugin", name);
  }

  /** What the owner chose for a plugin's settings. The plugin host fills in the defaults. */
  settings(name: string): Record<string, unknown> {
    return this.host.db.pluginSettings.find({ name }).first()?.settings ?? {};
  }

  /** Store the owner's choices, checked by the plugin host. They show on the site straight away. */
  saveSettings(p: Principal, name: string, settings: Record<string, unknown>): void {
    this.host.allow(p, { can: "write", table: "plugins", to: "change a plugin's settings" });
    this.host.confirmBefore(p, [["publish", "branding"]], "change a plugin's settings");
    const before = this.settings(name);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(settings)])].filter(
      (key) => JSON.stringify(before[key]) !== JSON.stringify(settings[key]),
    );
    if (!changed.length) return;
    this.host.change(() => {
      this.host.db.pluginSettings.put({ name, settings, updatedAt: this.host.now() });
      this.host.audit(
        p,
        "plugin.settings",
        `plugin:${name}`,
        `Changed settings of plugin ${name}: ${changed.join(", ")}`,
      );
    });
    this.host.changed([`plugin:${name}`]);
  }

  /** Whether someone can open a plugin's admin pages, to leave them out of the menu. */
  mayOpenPages(p: Principal, plugin: string): boolean {
    return this.pageNeeds(plugin).every((table) => this.host.may(p, "see", table));
  }

  /**
   * Before a plugin's admin page is drawn. A role opens these with `see` on `plugins`, so a site can
   * show its editors what a plugin made without letting them change plugins. The page is drawn with
   * the plugin's own permissions, so one that may see how often pages are read opens only for someone
   * who may see that too.
   */
  checkMayOpenPage(p: Principal, plugin: string, page: string): void {
    for (const table of this.pageNeeds(plugin))
      this.host.allow(p, { can: "see", table, to: `open the page ${plugin}/${page}` });
  }

  private pageNeeds(plugin: string): string[] {
    const readers = this.state(plugin).approved.includes("readers:read");
    return readers ? ["plugins", "readers"] : ["plugins"];
  }

  /** Count a failed plugin call; returns the number of failures in a row. */
  failed(name: string, error: string): number {
    this.state(name);
    this.host.db.plugins
      .find({ name })
      .set({ failures: increment(1), lastError: error.slice(0, 500), updatedAt: this.host.now() });
    return this.state(name).failures;
  }

  worked(name: string): void {
    this.host.db.plugins.find({ name, failures: { $gt: 0 } }).set({ failures: 0 });
  }
}
