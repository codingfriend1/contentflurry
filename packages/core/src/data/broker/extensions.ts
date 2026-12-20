import type { TypeDef } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { typeName } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { plus } from "../../query/query.ts";
import { openPassword, sealPassword } from "../../security/sealed-password.ts";
import { oneLine } from "../mail.ts";
import { keepCallDays, maxPluginCalls, type PluginCall } from "../plugin-jobs.ts";
import type { RowOf } from "../tables.ts";
import type { NpmPackage, PackageVersion } from "../updates.ts";
import { serviceHost } from "../webhooks.ts";
import { uuidv7 } from "./helpers.ts";
import { Leaving } from "./leaving.ts";
import type {
  ExtensionKind,
  ExtensionVersion,
  NewVersion,
  PlacementRow,
  PluginState,
  VersionListener,
} from "./types.ts";

/** A site has one theme at a time, so its versions share one name. */
export const siteTheme = "site";

const adoptJob: Principal = { id: "system:types", kind: "system", name: "Content types" };

const toPackage = (r: RowOf<"npmPackages">): NpmPackage => ({
  package: r.package,
  version: r.version,
  files: r.files,
  fonts: r.fonts,
  about: r.about,
});

const toVersion = ({ kind: _, ...row }: RowOf<"extensionVersions">): ExtensionVersion => row;

function toPluginState(r: RowOf<"plugins">): PluginState {
  return {
    name: r.name,
    status: r.status,
    approved: [...r.approved],
    failures: r.failures,
    lastError: r.lastError,
  };
}

/** Themes and plugins: their versions, what the owner approved, their settings, and the types they bring. */
export abstract class Extensions extends Leaving {
  /** State of every plugin the site has seen. Anyone who manages principals can see it. */
  plugins(p: Principal): PluginState[] {
    this.allow(p, { can: "write", table: "plugins", to: "see plugins" });
    return this.db.plugins.oldest("name").all().map(toPluginState);
  }

  /**
   * Before a plugin's admin page is drawn. A role opens these with `see` on `plugins`, so a site can
   * show its editors what a plugin made without letting them change plugins. The page is drawn with
   * the plugin's own permissions, so one that may see how often pages are read opens only for someone
   * who may see that too.
   */
  openPluginPage(p: Principal, plugin: string, page: string): void {
    for (const table of this.pluginPageNeeds(plugin))
      this.allow(p, { can: "see", table, to: `open the page ${plugin}/${page}` });
  }

  /** Whether someone can open a plugin's admin pages, to leave them out of the menu. */
  mayOpenPluginPages(p: Principal, plugin: string): boolean {
    return this.pluginPageNeeds(plugin).every((table) => this.may(p, "see", table));
  }

  private pluginPageNeeds(plugin: string): string[] {
    const readers = this.pluginState(plugin).approved.includes("readers:read");
    return readers ? ["plugins", "readers"] : ["plugins"];
  }

  // ---------- versions, the same for themes and plugins (D-156) ----------

  /** Store the complete source of a theme or plugin as a new version. It isn't used until a person says so. */
  proposeVersion(p: Principal, kind: ExtensionKind, made: NewVersion): ExtensionVersion {
    this.allow(p, { can: "create", table: `${kind}s`, to: `propose ${kind} changes` });
    const version: ExtensionVersion = {
      id: uuidv7(),
      name: made.name,
      note: made.note,
      status: "proposed",
      createdBy: p.id,
      createdAt: this.now(),
      files: made.files,
      base: made.base ?? null,
      replaces: made.replaces ?? null,
      source: made.source ?? null,
    };
    this.change(() => {
      this.db.extensionVersions.add({ kind, ...version });
      this.audit(
        p,
        `${kind}.propose`,
        `${kind}:${kind === "theme" ? version.id : made.name}`,
        `Proposed a change to ${kind === "theme" ? "the theme" : `plugin ${made.name}`}: ${made.note}`,
      );
    });
    return version;
  }

