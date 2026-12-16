import type { TypeDef } from "@contentflurry/schema";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { oneLine, openPassword, sealPassword } from "../mail.ts";
import type { Permission, Principal } from "../permissions.ts";
import { keepCallDays, maxPluginCalls, type PluginCall } from "../plugin-jobs.ts";
import type { NpmPlugin, NpmTheme, PluginSource } from "../updates.ts";
import { serviceHost } from "../webhooks.ts";
import { uuidv7 } from "./helpers.ts";
import { Leaving } from "./leaving.ts";
import type { PluginPlace, PluginState, PluginVersion, ThemeBase, ThemeVersion } from "./types.ts";

interface NpmThemeRow {
  package: string;
  version: string;
  files: string;
  fonts: string;
  about: string;
}

const toNpmTheme = (r: NpmThemeRow): NpmTheme => ({
  package: r.package,
  version: r.version,
  files: JSON.parse(r.files) as NpmTheme["files"],
  fonts: JSON.parse(r.fonts) as NpmTheme["fonts"],
  about: JSON.parse(r.about) as NpmTheme["about"],
});

interface ThemeRow {
  base: string | null;
  replaces: string | null;
  source: string | null;
  id: string;
  files: string;
  note: string;
  status: ThemeVersion["status"];
  created_by: string;
  created_at: string;
}

function toThemeVersion(r: ThemeRow): ThemeVersion {
  return {
    id: r.id,
    note: r.note,
    status: r.status,
    createdBy: r.created_by,
    createdAt: r.created_at,
    files: JSON.parse(r.files) as Record<string, string>,
    base: r.base ? (JSON.parse(r.base) as ThemeBase) : null,
    replaces: r.replaces ?? null,
    source: r.source ? (JSON.parse(r.source) as PluginSource) : null,
  };
}

interface PluginVersionRow extends ThemeRow {
  name: string;
}

function toPluginVersion(r: PluginVersionRow): PluginVersion {
  return { ...toThemeVersion(r), name: r.name };
}

interface PluginRow {
  name: string;
  status: PluginState["status"];
  approved: string;
  failures: number;
  last_error: string | null;
}

function toPluginState(r: PluginRow): PluginState {
  return {
    name: r.name,
    status: r.status,
    approved: JSON.parse(r.approved) as Permission[],
    failures: r.failures,
    lastError: r.last_error,
  };
}

/** Themes and plugins: their versions, what the owner approved, their settings, and the types they bring. */
export abstract class Extensions extends Leaving {
  /** State of every plugin the site has seen. Anyone who manages principals can see it. */
  plugins(p: Principal): PluginState[] {
    this.require(p, "principals:manage", "see plugins");
    return (
      this.db.prepare("SELECT * FROM plugins ORDER BY name").all() as unknown as PluginRow[]
    ).map(toPluginState);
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
    this.require(p, "theme:propose", "propose theme changes");
    const id = uuidv7();
    const at = this.now();
    this.tx(() => {
      this.db
        .prepare(
          "INSERT INTO theme_versions (id, files, note, status, created_by, created_at, base, replaces, source) VALUES (?, ?, ?, 'proposed', ?, ?, ?, ?, ?)",
        )
        .run(
          id,
          JSON.stringify(files),
          note,
          p.id,
          at,
          from.base ? JSON.stringify(from.base) : null,
          from.replaces ?? null,
          from.source ? JSON.stringify(from.source) : null,
        );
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
    this.require(p, "theme:propose", "see theme versions");
    const rows = this.db
      .prepare(
        "SELECT id, note, status, created_by, created_at, replaces FROM theme_versions ORDER BY id DESC LIMIT 100",
      )
      .all() as unknown as ThemeRow[];
    return rows.map((r) => ({
      id: r.id,
      note: r.note,
      status: r.status,
      createdBy: r.created_by,
      createdAt: r.created_at,
      replaces: r.replaces,
    }));
  }

  themeVersion(p: Principal, id: string): ThemeVersion {
    this.require(p, "theme:propose", "see theme versions");
    const row = this.db.prepare("SELECT * FROM theme_versions WHERE id = ?").get(id) as
      | ThemeRow
      | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "theme version", id });
    return toThemeVersion(row);
  }

  /** The theme version in use, or null for the theme folder named in the config. For the site itself. */
  activeTheme(): ThemeVersion | null {
    const row = this.db.prepare("SELECT * FROM theme_versions WHERE status = 'active'").get() as
      | ThemeRow
      | undefined;
    return row ? toThemeVersion(row) : null;
  }

