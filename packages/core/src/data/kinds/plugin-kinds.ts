import type { ContentType } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { isPluginKind, pluralOf } from "../../content/type-names.ts";
import { renameType } from "../fit-content.ts";
import { plainTableOf } from "../plain-kinds.ts";
import type { Fields } from "./fields.ts";
import type { Kinds } from "./kinds.ts";
import { type KindHost, relink } from "./known.ts";

const renameJob: Principal = { id: "system:types", kind: "system", name: "Content types" };

interface PluginKindHost extends KindHost {
  kinds: Kinds;
  fields: Fields;
  checkNames(type: string, def: ContentType): void;
}

/** Kinds of content plugins bring. The plugin host says which. */
export class PluginKinds {
  private readonly host: PluginKindHost;

  constructor(host: PluginKindHost) {
    this.host = host;
  }

  /** Whether anything of a type is stored, even when nothing on the site knows the type any more. */
  holdsAny(type: string): boolean {
    return [type, ...this.oldNames(type)].some((t) => this.host.holdsAny(t));
  }

  /**
   * Add or update the types plugins own, after a plugin loads or the owner switches its version. One
   * without a `route` is private, also to agents. One with a `route`, or `shown` without pages, is
   * content like any other (D-140, D-199).
   * Returns the types that had to stay private.
   */
  set(types: Record<string, ContentType>): string[] {
    const kept: string[] = [];
    // Looked at before anything changes, so it's all of a plugin's types or none.
    for (const [name, def] of Object.entries(types)) this.host.checkNames(name, def);
    for (const [name, def] of Object.entries(types)) {
      this.fromBefore(name);
      const opening = Boolean(def.route || def.drafts);
      const open = opening && this.opens(name);
      if (opening && !open) kept.push(name);
      const { route: _, drafts: __, ...hidden } = def;
      this.host.known.plugin.set(name, def);
      // A copy, since a site can add fields to one with pages.
      const own = this.host.addressed(name, { ...(open ? def : hidden) });
      this.host.known.types[name] = own;
      if (open) {
        this.host.known.collected.delete(name);
        this.host.known.own.set(name, own.fields);
      } else {
        this.host.known.own.delete(name);
        this.host.known.collected.add(name);
        this.close(name);
      }
      this.host.known.validators.delete(name);
    }
    this.host.fields.apply();
    return kept;
  }

  /** A plugin with these kinds of content was removed. What's in one stays, to be read, and an empty one goes. */
  gone(types: readonly string[]): void {
    const empty = types.filter((type) => this.host.known.plugin.has(type) && !this.holdsAny(type));
    for (const type of empty) {
      this.host.known.plugin.delete(type);
      this.host.known.collected.delete(type);
      this.host.known.own.delete(type);
      this.host.known.validators.delete(type);
      delete this.host.known.types[type];
    }
    if (!empty.length) return;
    this.host.kinds.apply();
    this.host.fields.apply();
    this.host.forgetPrefixes();
  }

  /** What a plugin's kind may have been called before 0.24.0, without what the site itself has now. */
  private oldNames(type: string): string[] {
    if (!isPluginKind(type)) return [];
    const [, plugin = "", name = ""] = type.split(".");
    const own = name === plugin || name === pluralOf(plugin) || name.startsWith(`${plugin}_`);
    return [`${plugin}_${name}`, ...(own ? [name] : [])].filter(
      (was) =>
        !(was in this.host.known.types) && !this.host.db.customTypes.find({ type: was }).any(),
    );
  }

  /**
   * What a plugin stored before 0.24.0 was called `shop_order`, and is `plugins.shop.order` now (D-237).
   * The plugin says what it's called today, so this is done when it loads. The site was backed up when
   * its database was brought up to date.
   */
  private fromBefore(type: string): void {
    const [, plugin = ""] = type.split(".");
    const { db } = this.host;
    const named = (old: string) => new RegExp(`(?<![\\w.])${old}(?!\\w)`, "g");
    // Its permissions name it even when nothing is stored yet.
    const allowed = db.plugins
      .all()
      .filter((p) => p.name.replaceAll("-", "_") === plugin)
      .flatMap((p) => p.approved);
    const old = this.oldNames(type).find(
      (was) =>
        this.host.holdsAny(was) ||
        db.openPluginTypes.find({ type: was }).any() ||
        allowed.some((text) => text.search(named(was)) >= 0),
    );
    if (!old || this.host.holdsAny(type)) return;
    this.host.change(() => {
      db.documents.find({ type: old }).set({ type });
      if (db.ask("SELECT 1 FROM sqlite_master WHERE name = ?", plainTableOf(old)).length) {
        db.exec(`ALTER TABLE ${plainTableOf(old)} RENAME TO ${plainTableOf(type)}`);
        // Its indexes keep their old names, so they're made again under the new one.
        for (const { name } of db.ask<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL",
          plainTableOf(type),
        ))
          db.exec(`DROP INDEX "${name}"`);
      }
      db.customFields.find({ type: old }).set({ type });
      relink(db, old, type);
      for (const table of ["addresses", "open_plugin_types", "erase_rules", "search"])
        db.prepare(`UPDATE OR REPLACE ${table} SET type = ? WHERE type = ?`).run(type, old);
      renameType(db, old, type);
      // What the owner allowed it stays allowed, under the new name.
      const now = (text: string) => {
        if (!text.startsWith("allow:")) return text.replaceAll(named(old), type);
        // A field can have the same name, such as the one that pairs a post with a video, and it stays.
        const ask = JSON.parse(text.slice("allow:".length)) as { tables: string[] };
        const tables = ask.tables.map((table) => table.replace(named(old), type));
        return `allow:${JSON.stringify({ ...ask, tables })}`;
      };
      for (const { name, approved } of db.plugins.all())
        db.plugins.find({ name }).set({ approved: approved.map(now) });
      this.host.audit(
        renameJob,
        "type.rename",
        `type:${type}`,
        `What the ${plugin} plugin keeps is called ${type} now. It was ${old}`,
      );
    });
    this.host.forgetPrefixes();
  }

  /**
   * Whether a plugin's type can have pages. What was stored while it was private may be about people,
   * so a later version of the plugin can't put it on the site.
   */
  private opens(name: string): boolean {
    if (this.host.db.openPluginTypes.find({ type: name }).any()) return true;
    if (this.holdsAny(name)) return false;
    this.host.db.openPluginTypes.add({ type: name });
    return true;
  }

  /** A type that had pages and no longer does: nothing of it stays reachable. */
  private close(name: string): void {
    if (!this.host.db.openPluginTypes.find({ type: name }).remove()) return;
    this.host.tx(() => {
      this.host.db
        .prepare(
          "DELETE FROM routes WHERE document_id IN (SELECT id FROM documents WHERE type = ?)",
        )
        .run(name);
      this.host.db.prepare("DELETE FROM search WHERE type = ?").run(name);
    });
    this.host.changed(["routes", "search", `type:${name}`]);
  }
}
