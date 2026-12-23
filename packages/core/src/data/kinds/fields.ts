import type { FieldDef } from "@contentflurry/schema";
import { currencyProblem, isCollection } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { fieldNameProblem } from "../../access/role.ts";
import type { Called } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { Database } from "../database.ts";
import { oneLine } from "../mail.ts";
import { type KindHost, type KnownKinds, nextFieldPosition, savedFields } from "./known.ts";
import { nameFrom } from "./names.ts";

/** A field this site added to a kind of content. */
export interface CustomField {
  type: string;
  /** What a theme and the web API call it. It never changes. */
  name: string;
  field: FieldDef & { label: string };
  /** It's out of sight, and what was written in it is kept. */
  removed: boolean;
}

/** The heading they're under in the editor. */
const group = "Your fields";
const mostFields = 50;
const mostChoices = 100;

/** What a kind of content made here starts with and can do without. It always has a title, an address and a date. */
const spare: Record<string, string> = { body: "Text", excerpt: "Excerpt", cover: "Cover" };

/** Words the editor's own form uses, or that mean something else next to a field in the web API. */
const taken = ["author", "items", "publish_at", "menu_rows"];

const refuse = (reason: string): never => {
  throw new ContentFlurryError("CF-DOC014", { reason });
};

interface FieldHost extends KindHost {
  called(type: string): Called;
  sensitiveIn(type: string): readonly string[];
  /** For what's worked out from live content and kept. */
  liveChanged(): void;
}

/** Fields a site adds to its content (D-163). They're fields like any other from then on. */
export class Fields {
  private readonly host: FieldHost;

  constructor(host: FieldHost) {
    this.host = host;
  }

  /** The fields this site added, in their order, with the ones that were removed. */
  find(p: Principal): CustomField[] {
    this.host.allow(p, { can: "see", table: "settings", to: "see the fields you added" });
    return savedFields(this.host.db).filter((f) => this.host.known.own.has(f.type));
  }

  /**
   * Whether a site can add fields to this kind of content: posts, pages, categories, tags, kinds it made, and a plugin's
   * kinds that have pages. A type in the settings file gets its fields there.
   */
  takes(type: string): boolean {
    return this.host.known.own.has(type);
  }

  /** The fields a kind this site made came with and can do without: `remove` takes one, `restore` puts it back. */
  startedWith(type: string): { name: string; label: string }[] {
    if (!this.host.known.made.has(type)) return [];
    return Object.entries(spare)
      .filter(([name]) => Object.hasOwn(this.host.known.types[type]?.fields ?? {}, name))
      .map(([name, label]) => ({ name, label }));
  }

  /**
   * Add a field to a kind of content, and get its name. It's made from the label unless you have one,
   * such as the name an old site used:
   *
   *     broker.fields.create(p, "posts", f.text({ label: "In short", multiline: true })); // "in_short"
   */
  create(p: Principal, type: string, field: FieldDef, wanted?: string): string {
    this.checkMayChange(p, type);
    // One it came with, such as an import asks for, is the same field again.
    if (wanted && this.hidden(type).includes(wanted)) {
      this.restore(p, type, wanted);
      return wanted;
    }
    let name = "";
    this.save(
      p,
      "add",
      type,
      `Added the field “${oneLine(field.label ?? "", 60)}” to every ${this.host.one(type)}`,
      () => {
        name = addField(this.host, type, field, wanted);
      },
    );
    return name;
  }

  /** Change what a field is called, its hint, its choices or who it's for. What kind it is stays, since it has values. */
  update(
    p: Principal,
    type: string,
    name: string,
    to: { label?: string; help?: string; choices?: Record<string, string>; sensitive?: boolean },
  ): FieldDef {
    this.checkMayChange(p, type);
    const { field } = oneField(this.host.db, type, name);
    const clean = cleanField(this.host.known, { ...field, ...to } as FieldDef);
    if (field.kind === "choice" && clean.kind === "choice")
      for (const [id, words] of Object.entries(field.choices)) {
        const used = Object.hasOwn(clean.choices, id) ? 0 : this.usesOf(type, name, id);
        if (used)
          refuse(
            `${used} ${used === 1 ? "item has" : "items have"} “${words}” chosen. Choose something else there first, or keep it and change its name`,
          );
      }
    this.save(
      p,
      "change",
      type,
      clean.sensitive === field.sensitive
        ? `Changed the field “${clean.label}” of every ${this.host.one(type)}`
        : `${clean.sensitive ? "Made" : "Stopped keeping"} the field “${clean.label}” of every ${this.host.one(type)} sensitive`,
      () => this.host.db.customFields.find({ type, name }).set({ field: clean }),
    );
    return clean;
  }