  /**
   * Switch the live site to a theme version, or back to the theme folder with `null`. Only the owner
   * can: agents propose, people decide (invariant 9). Earlier versions stay, so this is also the rollback.
   * The first time a version from npm is used, it's someone who manages the site, with their passkey.
   */
  useTheme(p: Principal, id: string | null): void {
    this.require(p, "theme:activate", "switch the site's theme");
    const source = id ? this.themeVersion(p, id).source : null;
    if (source) this.mayUseNpmTheme(p, source);
    this.tx(() => {
      if (source) {
        this.db.prepare("UPDATE npm_themes SET listed = 0 WHERE package = ?").run(source.package);
        this.db
          .prepare(
            "UPDATE npm_themes SET approved = 1, listed = 1 WHERE package = ? AND version = ?",
          )
          .run(source.package, source.version);
      }
      this.db.prepare("UPDATE theme_versions SET status = 'retired' WHERE status = 'active'").run();
      if (id) this.db.prepare("UPDATE theme_versions SET status = 'active' WHERE id = ?").run(id);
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
    this.peopleManaging(p, "look for themes on npm");
    this.require(p, "theme:propose", "look for themes on npm");
  }

  /**
   * Refuse now, before anything is stored, if `p` may not put this version from npm in use. The first
   * time, it's code from outside that nobody here agreed to yet, so it always asks for a passkey.
   */
  mayUseNpmTheme(p: Principal, source: PluginSource): void {
    this.require(p, "theme:activate", "switch the site's theme");
    const row = this.db
      .prepare("SELECT approved FROM npm_themes WHERE package = ? AND version = ?")
      .get(source.package, source.version) as { approved: number } | undefined;
    if (row?.approved) return;
    this.peopleManaging(p, "use a theme from npm");
    this.confirmed(p, "use a theme from npm");
  }

  /** Remember a version of a theme npm has, so what's used later is what was shown. */
  keepNpmTheme(found: NpmTheme): void {
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO npm_themes (package, version, files, fonts, about, looked_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (package, version) DO UPDATE SET about = excluded.about, looked_at = excluded.looked_at`,
        )
        .run(
          found.package,
          found.version,
          JSON.stringify(found.files),
          JSON.stringify(found.fonts),
          JSON.stringify(found.about),
          this.now(),
        );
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
    const row = (
      version === undefined
        ? this.db
            .prepare(
              "SELECT * FROM npm_themes WHERE package = ? ORDER BY looked_at DESC, rowid DESC LIMIT 1",
            )
            .get(name)
        : this.db
            .prepare("SELECT * FROM npm_themes WHERE package = ? AND version = ?")
            .get(name, version)
    ) as NpmThemeRow | undefined;
    return row ? toNpmTheme(row) : null;
  }

  /** The themes from npm this site has, each in the version it last used. */
  npmThemes(): NpmTheme[] {
    return (
      this.db
        .prepare("SELECT * FROM npm_themes WHERE listed = 1 ORDER BY package")
        .all() as unknown as NpmThemeRow[]
    ).map(toNpmTheme);
  }

  /** Take a theme from npm off the Theme page. Its versions and settings stay, so it can come back. */
  removeNpmTheme(p: Principal, name: string): void {
    this.peopleManaging(p, "remove a theme");
    this.require(p, "theme:activate", "remove a theme");
    if (this.activeTheme()?.source?.package === name)
      throw new ContentFlurryError("CF-THM011", { name });
    this.tx(() => {
      const { changes } = this.db
        .prepare("UPDATE npm_themes SET listed = 0 WHERE package = ? AND listed = 1")
        .run(name);
      if (changes) this.audit(p, "theme.remove", `theme:${name}`, `Removed the theme ${name}`);
    });
  }

  /** Refuse now, before anything is stored, if `p` may not change plugins or hasn't just confirmed it's them. */
  mayChangePlugins(p: Principal, action: string): void {
    this.requireConfirmed(p, "principals:manage", action);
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
    this.require(p, "plugin:propose", "propose plugin changes");
    const id = uuidv7();
    const at = this.now();
    this.tx(() => {
      this.db
        .prepare(
          "INSERT INTO plugin_versions (id, name, files, note, status, created_by, created_at, base, replaces, source) VALUES (?, ?, ?, ?, 'proposed', ?, ?, ?, ?, ?)",
        )
        .run(
          id,
          name,
          JSON.stringify(files),
          note,
          p.id,
          at,
          from.base ? JSON.stringify(from.base) : null,
          from.replaces ?? null,
          from.source ? JSON.stringify(from.source) : null,
        );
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
    this.peopleManaging(p, "look for plugins on npm");
  }

  /** Remember the newest version npm has of a plugin, so what's added later is what was shown. */
  keepNpmPlugin(found: NpmPlugin): void {
    // Ones that were only looked at are forgotten after a day.
    const inUse = new Set(this.activePluginVersions().flatMap((v) => v.source?.package ?? []));
    const dayAgo = new Date(this.clock().getTime() - 86_400_000).toISOString();
    const old = this.db
      .prepare("SELECT package FROM npm_plugins WHERE looked_at < ?")
      .all(dayAgo) as { package: string }[];
    for (const row of old)
      if (!inUse.has(row.package))
        this.db.prepare("DELETE FROM npm_plugins WHERE package = ?").run(row.package);
    this.db
      .prepare(
        "INSERT OR REPLACE INTO npm_plugins (package, version, files, about, looked_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        found.package,
        found.version,
        JSON.stringify(found.files),
        JSON.stringify(found.about),
        this.now(),
      );
  }

  npmPlugin(name: string): (NpmPlugin & { lookedAt: string }) | null {
    const row = this.db.prepare("SELECT * FROM npm_plugins WHERE package = ?").get(name) as
      | { package: string; version: string; files: string; about: string; looked_at: string }
      | undefined;
    return row
      ? {
          package: row.package,
          version: row.version,
          files: JSON.parse(row.files) as NpmPlugin["files"],
          about: JSON.parse(row.about) as NpmPlugin["about"],
          lookedAt: row.looked_at,
        }
      : null;
  }

  /** Whether anything of a type is stored, even when nothing on the site knows the type any more. */
  holdsAny(type: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM documents WHERE type = ? LIMIT 1").get(type));
  }

  /** Plugin versions, newest first, without their files. */
  pluginVersions(p: Principal): Omit<PluginVersion, "files" | "base" | "source">[] {
    this.require(p, "plugin:propose", "see plugin versions");
    const rows = this.db
      .prepare(
        "SELECT id, name, note, status, created_by, created_at, replaces FROM plugin_versions ORDER BY id DESC LIMIT 200",
      )
      .all() as unknown as PluginVersionRow[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      note: r.note,
      status: r.status,
      createdBy: r.created_by,
      createdAt: r.created_at,
      replaces: r.replaces,
    }));
  }

  pluginVersion(p: Principal, id: string): PluginVersion {
    this.require(p, "plugin:propose", "see plugin versions");
    const row = this.db.prepare("SELECT * FROM plugin_versions WHERE id = ?").get(id) as
      | PluginVersionRow
      | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "plugin version", id });
    return toPluginVersion(row);
  }

  /** The versions in use, one per plugin at most. For the site itself, at start. */
  activePluginVersions(): PluginVersion[] {
    const rows = this.db
      .prepare("SELECT * FROM plugin_versions WHERE status = 'active'")
      .all() as unknown as PluginVersionRow[];
    return rows.map(toPluginVersion);
  }

  /**
   * The last version used of each plugin that isn't on a version now: ones that were removed, and
   * ones back on their folder. For the site itself, which still needs a removed plugin's types to
   * keep what it stored readable for the owner and away from AI agents.
   */
  removedPluginVersions(): PluginVersion[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM plugin_versions WHERE id IN (
           SELECT max(id) FROM plugin_versions WHERE status = 'retired'
             AND name NOT IN (SELECT name FROM plugin_versions WHERE status = 'active') GROUP BY name)`,
      )
      .all() as unknown as PluginVersionRow[];
    return rows.map(toPluginVersion);
  }

  /**
   * Take a plugin off the site. Its versions and what it stored stay; what the owner allowed it is
   * forgotten, so adding it again asks again. Never asks for a passkey, like turning one off.
   */
  async removePlugin(p: Principal, name: string): Promise<void> {
    this.require(p, "principals:manage", "remove plugins");
    this.tx(() => {
      this.db
        .prepare(
          "UPDATE plugin_versions SET status = 'retired' WHERE status = 'active' AND name = ?",
        )
        .run(name);
      this.db.prepare("DELETE FROM plugins WHERE name = ?").run(name);
      this.db.prepare("DELETE FROM plugin_jobs WHERE plugin = ?").run(name);
      this.db.prepare("DELETE FROM plugin_schedules WHERE plugin = ?").run(name);
      this.db.prepare("DELETE FROM plugin_services WHERE plugin = ?").run(name);
      this.db.prepare("DELETE FROM plugin_calls WHERE plugin = ?").run(name);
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
    this.requireConfirmed(p, "principals:manage", "switch plugin versions");
    if (id && this.pluginVersion(p, id).name !== name) {
      throw new ContentFlurryError("CF-DOC001", { what: `version of plugin ${name}`, id });
    }
    this.tx(() => {
      this.db
        .prepare(
          "UPDATE plugin_versions SET status = 'retired' WHERE status = 'active' AND name = ?",
        )
        .run(name);
      if (id) this.db.prepare("UPDATE plugin_versions SET status = 'active' WHERE id = ?").run(id);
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
    const row = this.db.prepare("SELECT * FROM plugins WHERE name = ?").get(name) as
      | PluginRow
      | undefined;
    if (row) return toPluginState(row);
    this.db
      .prepare("INSERT INTO plugins (name, status, updated_at) VALUES (?, 'pending', ?)")
      .run(name, this.now());
    return { name, status: "pending", approved: [], failures: 0, lastError: null };
  }

  /**
   * The owner approves exactly the permissions they saw. The plugin's principal gets them as grants,
   * so the broker checks every call the plugin makes against what the owner approved.
   */
  approvePlugin(p: Principal, name: string, permissions: readonly Permission[]): void {
    this.requireConfirmed(p, "principals:manage", "approve plugins");
    this.pluginState(name);
    this.tx(() => {
      this.db
        .prepare(
          "UPDATE plugins SET status = 'active', approved = ?, failures = 0, last_error = NULL, updated_at = ? WHERE name = ?",
        )
        .run(JSON.stringify(permissions), this.now(), name);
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
    const row = this.db.prepare("SELECT settings FROM plugin_settings WHERE name = ?").get(name) as
      | { settings: string }
      | undefined;
    return row ? (JSON.parse(row.settings) as Record<string, unknown>) : {};
  }

  /** Store the owner's choices, checked by the plugin host. They show on the site straight away. */
  setPluginSettings(p: Principal, name: string, settings: Record<string, unknown>): void {
    this.require(p, "principals:manage", "change a plugin's settings");
    this.confirmBefore(p, ["content:publish:site"], "change a plugin's settings");
    const before = this.pluginSettings(name);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(settings)])].filter(
      (key) => JSON.stringify(before[key]) !== JSON.stringify(settings[key]),
    );
    if (!changed.length) return;
    this.tx(() => {
      this.db
        .prepare(
          "INSERT INTO plugin_settings (name, settings, updated_at) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET settings = excluded.settings, updated_at = excluded.updated_at",
        )
        .run(name, JSON.stringify(settings), this.now());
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
    return this.db
      .prepare(
        "SELECT plugin, slot, place, position FROM plugin_places ORDER BY position, plugin, slot",
      )
      .all() as unknown as PluginPlace[];
  }

  /** Put pieces somewhere, checked by the plugin host. It shows on the site straight away. */
  setPluginPlaces(p: Principal, pieces: readonly PluginPlace[], summary: string): void {
    this.require(p, "principals:manage", "choose where plugins show");
    this.confirmBefore(p, ["content:publish:site"], "choose where plugins show");
    this.tx(() => {
      const put = this.db.prepare(
        "INSERT INTO plugin_places (plugin, slot, place, position) VALUES (?, ?, ?, ?) ON CONFLICT (plugin, slot) DO UPDATE SET place = excluded.place, position = excluded.position",
      );
      for (const x of pieces) put.run(x.plugin, x.slot, x.place, x.position);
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
    this.require(p, "principals:manage", "see plugins");
    const rows = this.db
      .prepare("SELECT service, host, secret_key FROM plugin_services WHERE plugin = ?")
      .all(plugin) as { service: string; host: string; secret_key: string | null }[];
    return rows.map((r) => ({ service: r.service, host: r.host, hasKey: r.secret_key !== null }));
  }

  /** Save where a service is and its key. Without a key, the one for the same address stays. */
  savePluginService(
    p: Principal,
    siteSecret: string,
    plugin: string,
    service: string,
    input: { host: string; key?: string },
  ): void {
    this.requireConfirmed(p, "principals:manage", "change which services a plugin contacts");
    this.peopleManaging(p, "change which services a plugin contacts");
    if (serviceHost(input.host) !== input.host)
      throw new Error("The address wasn't checked first.");
    const before = this.db
      .prepare("SELECT host, secret_key FROM plugin_services WHERE plugin = ? AND service = ?")
      .get(plugin, service) as { host: string; secret_key: string | null } | undefined;
    const same = before?.host === input.host;
    if (same && !input.key) return;
    // A key never follows to another address, or changing the address would give it away.
    const sealed = input.key ? sealPassword(siteSecret, input.key, "plugin-key") : null;
    this.tx(() => {
      this.db
        .prepare(
          "INSERT OR REPLACE INTO plugin_services (plugin, service, host, secret_key) VALUES (?, ?, ?, ?)",
        )
        .run(plugin, service, input.host, sealed);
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
    const row = this.db
      .prepare("SELECT host, secret_key FROM plugin_services WHERE plugin = ? AND service = ?")
      .get(plugin, service) as { host: string; secret_key: string | null } | undefined;
    return row
      ? {
          host: row.host,
          key: row.secret_key && openPassword(siteSecret, row.secret_key, "plugin-key"),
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
    const { n } = this.db
      .prepare("SELECT count(*) AS n FROM plugin_calls WHERE plugin = ? AND at > ?")
      .get(call.plugin, hourAgo) as { n: number };
    if (n >= maxPluginCalls) return null;
    const id = uuidv7();
    this.db
      .prepare(
        "INSERT INTO plugin_calls (id, plugin, service, host, method, at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(id, call.plugin, call.service, call.host, call.method, this.now());
    return id;
  }

  finishPluginCall(id: string, result: { took: number; status?: number; problem?: string }): void {
    this.db
      .prepare("UPDATE plugin_calls SET status = ?, problem = ?, took = ? WHERE id = ?")
      .run(result.status ?? null, result.problem ?? null, result.took, id);
  }

  /** The latest requests a plugin made, newest first. */
  pluginCalls(p: Principal, plugin: string, limit = 50): PluginCall[] {
    this.require(p, "principals:manage", "see plugins");
    return this.db
      .prepare(
        "SELECT service, host, method, at, status, problem, took FROM plugin_calls WHERE plugin = ? ORDER BY at DESC, rowid DESC LIMIT ?",
      )
      .all(plugin, limit) as unknown as PluginCall[];
  }

  prunePluginCalls(): number {
    const cutoff = new Date(Date.parse(this.now()) - keepCallDays * 86_400_000).toISOString();
    return Number(this.db.prepare("DELETE FROM plugin_calls WHERE at < ?").run(cutoff).changes);
  }

  disablePlugin(p: Principal, name: string, reason: string | null = null): void {
    if (p.kind !== "system") this.require(p, "principals:manage", "turn off plugins");
    this.pluginState(name);
    this.tx(() => {
      this.db
        .prepare(
          "UPDATE plugins SET status = 'disabled', last_error = COALESCE(?, last_error), updated_at = ? WHERE name = ?",
        )
        .run(reason, this.now(), name);
      // While it's off it misses what happens, so nothing from now runs when it's back on.
      this.db.prepare("DELETE FROM plugin_jobs WHERE plugin = ? AND next_at IS NOT NULL").run(name);
      this.db.prepare("DELETE FROM plugin_schedules WHERE plugin = ?").run(name);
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
    this.db
      .prepare(
        "UPDATE plugins SET failures = failures + 1, last_error = ?, updated_at = ? WHERE name = ?",
      )
      .run(error.slice(0, 500), this.now(), name);
    return this.pluginState(name).failures;
  }

  recordPluginSuccess(name: string): void {
    this.db.prepare("UPDATE plugins SET failures = 0 WHERE name = ? AND failures > 0").run(name);
  }

  /**
   * Add or update the types plugins own, after a plugin loads or the owner switches its version. One
   * without a `route` is private, also to agents. One with a `route` is content like any other (D-140).
   * A plugin can't replace a built-in or config type. Returns the types that had to stay private.
   */
  setPluginTypes(types: Record<string, TypeDef>): string[] {
    const kept: string[] = [];
    for (const [name, def] of Object.entries(types)) {
      if (name in this.types && !this.pluginDefs.has(name)) {
        throw new Error(`A plugin can't redefine the type ${name}.`);
      }
      const open = Boolean(def.route) && this.opensType(name);
      if (def.route && !open) kept.push(name);
      const { route: _, ...hidden } = def;
      this.pluginDefs.set(name, def);
      this.types[name] = this.addressed(name, open ? def : hidden);
      if (open) this.privateTypes.delete(name);
      else {
        this.privateTypes.add(name);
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
    if (this.db.prepare("SELECT 1 FROM open_plugin_types WHERE type = ?").get(name)) return true;
    if (this.holdsAny(name)) return false;
    this.db.prepare("INSERT INTO open_plugin_types (type) VALUES (?)").run(name);
    return true;
  }

  /** A type that had pages and no longer does: nothing of it stays reachable. */
  private closeType(name: string): void {
    if (!this.db.prepare("DELETE FROM open_plugin_types WHERE type = ?").run(name).changes) return;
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
