import { Fields } from "../kinds/fields.ts";
import { Kinds, usual } from "../kinds/kinds.ts";
import type { KindHost } from "../kinds/known.ts";
import { LinkedChoices } from "../kinds/linked-choices.ts";
import { Moving } from "../kinds/moving.ts";
import { PluginKinds } from "../kinds/plugin-kinds.ts";
import { BackupLayer } from "./backups.ts";

/** The kinds of content there are, and their fields. */
export abstract class KindLayer extends BackupLayer {
  private readonly kindHost: KindHost = {
    ...this.lent(),
    known: {
      types: this.types,
      own: new Map(usual.map((type) => [type, this.types[type]?.fields ?? {}])),
      made: this.made,
      adopted: this.adopted,
      plugin: this.pluginDefs,
      collected: this.collectedTypes,
      removed: this.removedFields,
      usualPrefixes: this.usualPrefixes,
      validators: this.validators,
    },
    typeDef: (type) => this.typeDef(type),
    one: (type) => this.one(type),
    titleOf: (type) => this.titleOf(type),
    changed: (tags) => this.emitTags(tags),
    indexAll: (types) => this.indexAll(types),
    addressed: (type, def) => this.addressed(type, def),
    chosenPrefixes: () => this.chosenPrefixes(),
    forgetPrefixes: () => {
      this.prefixes = null;
    },
  };

  /** Fields the site added. */
  readonly fields: Fields = new Fields({
    ...this.kindHost,
    called: (type) => this.kinds.called(type),
    sensitiveIn: (type) => this.sensitiveIn(type),
    liveChanged: () => {
      this.changes++;
    },
  });

  /** Kinds of content the site made, and what it calls the others. */
  readonly kinds: Kinds = new Kinds({
    ...this.kindHost,
    fields: this.fields,
    backups: this.backups,
    erase: (run) => this.erase(run),
    livePath: (id) => this.livePath(id),
    trashed: (row, path) => this.notifyContent("content.trashed", row, path),
  });

  private readonly kindsHost = { ...this.kindHost, kinds: this.kinds, fields: this.fields };

  /** Kinds of content plugins bring. */
  readonly pluginKinds = new PluginKinds({
    ...this.kindsHost,
    checkNames: (type, def) => this.checkNames(type, def),
  });

  /** Moving what's in one kind to another. */
  readonly moving = new Moving({
    ...this.kindsHost,
    backups: this.backups,
    defaultLocale: this.defaultLocale,
    confirmBefore: (...steps) => this.confirmBefore(...steps),
    versionData: (id) => this.versionData(id),
    insertRefs: (...ref) => this.insertRefs(...ref),
  });

  /** Giving the choices of a field a kind of their own. */
  readonly linkedChoices = new LinkedChoices({
    ...this.kindsHost,
    defaultLocale: this.defaultLocale,
    confirmBefore: (...steps) => this.confirmBefore(...steps),
    choices: (p, type) => this.choices(p, type),
    createDraft: (p, type, data) => this.createDraft(p, type, data),
    publish: (p, id) => this.publish(p, id),
  });

  protected applyKinds(): void {
    this.kinds.apply();
    this.pluginKinds.set(Object.fromEntries(this.pluginDefs));
    this.fields.apply();
  }
}
