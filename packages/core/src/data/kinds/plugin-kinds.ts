import type { TypeDef } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { typeName } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { Fields } from "./fields.ts";
import type { Kinds } from "./kinds.ts";
import { type KindHost, nextFieldPosition } from "./known.ts";

const adoptJob: Principal = { id: "system:types", kind: "system", name: "Content types" };

interface PluginKindHost extends KindHost {
  kinds: Kinds;
  fields: Fields;
  checkNames(type: string, def: TypeDef): void;
}

/** Kinds of content plugins bring. The plugin host says which. */
export class PluginKinds {
  private readonly host: PluginKindHost;

  constructor(host: PluginKindHost) {
    this.host = host;
  }

  /** Kinds of content this site made that a plugin describes now, with how many items each has. */
  adopted(p: Principal): { type: string; items: number }[] {
    this.host.allow(p, { can: "see", table: "plugins", to: "see what plugins take over" });
    return [...this.host.known.adopted].map((type) => ({
      type,
      items: this.host.db.documents.find({ type }).count(),
    }));
  }

  /** Whether anything of a type is stored, even when nothing on the site knows the type any more. */
  holdsAny(type: string): boolean {
    return this.host.db.documents.find({ type }).any();
  }

  /**
   * Add or update the types plugins own, after a plugin loads or the owner switches its version. One
   * without a `route` is private, also to agents. One with a `route`, or `shown` without pages, is
   * content like any other (D-140, D-199).
   * A plugin can't replace a built-in or config type. One this site made itself becomes the plugin's, if
   * it has pages there too, and keeps everything in it. Returns the types that had to stay private.
   */
  set(types: Record<string, TypeDef>): string[] {
    const kept: string[] = [];
    // Looked at before anything changes, so it's all of a plugin's types or none.
    for (const [name, def] of Object.entries(types)) {
      this.host.checkNames(name, def);
      if (
        name in this.host.known.types &&
        !this.host.known.plugin.has(name) &&
        !(this.host.known.made.has(name) && def.route)
      )
        throw new ContentFlurryError("CF-PLG017", { type: name });
    }
    for (const [name, def] of Object.entries(types)) {
      if (def.route && this.host.db.customTypes.find({ type: name }).any()) this.adopt(name, def);
      else this.host.known.adopted.delete(name);
      const opening = Boolean(def.route || def.shown);
      const open = opening && this.opens(name);
      if (opening && !open) kept.push(name);
      const { route: _, shown: __, ...hidden } = def;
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

  /**
   * A plugin with these kinds of content was removed. One this site made is the site's own again, with
   * its items and the fields it had (D-188). One the plugin made stays for what's in it, to be read,
   * and goes if it holds nothing.
   */
  gone(types: readonly string[]): void {
    const back = types.filter((type) => this.host.known.adopted.has(type));
    const empty = types.filter(
      (type) =>
        this.host.known.plugin.has(type) &&
        !back.includes(type) &&
        !this.host.db.documents.find({ type }).any(),
    );
    for (const type of [...back, ...empty]) {
      this.host.known.adopted.delete(type);
      this.host.known.plugin.delete(type);
      this.host.known.collected.delete(type);
      this.host.known.own.delete(type);
      this.host.known.validators.delete(type);
      delete this.host.known.types[type];
    }
    if (!back.length && !empty.length) return;
    this.host.kinds.apply();
    this.host.fields.apply();
    this.host.forgetPrefixes();
  }

  /**
   * Let a plugin describe a kind of content this site made (D-188), such as books an import brought in
   * before the plugin for them. The site's own description stays beside it, for when the plugin goes.
   */
  private adopt(type: string, def: TypeDef): void {
    const before = this.host.known.types[type]?.fields ?? {};
    this.host.known.made.delete(type);
    this.host.known.adopted.add(type);
    if (this.host.db.openPluginTypes.find({ type }).any()) return;
    const versions = this.host.db.documents
      .find({ type })
      .all()
      .flatMap(({ id }) => this.host.db.versions.find({ documentId: id }).all());
    const filled = (name: string) =>
      versions.some(({ data }) => data[name] != null && data[name] !== "" && data[name] !== false);
    const added = new Set(
      this.host.db.customFields
        .find({ type })
        .all()
        .map((f) => f.name),
    );
    const prefix = this.host.known.usualPrefixes.get(type);
    this.host.change(() => {
      this.host.db.openPluginTypes.add({ type });
      // What the plugin has no place for stays in sight, as a field the site added.
      for (const [name, { group: _, ...field }] of Object.entries(before)) {
        if (Object.hasOwn(def.fields, name) || added.has(name) || !filled(name)) continue;
        this.host.db.customFields.add({
          type,
          name,
          field: { ...field, label: field.label ?? typeName(name) },
          position: nextFieldPosition(this.host.db),
        });
      }
      // Its pages stay where they are. The owner can move them, and then the old addresses redirect.
      if (prefix !== undefined && !this.host.chosenPrefixes().has(type) && versions.length)
        this.host.db.addresses.put({ type, prefix });
      this.host.audit(
        adoptJob,
        "type.adopt",
        `type:${type}`,
        `A plugin describes the content type “${this.host.kinds.called(type).one}” now`,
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
