import type { TypeDef } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { typeName } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { NpmPackages } from "../extensions/npm.ts";
import { PluginCalls, PluginServices } from "../extensions/plugin-services.ts";
import { Plugins } from "../extensions/plugins.ts";
import { ExtensionVersions } from "../extensions/versions.ts";
import { Widgets } from "../extensions/widgets.ts";
import { Leaving } from "./leaving.ts";

const adoptJob: Principal = { id: "system:types", kind: "system", name: "Content types" };

/** Themes and plugins, and the types plugins bring. */
export abstract class Extensions extends Leaving {
  /** The versions of the theme and the plugins. */
  readonly extensions = new ExtensionVersions({
    ...this.lent(),
    notify: (event, about) => this.notify(event, about),
    changed: (tags) => this.emitTags(tags),
  });

  /** Themes and plugins on npm. */
  readonly npm = new NpmPackages({
    ...this.lent(),
    clock: () => this.clock(),
    versions: this.extensions,
  });

  /** What the owner lets each plugin do. */
  readonly plugins = new Plugins({
    ...this.lent(),
    versions: this.extensions,
    ownerMail: this.ownerMail,
    may: (p, verb, on) => this.may(p, verb, on),
    confirmBefore: (...steps) => this.confirmBefore(...steps),
    changed: (tags) => this.emitTags(tags),
  });

  /** The outside services plugins contact. */
  readonly pluginServices = new PluginServices(this.lent());

  /** The requests plugins made. */
  readonly pluginCalls = new PluginCalls(this.lent());

  /** Where the owner put plugins' widgets. */
  readonly widgets = new Widgets({
    ...this.lent(),
    confirmBefore: (...steps) => this.confirmBefore(...steps),
    changed: (tags) => this.emitTags(tags),
  });

  /** Whether anything of a type is stored, even when nothing on the site knows the type any more. */
  holdsAny(type: string): boolean {
    return this.db.documents.find({ type }).any();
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