  /** Take a field out of sight everywhere. What's written in it is kept, for when it's brought back. */
  remove(p: Principal, type: string, name: string): void {
    this.checkMayChange(p, type);
    const first = this.startedWith(type).find((f) => f.name === name);
    const own = this.host.known.own.get(type)?.[name];
    const field = first && own ? { ...own, label: first.label } : null;
    const { label } = field ?? oneField(this.host.db, type, name).field;
    this.save(
      p,
      "remove",
      type,
      `Removed the field “${label}” from every ${this.host.one(type)}`,
      () => {
        // `put`, since one is there already after a plugin that described this kind is gone.
        if (field)
          this.host.db.customFields.put({
            type,
            name,
            field,
            position: nextFieldPosition(this.host.db),
            removed: true,
          });
        else this.host.db.customFields.find({ type, name }).set({ removed: true });
      },
    );
  }

  restore(p: Principal, type: string, name: string): void {
    this.checkMayChange(p, type);
    const { field } = oneField(this.host.db, type, name);
    this.save(p, "restore", type, `Brought back the field “${field.label}”`, () => {
      const saved = this.host.db.customFields.find({ type, name });
      if (this.hidden(type).includes(name)) saved.remove();
      else saved.set({ removed: false });
    });
  }

  /** The fields a kind this site made came with, and that were removed. */
  private hidden(type: string): string[] {
    const own = this.host.known.own.get(type) ?? {};
    if (!this.host.known.made.has(type)) return [];
    return savedFields(this.host.db, type)
      .filter((f) => f.removed && Object.hasOwn(own, f.name))
      .map((f) => f.name);
  }

  /** Move a field one place up or down in the editor. */
  move(p: Principal, type: string, name: string, way: "up" | "down"): void {
    this.checkMayChange(p, type);
    const { field } = oneField(this.host.db, type, name);
    const shown = this.host.db.customFields.find({ type, removed: false }).oldest("position").all();
    const at = shown.findIndex((f) => f.name === name);
    const [one, other] = [shown[at], shown[at + (way === "up" ? -1 : 1)]];
    if (!one || !other) return;
    this.save(p, "move", type, `Moved the field “${field.label}” ${way}`, () => {
      this.host.db.customFields.find({ type, name }).set({ position: other.position });
      this.host.db.customFields.find({ type, name: other.name }).set({ position: one.position });
    });
  }

  private save(p: Principal, action: string, type: string, says: string, run: () => void) {
    this.host.change(() => {
      run();
      this.host.audit(p, `field.${action}`, `type:${type}`, says);
    });
    this.apply();
    // Any page may show it, and what's in it can be searched for.
    this.host.indexAll();
    this.host.changed(["*"]);
  }

  private checkMayChange(p: Principal, type: string): void {
    this.host.allow(p, { can: "write", table: "settings", to: "change the fields", person: true });
    if (!this.host.known.own.has(type))
      throw new ContentFlurryError("CF-DOC005", {
        type,
        known: [...this.host.known.own.keys()].join(", "),
      });
  }

  /** How many items have this choice, live, as a draft or in the trash. */
  private usesOf(type: string, name: string, choice: string): number {
    const rows = this.host.db.ask<{ data: string; id: string }>(
      "SELECT d.id, v.data FROM documents d JOIN versions v ON v.id IN (d.draft_version_id, d.published_version_id) WHERE d.type = ?",
      type,
    );
    return new Set(
      rows
        .filter(({ data }) => [JSON.parse(data)[name]].flat().includes(choice))
        .map(({ id }) => id),
    ).size;
  }

  /** Give the kinds of content their added fields. Called at start, after a change and a restore. */
  apply(): void {
    const saved = savedFields(this.host.db);
    for (const [type, own] of this.host.known.own) {
      const def = this.host.known.types[type];
      if (!def) continue;
      // One that comes with ContentFlurry wins, if a later version brings the same name.
      const added = saved.filter((f) => f.type === type && !Object.hasOwn(own, f.name));
      const hidden = this.hidden(type);
      const names = Object.entries(own)
        .filter(([name]) => !hidden.includes(name))
        .map(([name, f]): [string, FieldDef] => [name, this.sayLink(f)]);
      const shown = added
        .filter((f) => !f.removed)
        .map((f): [string, FieldDef] => [f.name, { ...f.field, group }]);
      // After what it comes with, and before what's under a heading, such as “Search engines”.
      const [plain, headed] = [false, true].map((has) =>
        names.filter(([, f]) => Boolean(f.group) === has),
      );
      def.fields = Object.fromEntries([...(plain ?? []), ...shown, ...(headed ?? [])]);
      const gone = added.filter((f) => f.removed).map((f) => f.name);
      this.host.known.removed.set(type, new Set([...hidden, ...gone]));
      this.host.known.validators.delete(type);
    }
    // One may have become sensitive since its words could be searched for, such as in the settings file.
    this.host.indexAll(
      Object.keys(this.host.known.types).filter((type) => this.host.sensitiveIn(type).length),
    );
    this.host.liveChanged();
  }