  /** Newest first, without their files. */
  extensionVersions(
    p: Principal,
    kind: ExtensionKind,
  ): Omit<ExtensionVersion, "files" | "base" | "source">[] {
    this.allow(p, { can: "see", table: `${kind}s`, to: `see ${kind} versions` });
    return this.db.extensionVersions
      .find({ kind })
      .newest("id")
      .limit(200)
      .only("id", "name", "note", "status", "createdBy", "createdAt", "replaces")
      .all();
  }

  extensionVersion(p: Principal, kind: ExtensionKind, id: string): ExtensionVersion {
    this.allow(p, { can: "see", table: `${kind}s`, to: `see ${kind} versions` });
    const row = this.db.extensionVersions.find({ kind, id }).first();
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: `${kind} version`, id });
    return toVersion(row);
  }

  /** The version in use. Null when it's the folder named in the config, or there's none. For the site itself. */
  activeVersion(kind: ExtensionKind, name = siteTheme): ExtensionVersion | null {
    const row = this.db.extensionVersions.find({ kind, name, status: "active" }).first();
    return row ? toVersion(row) : null;
  }

  activeVersions(kind: ExtensionKind): ExtensionVersion[] {
    return this.db.extensionVersions.find({ kind, status: "active" }).all().map(toVersion);
  }

  /**
   * Switch to a version, or back to the folder with `null`. Agents propose, people decide
   * (invariant 9). Earlier versions stay, so this is also how to go back.
   */
  async useVersion(
    p: Principal,
    kind: ExtensionKind,
    name: string,
    id: string | null,
  ): Promise<void> {
    const version = id ? this.extensionVersion(p, kind, id) : null;
    this.mayChange(p, kind, version?.source);
    if (version && version.name !== name)
      throw new ContentFlurryError("CF-DOC001", {
        what: `version of ${kind} ${name}`,
        id: version.id,
      });
    this.change(() => {
      if (kind === "theme" && version?.source) this.listTheme(version.source);
      this.db.extensionVersions.find({ kind, name, status: "active" }).set({ status: "retired" });
      if (id) this.db.extensionVersions.find({ id }).set({ status: "active" });
      const what = kind === "theme" ? "the theme" : `plugin ${name}`;
      this.audit(
        p,
        `${kind}.use`,
        `${kind}:${kind === "theme" ? (id ?? "original") : name}`,
        id ? `Switched ${what} to version ${id}` : `Switched ${what} back to its folder`,
      );
      if (kind === "theme") this.notify("site.theme_changed", { version: id });
    });
    await this.versionChanged(kind, name);
  }

  /** Called after another version came into use, with that version. Null: its folder, or it was removed. */
  onVersionChange(kind: ExtensionKind, listener: VersionListener): () => void {
    this.versionListeners[kind].add(listener);
    return () => this.versionListeners[kind].delete(listener);
  }

  protected async versionChanged(kind: ExtensionKind, name: string): Promise<void> {
    const version = this.activeVersion(kind, name);
    for (const listener of this.versionListeners[kind]) await listener(name, version);
    // After the swap, so no page is cached with the old version's output.
    if (kind === "plugin") this.emitTags([`plugin:${name}`, "plugins"]);
  }

  /**
   * Refuse now, before anything is stored, if `p` may not use another version. A plugin always asks
   * for a passkey. A theme asks the first time a version from npm is used, because that's code from
   * outside that nobody here agreed to yet, and it has no permissions to approve.
   */
  mayChange(p: Principal, kind: ExtensionKind, source: PackageVersion | null = null): void {
    const to = kind === "theme" ? "switch the site's theme" : "change plugins";
    this.allow(p, { can: "publish", table: `${kind}s`, to, confirm: kind === "plugin" });
    if (kind === "plugin" || !source) return;
    const { package: name, version } = source;
    const known = this.db.npmPackages.find({ kind, package: name, version });
    if (known.only("approved").first()?.approved) return;
    this.allow(p, {
      can: "write",
      table: "settings",
      to: "use a theme from npm",
      person: true,
      confirm: true,
    });
  }

  // ---------- from npm ----------

  /** Refuse now if `p` may not look on npm. Asking npm is for people, never for Claude. */
  mayLookOnNpm(p: Principal, kind: ExtensionKind): void {
    this.allow(p, {
      can: "write",
      table: "settings",
      to: `look for ${kind}s on npm`,
      person: true,
    });
  }

  /** Remember a version npm has, so what's used later is what was shown. */
  keepPackage(kind: ExtensionKind, found: NpmPackage): void {
    this.tx(() => {
      const { package: name, version, about } = found;
      const known = this.db.npmPackages.find({ kind, package: name, version });
      const lookedAt = this.now();
      // A version the site already has keeps its files, because those are the ones someone agreed to.
      if (known.any()) known.set({ about, lookedAt });
      else this.db.npmPackages.add({ kind, ...found, lookedAt });
      // Ones that were only looked at are forgotten after a day, except the newest of one the site has.
      const dayAgo = new Date(this.clock().getTime() - 86_400_000).toISOString();
      this.db
        .prepare(
          `DELETE FROM npm_packages AS t WHERE looked_at < ? AND listed = 0
           AND NOT EXISTS (SELECT 1 FROM extension_versions v WHERE v.kind = t.kind
             AND json_extract(v.source, '$.package') = t.package AND json_extract(v.source, '$.version') = t.version)
           AND NOT (t.looked_at = (SELECT max(looked_at) FROM npm_packages n WHERE n.kind = t.kind AND n.package = t.package)
             AND (EXISTS (SELECT 1 FROM npm_packages l WHERE l.kind = t.kind AND l.package = t.package AND l.listed = 1)
               OR EXISTS (SELECT 1 FROM extension_versions a WHERE a.kind = t.kind AND a.status = 'active'
                 AND json_extract(a.source, '$.package') = t.package)))`,
        )
        .run(dayAgo);
    });
  }

  /** One version of a package, or the one npm had when someone last looked. */
  npmPackage(kind: ExtensionKind, name: string, version?: string): NpmPackage | null {
    const row = this.db.npmPackages
      .find({ kind, package: name, ...(version ? { version } : {}) })
      .newest("lookedAt")
      .first();
    return row ? toPackage(row) : null;
  }

  // ---------- only themes ----------

  private listTheme(source: PackageVersion): void {
    const kind = "theme";
    this.db.npmPackages.find({ kind, package: source.package }).set({ listed: false });
    this.db.npmPackages
      .find({ kind, package: source.package, version: source.version })
      .set({ approved: true, listed: true });
  }

  /** The themes from npm this site has, each in the version it last used. */
  npmThemes(): NpmPackage[] {
    const listed = this.db.npmPackages.find({ kind: "theme", listed: true });
    return listed.oldest("package").all().map(toPackage);
  }

  /** Take a theme from npm off the Theme page. Its versions and settings stay, so it can come back. */
  removeNpmTheme(p: Principal, name: string): void {
    this.allow(p, { can: "delete", table: "themes", to: "remove a theme" });
    if (this.activeVersion("theme")?.source?.package === name)
      throw new ContentFlurryError("CF-THM011", { name });
    this.change(() => {
      const changes = this.db.npmPackages
        .find({ kind: "theme", package: name, listed: true })
        .set({ listed: false });
      if (changes) this.audit(p, "theme.remove", `theme:${name}`, `Removed the theme ${name}`);
    });
  }

  // ---------- only plugins ----------

  /** Whether anything of a type is stored, even when nothing on the site knows the type any more. */
  holdsAny(type: string): boolean {
    return this.db.documents.find({ type }).any();
  }

  /**
   * The last version used of each plugin that isn't on a version now: ones that were removed, and
   * ones back on their folder. For the site itself, which still needs a removed plugin's types to
   * keep what it stored readable for the owner and away from AI agents.
   */
  removedPlugins(): ExtensionVersion[] {
    const ids = this.db.ask<{ id: string }>(
      `SELECT max(id) AS id FROM extension_versions WHERE kind = 'plugin' AND status = 'retired'
         AND name NOT IN (SELECT name FROM extension_versions WHERE kind = 'plugin' AND status = 'active')
       GROUP BY name`,
    );
    return this.db.extensionVersions
      .find({ id: { $in: ids.map((r) => r.id) } })
      .all()
      .map(toVersion);
  }

  /**
   * Take a plugin off the site. Its versions and what it stored stay; what the owner allowed it is
   * forgotten, so adding it again asks again. Never asks for a passkey, like turning one off.
   */
  async removePlugin(p: Principal, name: string): Promise<void> {
    this.allow(p, { can: "write", table: "plugins", to: "remove plugins" });
    this.change(() => {
      this.db.extensionVersions
        .find({ kind: "plugin", name, status: "active" })
        .set({ status: "retired" });
      this.db.plugins.find({ name }).remove();
      this.db.pluginJobs.find({ plugin: name }).remove();
      this.db.pluginSchedules.find({ plugin: name }).remove();
      this.db.pluginServices.find({ plugin: name }).remove();
      this.db.pluginCalls.find({ plugin: name }).remove();
      this.audit(
        p,
        "plugin.remove",
        `plugin:${name}`,
        `Removed plugin ${name}. What it stored is kept`,
      );
    });
    await this.versionChanged("plugin", name);
  }

  /** State of one plugin, for the plugin host (a system principal). New plugins start pending. */
  pluginState(name: string): PluginState {
    const row = this.db.plugins.find({ name }).first();
    if (row) return toPluginState(row);
    this.db.plugins.add({ name, status: "pending", updatedAt: this.now() });
    return { name, status: "pending", approved: [], failures: 0, lastError: null };
  }

  /**
   * The owner approves exactly the permissions they saw. The plugin's principal holds them as a role
   * would, so the broker checks every call the plugin makes against what the owner approved.
   */
  approvePlugin(p: Principal, name: string, permissions: readonly string[]): void {
    this.allow(p, { can: "write", table: "plugins", to: "approve plugins", confirm: true });
    this.pluginState(name);
    this.change(() => {
      this.db.plugins.find({ name }).set({
        status: "active",
        approved: permissions,
        failures: 0,
        lastError: null,
        updatedAt: this.now(),
      });
      this.audit(
        p,
        "plugin.approve",
        `plugin:${name}`,
        `Approved plugin ${name}: ${permissions.join(", ") || "no permissions"}`,
      );
    });
    this.emitTags([`plugin:${name}`]);
  }

  /** What the owner chose for a plugin's settings. The plugin host fills in the defaults. */
  pluginSettings(name: string): Record<string, unknown> {
    return this.db.pluginSettings.find({ name }).first()?.settings ?? {};
  }

  /** Store the owner's choices, checked by the plugin host. They show on the site straight away. */
  setPluginSettings(p: Principal, name: string, settings: Record<string, unknown>): void {
    this.allow(p, { can: "write", table: "plugins", to: "change a plugin's settings" });
    this.confirmBefore(p, [["publish", "site"]], "change a plugin's settings");
    const before = this.pluginSettings(name);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(settings)])].filter(
      (key) => JSON.stringify(before[key]) !== JSON.stringify(settings[key]),
    );
    if (!changed.length) return;
    this.change(() => {
      this.db.pluginSettings.put({ name, settings, updatedAt: this.now() });
      this.audit(
        p,
        "plugin.settings",
        `plugin:${name}`,
        `Changed settings of plugin ${name}: ${changed.join(", ")}`,
      );
    });
    this.emitTags([`plugin:${name}`]);
  }

  /** Where the owner put plugins' widgets. One that isn't here is where its plugin puts it. */
  placedWidgets(): PlacementRow[] {
    return this.db.placedWidgets.oldest("position").all();
  }

  /** Put widgets somewhere, checked by the plugin host. It shows on the site straight away. */
  placeWidgets(
    p: Principal,
    {
      put = [],
      remove,
    }: { put?: readonly PlacementRow[]; remove?: { plugin: string; id: string } },
    summary: string,
  ): void {
    this.allow(p, { can: "publish", table: "themes", to: "choose where plugins show" });
    this.confirmBefore(p, [["publish", "themes"]], "choose where plugins show");
    this.change(() => {
      for (const row of put) this.db.placedWidgets.put(row);
      if (remove) this.db.placedWidgets.find(remove).remove();
      this.audit(p, "plugin.places", "placed-widgets", summary);
    });
    this.emitTags(["plugins"]);
  }

  // ---------- outside services plugins contact (D-117) ----------

  /** Which addresses the owner filled in, and whether there's a key. Never the key itself. */
  pluginServices(
    p: Principal,
    plugin: string,
  ): { service: string; host: string; hasKey: boolean; hasSigning: boolean }[] {
    this.allow(p, { can: "write", table: "plugins", to: "see plugins" });
    const rows = this.db.pluginServices.find({ plugin }).all();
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
  savePluginService(
    p: Principal,
    siteSecret: string,
    plugin: string,
    service: string,
    input: { host: string; key?: string; signing?: string },
  ): void {
    this.allow(p, {
      can: "write",
      table: "plugins",
      to: "change which services a plugin contacts",
      confirm: true,
    });
    this.allow(p, {
      can: "write",
      table: "settings",
      to: "change which services a plugin contacts",
      person: true,
    });
    if (serviceHost(input.host) !== input.host)
      throw new Error("The address wasn't checked first.");
    const before = this.db.pluginServices.find({ plugin, service }).first();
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
    this.change(() => {
      this.db.pluginServices.put({
        plugin,
        service,
        host: input.host,
        secretKey: sealed,
        signingKey: signing,
      });
      this.audit(
        p,
        "plugin.service",
        `plugin:${plugin}`,
        `Set ${input.host}${what.length ? ` and ${what.join(" and ")}` : ""} for plugin ${plugin}`,
      );
    });
  }

  /** For the plugin host, which adds the key to a request. The key is null when there's none it can open. */
  pluginServiceAccount(
    siteSecret: string,
    plugin: string,
    service: string,
  ): { host: string; key: string | null; signing: string | null } | null {
    const row = this.db.pluginServices.find({ plugin, service }).first();
    return row
      ? {
          host: row.host,
          key: row.secretKey && openPassword(siteSecret, row.secretKey, "plugin-key"),
          signing: row.signingKey && openPassword(siteSecret, row.signingKey, "plugin-signing"),
        }
      : null;
  }

  /** Note a request before it goes out. Null when the plugin has made all it may this hour. */
  startPluginCall(call: {
    plugin: string;
    service: string;
    host: string;
    method: string;
  }): string | null {
    const hourAgo = new Date(Date.parse(this.now()) - 3_600_000).toISOString();
    const n = this.db.pluginCalls.find({ plugin: call.plugin, at: { $gt: hourAgo } }).count();
    if (n >= maxPluginCalls) return null;
    const id = uuidv7();
    this.db.pluginCalls.add({
      id,
      plugin: call.plugin,
      service: call.service,
      host: call.host,
      method: call.method,
      at: this.now(),
    });
    return id;
  }

  finishPluginCall(id: string, result: { took: number; status?: number; problem?: string }): void {
    this.db.pluginCalls
      .find({ id })
      .set({ status: result.status ?? null, problem: result.problem ?? null, took: result.took });
  }

  /** The latest requests a plugin made, newest first. */
  pluginCalls(p: Principal, plugin: string, limit = 50): PluginCall[] {
    this.allow(p, { can: "write", table: "plugins", to: "see plugins" });
    return this.db.pluginCalls
      .find({ plugin })
      .newest("at")
      .limit(limit)
      .only("service", "host", "method", "at", "status", "problem", "took")
      .all();
  }

  prunePluginCalls(): number {
    const cutoff = new Date(Date.parse(this.now()) - keepCallDays * 86_400_000).toISOString();
    return this.db.pluginCalls.find({ at: { $lt: cutoff } }).remove();
  }

  disablePlugin(p: Principal, name: string, reason: string | null = null): void {
    if (p.kind !== "system")
      this.allow(p, { can: "write", table: "plugins", to: "turn off plugins" });
    this.pluginState(name);
    this.change(() => {
      this.db.plugins.find({ name }).set({
        status: "disabled",
        updatedAt: this.now(),
        ...(reason ? { lastError: reason } : {}),
      });
      // While it's off it misses what happens, so nothing from now runs when it's back on.
      this.db.pluginJobs.find({ plugin: name, nextAt: { $exists: true } }).remove();
      this.db.pluginSchedules.find({ plugin: name }).remove();
      this.audit(
        p,
        "plugin.disable",
        `plugin:${name}`,
        reason ? `Turned off plugin ${name}: ${reason}` : `Turned off plugin ${name}`,
      );
      if (p.kind === "system")
        this.ownerMail.tell("problem", {
          subject: `The ${oneLine(name, 60)} plugin turned itself off`,
          text: "It failed several times in a row, so your site turned it off. The rest of your site is fine. Open Plugins to see why and turn it back on.",
          path: "/admin/plugins",
        });
    });
    this.emitTags([`plugin:${name}`]);
  }

  /** Count a failed plugin call; returns the number of failures in a row. */
  recordPluginFailure(name: string, error: string): number {
    this.pluginState(name);
    this.db.plugins
      .find({ name })
      .set({ failures: plus(1), lastError: error.slice(0, 500), updatedAt: this.now() });
    return this.pluginState(name).failures;
  }

  recordPluginSuccess(name: string): void {
    this.db.plugins.find({ name, failures: { $gt: 0 } }).set({ failures: 0 });
  }

  /**
   * Add or update the types plugins own, after a plugin loads or the owner switches its version. One
   * without a `route` is private, also to agents. One with a `route`, or `shown` without pages, is
   * content like any other (D-140, D-199).
   * A plugin can't replace a built-in or config type. One this site made itself becomes the plugin's, if
   * it has pages there too, and keeps everything in it. Returns the types that had to stay private.
   */
  setPluginTypes(types: Record<string, TypeDef>): string[] {
    const kept: string[] = [];
    // Looked at before anything changes, so it's all of a plugin's types or none.
    for (const [name, def] of Object.entries(types)) {
      this.checkNames(name, def);
      if (name in this.types && !this.pluginDefs.has(name) && !(this.made.has(name) && def.route))
        throw new ContentFlurryError("CF-PLG017", { type: name });
    }
    for (const [name, def] of Object.entries(types)) {
      if (def.route && this.db.customTypes.find({ type: name }).any()) this.adopt(name, def);
      else this.adopted.delete(name);
      const opening = Boolean(def.route || def.shown);
      const open = opening && this.opensType(name);
      if (opening && !open) kept.push(name);
      const { route: _, shown: __, ...hidden } = def;
      this.pluginDefs.set(name, def);
      // A copy, since a site can add fields to one with pages.
      const own = this.addressed(name, { ...(open ? def : hidden) });
      this.types[name] = own;
      if (open) {
        this.collectedTypes.delete(name);
        this.comesWith.set(name, own.fields);
      } else {
        this.comesWith.delete(name);
        this.collectedTypes.add(name);
        this.closeType(name);
      }
      this.validators.delete(name);
    }
    this.applyFields();
    return kept;
  }

  /**
   * A plugin with these kinds of content was removed. One this site made is the site's own again, with
   * its items and the fields it had (D-188). One the plugin made stays for what's in it, to be read,
   * and goes if it holds nothing.
   */
  pluginGone(types: readonly string[]): void {
    const back = types.filter((type) => this.adopted.has(type));
    const empty = types.filter(
      (type) =>
        this.pluginDefs.has(type) &&
        !back.includes(type) &&
        !this.db.documents.find({ type }).any(),
    );
    for (const type of [...back, ...empty]) {
      this.adopted.delete(type);
      this.pluginDefs.delete(type);
      this.collectedTypes.delete(type);
      this.comesWith.delete(type);
      this.validators.delete(type);
      delete this.types[type];
    }
    if (!back.length && !empty.length) return;
    this.applyTypes();
    this.applyFields();
    this.prefixes = null;
  }

  /** Kinds of content this site made that a plugin describes now, with how many items each has. */
  adoptedTypes(p: Principal): { type: string; items: number }[] {
    this.allow(p, { can: "see", table: "plugins", to: "see what plugins take over" });
    return [...this.adopted].map((type) => ({
      type,
      items: this.db.documents.find({ type }).count(),
    }));
  }

  /**
   * Let a plugin describe a kind of content this site made (D-188), such as books an import brought in
   * before the plugin for them. The site's own description stays beside it, for when the plugin goes.
   */
  private adopt(type: string, def: TypeDef): void {
    const before = this.types[type]?.fields ?? {};
    this.made.delete(type);
    this.adopted.add(type);
    if (this.db.openPluginTypes.find({ type }).any()) return;
    const versions = this.db.documents
      .find({ type })
      .all()
      .flatMap(({ id }) => this.db.versions.find({ documentId: id }).all());
    const filled = (name: string) =>
      versions.some(({ data }) => data[name] != null && data[name] !== "" && data[name] !== false);
    const added = new Set(
      this.db.customFields
        .find({ type })
        .all()
        .map((f) => f.name),
    );
    const prefix = this.usualPrefixes.get(type);
    this.change(() => {
      this.db.openPluginTypes.add({ type });
      // What the plugin has no place for stays in sight, as a field the site added.
      for (const [name, { group: _, ...field }] of Object.entries(before)) {
        if (Object.hasOwn(def.fields, name) || added.has(name) || !filled(name)) continue;
        this.db.customFields.add({
          type,
          name,
          field: { ...field, label: field.label ?? typeName(name) },
          position: (this.db.customFields.newest("position").first()?.position ?? 0) + 1,
        });
      }
      // Its pages stay where they are. The owner can move them, and then the old addresses redirect.
      if (prefix !== undefined && !this.chosenPrefixes().has(type) && versions.length)
        this.db.addresses.put({ type, prefix });
      this.audit(
        adoptJob,
        "type.adopt",
        `type:${type}`,
        `A plugin describes the content type “${this.called(type).one}” now`,
      );
    });
    this.prefixes = null;
  }

  /**
   * Whether a plugin's type can have pages. What was stored while it was private may be about people,
   * so a later version of the plugin can't put it on the site.
   */
  private opensType(name: string): boolean {
    if (this.db.openPluginTypes.find({ type: name }).any()) return true;
    if (this.holdsAny(name)) return false;
    this.db.openPluginTypes.add({ type: name });
    return true;
  }

  /** A type that had pages and no longer does: nothing of it stays reachable. */
  private closeType(name: string): void {
    if (!this.db.openPluginTypes.find({ type: name }).remove()) return;
    this.tx(() => {
      this.db
        .prepare(
          "DELETE FROM routes WHERE document_id IN (SELECT id FROM documents WHERE type = ?)",
        )
        .run(name);
      this.db.prepare("DELETE FROM search WHERE type = ?").run(name);
    });
    this.emitTags(["routes", "search", `type:${name}`]);
  }
}
