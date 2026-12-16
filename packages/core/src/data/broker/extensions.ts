import type { TypeDef } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { filled, oneOf, over, under } from "../../query/compare.ts";
import { plus } from "../../query/query.ts";
import { oneLine, openPassword, sealPassword } from "../mail.ts";
import { keepCallDays, maxPluginCalls, type PluginCall } from "../plugin-jobs.ts";
import type { RowOf } from "../tables.ts";
import type { NpmPlugin, NpmTheme, PluginSource } from "../updates.ts";
import { serviceHost } from "../webhooks.ts";
import { uuidv7 } from "./helpers.ts";
import { Leaving } from "./leaving.ts";
import type { PluginPlace, PluginState, PluginVersion, ThemeBase, ThemeVersion } from "./types.ts";

const toNpmTheme = (r: RowOf<"npmThemes">): NpmTheme => ({
  package: r.package,
  version: r.version,
  files: r.files,
  fonts: r.fonts,
  about: r.about,
});

function toThemeVersion(r: RowOf<"themeVersions">): ThemeVersion {
  return {
    id: r.id,
    note: r.note,
    status: r.status,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
    files: r.files,
    base: r.base,
    replaces: r.replaces,
    source: r.source,
  };
}

function toPluginVersion(r: RowOf<"pluginVersions">): PluginVersion {
  return { ...toThemeVersion(r), name: r.name };
}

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
    this.allow(p, { can: "manage", on: "plugins", to: "see plugins" });
    return this.db.plugins.oldest("name").all().map(toPluginState);
  }

  /** Store a complete set of theme files as a new version. It changes nothing until the owner switches to it. */
  proposeTheme(
    p: Principal,
    files: Record<string, string>,
    note: string,
    from: {
      base?: ThemeBase | undefined;
      replaces?: string | undefined;
      source?: PluginSource | undefined;
    } = {},
  ): ThemeVersion {
    this.allow(p, { can: "suggest", on: "themes", to: "propose theme changes" });
    const id = uuidv7();
    const at = this.now();
    this.change(() => {
      this.db.themeVersions.add({
        id,
        files,
        note,
        status: "proposed",
        createdBy: p.id,
        createdAt: at,
        base: from.base ?? null,
        replaces: from.replaces ?? null,
        source: from.source ?? null,
      });
      this.audit(p, "theme.propose", `theme:${id}`, `Proposed a theme change: ${note}`);
    });
    return {
      id,
      note,
      status: "proposed",
      createdBy: p.id,
      createdAt: at,
      files,
      base: from.base ?? null,
      replaces: from.replaces ?? null,
      source: from.source ?? null,
    };
  }

  /** Theme versions, newest first, without their files. */
  themeVersions(p: Principal): Omit<ThemeVersion, "files" | "base" | "source">[] {
    this.allow(p, { can: "suggest", on: "themes", to: "see theme versions" });
    const rows = this.db.themeVersions
      .newest("id")
      .limit(100)
      .only("id", "note", "status", "createdBy", "createdAt", "replaces")
      .all();
    return rows.map((r) => ({
      id: r.id,
      note: r.note,
      status: r.status,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
      replaces: r.replaces,
    }));
  }

  themeVersion(p: Principal, id: string): ThemeVersion {
    this.allow(p, { can: "suggest", on: "themes", to: "see theme versions" });
    const row = this.db.themeVersions.find({ id }).first();
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "theme version", id });
    return toThemeVersion(row);
  }

  /** The theme version in use, or null for the theme folder named in the config. For the site itself. */
  activeTheme(): ThemeVersion | null {
    const row = this.db.themeVersions.find({ status: "active" }).first();
    return row ? toThemeVersion(row) : null;
  }

  /**
   * Switch the live site to a theme version, or back to the theme folder with `null`. Only the owner
   * can: agents propose, people decide (invariant 9). Earlier versions stay, so this is also the rollback.
   * The first time a version from npm is used, it's someone who manages the site, with their passkey.
   */
  useTheme(p: Principal, id: string | null): void {
    this.allow(p, { can: "manage", on: "themes", to: "switch the site's theme" });
    const source = id ? this.themeVersion(p, id).source : null;
    if (source) this.mayUseNpmTheme(p, source);
    this.change(() => {
      if (source) {
        this.db.npmThemes.find({ package: source.package }).set({ listed: false });
        this.db.npmThemes
          .find({ package: source.package, version: source.version })
          .set({ approved: true, listed: true });
      }
      this.db.themeVersions.find({ status: "active" }).set({ status: "retired" });
      if (id) this.db.themeVersions.find({ id }).set({ status: "active" });
      this.audit(
        p,
        "theme.use",
        `theme:${id ?? "original"}`,
        id
          ? `Switched the site to theme version ${id}`
          : "Switched the site back to its original theme",
      );
      this.notify("site.theme_changed", { version: id });
    });
    for (const listener of this.themeListeners) listener(this.activeTheme());
  }

  /** Called after the owner switches theme versions, with the version now in use (null: the theme folder). */
  onThemeChange(listener: (version: ThemeVersion | null) => void): () => void {
    this.themeListeners.add(listener);
    return () => this.themeListeners.delete(listener);
  }

  /** Refuse now if `p` may not look for themes on npm. Asking npm is for people, never for Claude. */
  mayLookForThemes(p: Principal): void {
    this.allow(p, { can: "manage", on: "settings", to: "look for themes on npm", person: true });
  }

  /**
   * Refuse now, before anything is stored, if `p` may not put this version from npm in use. The first
   * time, it's code from outside that nobody here agreed to yet, so it always asks for a passkey.
   */
  mayUseNpmTheme(p: Principal, source: PluginSource): void {
    this.allow(p, { can: "manage", on: "themes", to: "switch the site's theme" });
    const row = this.db.npmThemes
      .find({ package: source.package, version: source.version })
      .only("approved")
      .first();
    if (row?.approved) return;
    this.allow(p, {
      can: "manage",
      on: "settings",
      to: "use a theme from npm",
      person: true,
      confirm: true,
    });
  }

  /** Remember a version of a theme npm has, so what's used later is what was shown. */
  keepNpmTheme(found: NpmTheme): void {
    this.tx(() => {
      const { package: name, version, about } = found;
      const known = this.db.npmThemes.find({ package: name, version });
      const lookedAt = this.now();
      // A version the site already has keeps its files, because those are the ones someone agreed to.
      if (known.any()) known.set({ about, lookedAt });
      else this.db.npmThemes.add({ ...found, lookedAt });
      // Ones that were only looked at are forgotten after a day, except the newest of a theme the site has.
      const dayAgo = new Date(this.clock().getTime() - 86_400_000).toISOString();
      this.db
        .prepare(
          `DELETE FROM npm_themes AS t WHERE looked_at < ? AND listed = 0
           AND NOT EXISTS (SELECT 1 FROM theme_versions v WHERE v.source IS NOT NULL
             AND json_extract(v.source, '$.package') = t.package AND json_extract(v.source, '$.version') = t.version)
           AND NOT (EXISTS (SELECT 1 FROM npm_themes l WHERE l.package = t.package AND l.listed = 1)
             AND t.looked_at = (SELECT max(looked_at) FROM npm_themes n WHERE n.package = t.package))`,
        )
        .run(dayAgo);
    });
  }

  /** A theme from npm: one version of it, or the one npm had when someone last looked. */
  npmTheme(name: string, version?: string): NpmTheme | null {
    const found = this.db.npmThemes.find({ package: name, ...(version ? { version } : {}) });
    const row = found.newest("lookedAt").first();
    return row ? toNpmTheme(row) : null;
  }

  /** The themes from npm this site has, each in the version it last used. */
  npmThemes(): NpmTheme[] {
    return this.db.npmThemes.find({ listed: true }).oldest("package").all().map(toNpmTheme);
  }

  /** Take a theme from npm off the Theme page. Its versions and settings stay, so it can come back. */
  removeNpmTheme(p: Principal, name: string): void {
    this.allow(p, { can: "manage", on: "themes", to: "remove a theme" });
    if (this.activeTheme()?.source?.package === name)
      throw new ContentFlurryError("CF-THM011", { name });
    this.change(() => {
      const changes = this.db.npmThemes
        .find({ package: name, listed: true })
        .set({ listed: false });
      if (changes) this.audit(p, "theme.remove", `theme:${name}`, `Removed the theme ${name}`);
    });
  }

  /** Refuse now, before anything is stored, if `p` may not change plugins or hasn't just confirmed it's them. */
  mayChangePlugins(p: Principal, action: string): void {
    this.allow(p, { can: "manage", on: "plugins", to: action, confirm: true });
  }

  /** Store a plugin's complete source as a new version. It changes nothing until the owner switches to it. */
  proposePlugin(
    p: Principal,
    name: string,
    files: Record<string, string>,
    note: string,
    from: {
      base?: ThemeBase | undefined;
      replaces?: string | undefined;
      source?: PluginSource | undefined;
    } = {},
  ): PluginVersion {
    this.allow(p, { can: "suggest", on: "plugins", to: "propose plugin changes" });
    const id = uuidv7();
    const at = this.now();
    this.change(() => {
      this.db.pluginVersions.add({
        id,
        name,
        files,
        note,
        status: "proposed",
        createdBy: p.id,
        createdAt: at,
        base: from.base ?? null,
        replaces: from.replaces ?? null,
        source: from.source ?? null,
      });
      this.audit(
        p,
        "plugin.propose",
        `plugin:${name}`,
        `Proposed a change to plugin ${name}: ${note}`,
      );
    });
    return {
      id,
      name,
      note,
      status: "proposed",
      createdBy: p.id,
      createdAt: at,
      files,
      base: from.base ?? null,
      replaces: from.replaces ?? null,
      source: from.source ?? null,
    };
  }

  /** Refuse now if `p` may not look for plugins on npm. Asking npm is for people, never for Claude. */
  mayLookForPlugins(p: Principal): void {
    this.allow(p, { can: "manage", on: "settings", to: "look for plugins on npm", person: true });
  }

  /** Remember the newest version npm has of a plugin, so what's added later is what was shown. */
  keepNpmPlugin(found: NpmPlugin): void {
    // Ones that were only looked at are forgotten after a day.
    const inUse = new Set(this.activePluginVersions().flatMap((v) => v.source?.package ?? []));
    const dayAgo = new Date(this.clock().getTime() - 86_400_000).toISOString();
    const old = this.db.npmPlugins
      .find({ lookedAt: under(dayAgo) })
      .only("package")
      .all();
    for (const row of old)
      if (!inUse.has(row.package)) this.db.npmPlugins.find({ package: row.package }).remove();
    this.db.npmPlugins.put({ ...found, lookedAt: this.now() });
  }

  npmPlugin(name: string): (NpmPlugin & { lookedAt: string }) | null {
    return this.db.npmPlugins.find({ package: name }).first();
  }

  /** Whether anything of a type is stored, even when nothing on the site knows the type any more. */
  holdsAny(type: string): boolean {
    return this.db.documents.find({ type }).any();
  }

  /** Plugin versions, newest first, without their files. */
  pluginVersions(p: Principal): Omit<PluginVersion, "files" | "base" | "source">[] {
    this.allow(p, { can: "suggest", on: "plugins", to: "see plugin versions" });
    const rows = this.db.pluginVersions
      .newest("id")
      .limit(200)
      .only("id", "name", "note", "status", "createdBy", "createdAt", "replaces")
      .all();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      note: r.note,
      status: r.status,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
      replaces: r.replaces,
    }));
  }

  pluginVersion(p: Principal, id: string): PluginVersion {
    this.allow(p, { can: "suggest", on: "plugins", to: "see plugin versions" });
    const row = this.db.pluginVersions.find({ id }).first();
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "plugin version", id });
    return toPluginVersion(row);
  }

  /** The versions in use, one per plugin at most. For the site itself, at start. */
  activePluginVersions(): PluginVersion[] {
    const rows = this.db.pluginVersions.find({ status: "active" }).all();
    return rows.map(toPluginVersion);
  }

  /**
   * The last version used of each plugin that isn't on a version now: ones that were removed, and
   * ones back on their folder. For the site itself, which still needs a removed plugin's types to
   * keep what it stored readable for the owner and away from AI agents.
   */
  removedPluginVersions(): PluginVersion[] {
    const ids = this.db.ask<{ id: string }>(
      `SELECT max(id) AS id FROM plugin_versions WHERE status = 'retired'
         AND name NOT IN (SELECT name FROM plugin_versions WHERE status = 'active') GROUP BY name`,
    );
    return this.db.pluginVersions
      .find({ id: oneOf(ids.map((r) => r.id)) })
      .all()
      .map(toPluginVersion);
  }

  /**
   * Take a plugin off the site. Its versions and what it stored stay; what the owner allowed it is
   * forgotten, so adding it again asks again. Never asks for a passkey, like turning one off.
   */
  async removePlugin(p: Principal, name: string): Promise<void> {
    this.allow(p, { can: "manage", on: "plugins", to: "remove plugins" });
    this.change(() => {
      this.db.pluginVersions.find({ status: "active", name }).set({ status: "retired" });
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
    for (const listener of this.pluginListeners) await listener(name, null);
    this.emitTags([`plugin:${name}`, "plugins"]);
  }

  /**
   * Switch a plugin to a version, or back to its folder with `null`. Only someone who manages
   * plugins can (the owner). Earlier versions stay, so this is also the rollback.
   */
  async usePluginVersion(p: Principal, name: string, id: string | null): Promise<void> {
    this.allow(p, { can: "manage", on: "plugins", to: "switch plugin versions", confirm: true });
    if (id && this.pluginVersion(p, id).name !== name) {
      throw new ContentFlurryError("CF-DOC001", { what: `version of plugin ${name}`, id });
    }
    this.change(() => {
      this.db.pluginVersions.find({ status: "active", name }).set({ status: "retired" });
      if (id) this.db.pluginVersions.find({ id }).set({ status: "active" });
      this.audit(
        p,
        "plugin.use",
        `plugin:${name}`,
        id
          ? `Switched plugin ${name} to version ${id}`
          : `Switched plugin ${name} back to its folder`,
      );
    });
    const version = id ? this.pluginVersion(p, id) : null;
    for (const listener of this.pluginListeners) await listener(name, version);
    // After the swap, so no page is cached with the old version's output.
    this.emitTags([`plugin:${name}`, "plugins"]);
  }

  /** Called after the owner switches a plugin's version (null: back to its folder). */
  onPluginVersionChange(
    listener: (name: string, version: PluginVersion | null) => void | Promise<void>,
  ): () => void {
    this.pluginListeners.add(listener);
    return () => this.pluginListeners.delete(listener);
  }

  /** State of one plugin, for the plugin host (a system principal). New plugins start pending. */
  pluginState(name: string): PluginState {
    const row = this.db.plugins.find({ name }).first();
    if (row) return toPluginState(row);
    this.db.plugins.add({ name, status: "pending", updatedAt: this.now() });
    return { name, status: "pending", approved: [], failures: 0, lastError: null };
  }

  /**
   * The owner approves exactly the permissions they saw. The plugin's principal gets them as sentences,
   * so the broker checks every call the plugin makes against what the owner approved.
   */
  approvePlugin(p: Principal, name: string, permissions: readonly string[]): void {
    this.allow(p, { can: "manage", on: "plugins", to: "approve plugins", confirm: true });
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
    this.allow(p, { can: "manage", on: "plugins", to: "change a plugin's settings" });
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

  /** Where the owner put plugins' pieces. One that isn't here is where its plugin puts it. */
  pluginPlaces(): PluginPlace[] {
    return this.db.ask<PluginPlace>(
      "SELECT plugin, slot, place, position FROM plugin_places ORDER BY position, plugin, slot",
    );
  }

  /** Put pieces somewhere, checked by the plugin host. It shows on the site straight away. */
  setPluginPlaces(p: Principal, pieces: readonly PluginPlace[], summary: string): void {
    this.allow(p, { can: "manage", on: "themes", to: "choose where plugins show" });
    this.confirmBefore(p, [["manage", "themes"]], "choose where plugins show");
    this.change(() => {
      for (const piece of pieces) this.db.pluginPlaces.put(piece);
      this.audit(p, "plugin.places", "plugin-places", summary);
    });
    this.emitTags(["plugins"]);
  }

  // ---------- outside services plugins contact (D-117) ----------

  /** Which addresses the owner filled in, and whether there's a key. Never the key itself. */
  pluginServices(
    p: Principal,
    plugin: string,
  ): { service: string; host: string; hasKey: boolean }[] {
    this.allow(p, { can: "manage", on: "plugins", to: "see plugins" });
    const rows = this.db.pluginServices.find({ plugin }).all();
    return rows.map((r) => ({ service: r.service, host: r.host, hasKey: r.secretKey !== null }));
  }

  /** Save where a service is and its key. Without a key, the one for the same address stays. */
  savePluginService(
    p: Principal,
    siteSecret: string,
    plugin: string,
    service: string,
    input: { host: string; key?: string },
  ): void {
    this.allow(p, {
      can: "manage",
      on: "plugins",
      to: "change which services a plugin contacts",
      confirm: true,
    });
    this.allow(p, {
      can: "manage",
      on: "settings",
      to: "change which services a plugin contacts",
      person: true,
    });
    if (serviceHost(input.host) !== input.host)
      throw new Error("The address wasn't checked first.");
    const before = this.db.pluginServices.find({ plugin, service }).first();
    const same = before?.host === input.host;
    if (same && !input.key) return;
    // A key never follows to another address, or changing the address would give it away.
    const sealed = input.key ? sealPassword(siteSecret, input.key, "plugin-key") : null;
    this.change(() => {
      this.db.pluginServices.put({ plugin, service, host: input.host, secretKey: sealed });
      this.audit(
        p,
        "plugin.service",
        `plugin:${plugin}`,
        `Set ${input.host}${input.key ? " and its key" : ""} for plugin ${plugin}`,
      );
    });
  }

  /** For the plugin host, which adds the key to a request. The key is null when there's none it can open. */
  pluginServiceAccount(
    siteSecret: string,
    plugin: string,
    service: string,
  ): { host: string; key: string | null } | null {
    const row = this.db.pluginServices.find({ plugin, service }).first();
    return row
      ? {
          host: row.host,
          key: row.secretKey && openPassword(siteSecret, row.secretKey, "plugin-key"),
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
    const n = this.db.pluginCalls.find({ plugin: call.plugin, at: over(hourAgo) }).count();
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
    this.allow(p, { can: "manage", on: "plugins", to: "see plugins" });
    return this.db.pluginCalls
      .find({ plugin })
      .newest("at")
      .limit(limit)
      .only("service", "host", "method", "at", "status", "problem", "took")
      .all();
  }

  prunePluginCalls(): number {
    const cutoff = new Date(Date.parse(this.now()) - keepCallDays * 86_400_000).toISOString();
    return this.db.pluginCalls.find({ at: under(cutoff) }).remove();
  }

  disablePlugin(p: Principal, name: string, reason: string | null = null): void {
    if (p.kind !== "system")
      this.allow(p, { can: "manage", on: "plugins", to: "turn off plugins" });
    this.pluginState(name);
    this.change(() => {
      this.db.plugins.find({ name }).set({
        status: "disabled",
        updatedAt: this.now(),
        ...(reason ? { lastError: reason } : {}),
      });
      // While it's off it misses what happens, so nothing from now runs when it's back on.
      this.db.pluginJobs.find({ plugin: name, nextAt: filled }).remove();
      this.db.pluginSchedules.find({ plugin: name }).remove();
      this.audit(
        p,
        "plugin.disable",
        `plugin:${name}`,
        reason ? `Turned off plugin ${name}: ${reason}` : `Turned off plugin ${name}`,
      );
      if (p.kind === "system")
        this.tellOwner("problem", {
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
    this.db.plugins.find({ name, failures: over(0) }).set({ failures: 0 });
  }

  /**
   * Add or update the types plugins own, after a plugin loads or the owner switches its version. One
   * without a `route` is private, also to agents. One with a `route` is content like any other (D-140).
   * A plugin can't replace a built-in or config type. Returns the types that had to stay private.
   */
  setPluginTypes(types: Record<string, TypeDef>): string[] {
    const kept: string[] = [];
    for (const [name, def] of Object.entries(types)) {
      this.checkName(name);
      if (name in this.types && !this.pluginDefs.has(name)) {
        throw new Error(`A plugin can't redefine the type ${name}.`);
      }
      const open = Boolean(def.route) && this.opensType(name);
      if (def.route && !open) kept.push(name);
      const { route: _, ...hidden } = def;
      this.pluginDefs.set(name, def);
      this.types[name] = this.addressed(name, open ? def : hidden);
      if (open) this.collectedTypes.delete(name);
      else {
        this.collectedTypes.add(name);
        this.closeType(name);
      }
      this.validators.delete(name);
    }
    return kept;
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