  /** A field that links to something this site calls something else is called that too. */
  private sayLink(field: FieldDef): FieldDef {
    if (field.kind !== "reference" || field.label || typeof field.to !== "string") return field;
    if (!this.host.db.typeCalled.find({ type: field.to }).any()) return field;
    const { one, many } = this.host.called(field.to);
    return { ...field, label: field.many ? many : one };
  }
}

/** The field with this name, also when it was removed. */
export function oneField(db: Database, type: string, name: string): CustomField {
  const field = savedFields(db, type).find((f) => f.name === name);
  if (!field) throw new ContentFlurryError("CF-DOC001", { what: "field", id: name });
  return field;
}

/** Put a new field with the others, and get its name. Doesn't check who asks. */
export function addField(host: KindHost, type: string, field: FieldDef, wanted?: string): string {
  const clean = cleanField(host.known, field);
  const saved = savedFields(host.db, type);
  if (saved.filter((f) => !f.removed).length >= mostFields)
    refuse(`${mostFields} is the most for one kind of content`);
  if (
    Object.entries(host.typeDef(type).fields).some(
      ([name, f]) =>
        (f.label ?? name.replace(/_/g, " ")).toLowerCase() === clean.label.toLowerCase(),
    )
  )
    refuse(`there is already a field called “${clean.label}”`);
  const base = nameFrom(wanted ?? clean.label);
  const used = (name: string) =>
    name in {} ||
    taken.includes(name) ||
    fieldNameProblem(name) !== null ||
    Object.hasOwn(host.known.own.get(type) ?? {}, name) ||
    saved.some((f) => f.name === name);
  let name = base;
  for (let n = 2; used(name); n++) name = `${base}_${n}`;
  host.db.customFields.add({
    type,
    name,
    field: clean,
    position: nextFieldPosition(host.db),
  });
  return name;
}

/** Only what someone can choose about a field, checked. */
function cleanField(known: KnownKinds, field: FieldDef): CustomField["field"] {
  const label = oneLine(field.label ?? "", 60) || refuse("it needs a name");
  const help = oneLine(field.help ?? "", 200);
  const about = {
    label,
    ...(help ? { help } : {}),
    ...(field.sensitive ? { sensitive: true } : {}),
  };
  switch (field.kind) {
    case "text":
      return field.multiline
        ? { kind: "text", multiline: true, ...about }
        : { kind: "text", indexed: true, ...about };
    case "richText":
    case "url":
      return { kind: field.kind, ...about };
    case "number":
      if (field.currency !== undefined) {
        const problem = currencyProblem(field.currency);
        if (problem) refuse(problem);
        return { kind: "number", int: true, currency: field.currency, indexed: true, ...about };
      }
      return { kind: "number", indexed: true, ...about };
    case "boolean":
    case "datetime":
      return { kind: field.kind, indexed: true, ...about };
    case "media":
      return { kind: "media", accept: ["image/*"], ...about };
    case "choice": {
      const choices = Object.entries(field.choices).map(
        ([id, words]) => [id, oneLine(words, 80)] as const,
      );
      if (!choices.length) refuse("give at least one thing to choose from");
      if (choices.length > mostChoices) refuse(`${mostChoices} choices is the most`);
      if (choices.some(([id, words]) => !id || !words)) refuse("every choice needs a name");
      if (new Set(choices.map(([, words]) => words.toLowerCase())).size < choices.length)
        refuse("two choices have the same name");
      return {
        kind: "choice",
        choices: Object.fromEntries(choices),
        ...(field.many ? { many: true } : {}),
        indexed: true,
        ...about,
      };
    }
    case "reference":
      // One made in the admin links to one type.
      if (
        typeof field.to !== "string" ||
        !isCollection(known.types[field.to]) ||
        known.collected.has(field.to)
      )
        refuse("choose what it links to");
      return {
        kind: "reference",
        to: field.to,
        ...(field.many ? { many: true } : {}),
        ...about,
      };
    default:
      return refuse(`a field can't be of the kind “${field.kind}”`);
  }
}
