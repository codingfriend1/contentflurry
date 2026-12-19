import type { FieldDef } from "@contentflurry/schema";
import { currencyProblem } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { fieldNameProblem } from "../../access/role.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { oneLine } from "../mail.ts";
import { CustomTypes, nameFrom } from "./custom-types.ts";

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

/** Words the editor's own form uses, or that mean something else next to a field in the web API. */
const taken = ["author", "items", "publish_at", "menu_rows"];

const refuse = (reason: string): never => {
  throw new ContentFlurryError("CF-DOC014", { reason });
};

/** Fields a site adds to its content (D-163). They're fields like any other from then on. */
export abstract class CustomFields extends CustomTypes {
  protected savedFields(type?: string): CustomField[] {
    return this.db.customFields
      .oldest("position")
      .all()
      .filter((f) => !type || f.type === type)
      .map(({ position: _, ...field }) => field);
  }

  /** Give the kinds of content their added fields. Called at start, after a change and a restore. */
  protected applyFields(): void {
    const saved = this.savedFields();
    for (const [type, own] of this.comesWith) {
      const def = this.types[type];
      if (!def) continue;
      // One that comes with ContentFlurry wins, if a later version brings the same name.
      const added = saved.filter((f) => f.type === type && !Object.hasOwn(own, f.name));
      const names = Object.entries(own).map(([name, f]): [string, FieldDef] => [
        name,
        this.sayLink(f),
      ]);
      const shown = added
        .filter((f) => !f.removed)
        .map((f): [string, FieldDef] => [f.name, { ...f.field, group }]);
      // After what it comes with, and before what's under a heading, such as “Search engines”.
      const [plain, headed] = [false, true].map((has) =>
        names.filter(([, f]) => Boolean(f.group) === has),
      );
      def.fields = Object.fromEntries([...(plain ?? []), ...shown, ...(headed ?? [])]);
      this.removedFields.set(type, new Set(added.filter((f) => f.removed).map((f) => f.name)));
      this.validators.delete(type);
    }
    // One may have become sensitive since its words could be searched for, such as in the settings file.
    this.indexAll(Object.keys(this.types).filter((type) => this.sensitiveIn(type).length));
    this.liveMedia = null;
  }

  /** A field that links to something this site calls something else is called that too. */
  private sayLink(field: FieldDef): FieldDef {
    if (field.kind !== "reference" || field.label) return field;
    if (!this.db.typeCalled.find({ type: field.to }).any()) return field;
    const { one, many } = this.called(field.to);
    return { ...field, label: field.many ? many : one };
  }

  /**
   * Whether a site can add fields to this kind of content: posts, pages, categories, tags, kinds it made, and a plugin's
   * kinds that have pages. A type in the settings file gets its fields there.
   */
  takesFields(type: string): boolean {
    return this.comesWith.has(type);
  }

  /** The fields this site added, in their order, with the ones that were removed. */
  customFields(p: Principal): CustomField[] {
    this.allow(p, { can: "see", table: "settings", to: "see the fields you added" });
    return this.savedFields().filter((f) => this.comesWith.has(f.type));
  }

  protected oneField(type: string, name: string): CustomField {
    const field = this.savedFields(type).find((f) => f.name === name);
    if (!field) throw new ContentFlurryError("CF-DOC001", { what: "field", id: name });
    return field;
  }

  private allowFields(p: Principal, type: string): void {
    this.allow(p, { can: "write", table: "settings", to: "change the fields", person: true });
    if (!this.comesWith.has(type))
      throw new ContentFlurryError("CF-DOC005", {
        type,
        known: [...this.comesWith.keys()].join(", "),
      });
  }

  /** Only what someone can choose about a field, checked. */
  private cleanField(field: FieldDef): CustomField["field"] {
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
        if (this.types[field.to]?.kind !== "collection" || this.collectedTypes.has(field.to))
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

  protected changeFields(
    p: Principal,
    action: string,
    type: string,
    says: string,
    run: () => void,
  ) {
    this.change(() => {
      run();
      this.audit(p, `field.${action}`, `type:${type}`, says);
    });
    this.applyFields();
    // Any page may show it, and what's in it can be searched for.
    this.indexAll();
    this.emitTags(["*"]);
  }

  /**
   * Add a field to a kind of content, and get its name. It's made from the label unless you have one,
   * such as the name an old site used:
   *
   *     broker.addField(p, "posts", f.text({ label: "In short", multiline: true })); // "in_short"
   */
  addField(p: Principal, type: string, field: FieldDef, wanted?: string): string {
    this.allowFields(p, type);
    let name = "";
    this.changeFields(
      p,
      "add",
      type,
      `Added the field “${oneLine(field.label ?? "", 60)}” to every ${this.one(type)}`,
      () => {
        name = this.saveField(type, field, wanted);
      },
    );
    return name;
  }

  /** Put a new field with the others, and get its name. */
  protected saveField(type: string, field: FieldDef, wanted?: string): string {
    const clean = this.cleanField(field);
    const saved = this.savedFields(type);
    if (saved.filter((f) => !f.removed).length >= mostFields)
      refuse(`${mostFields} is the most for one kind of content`);
    if (
      Object.entries(this.typeDef(type).fields).some(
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
      Object.hasOwn(this.comesWith.get(type) ?? {}, name) ||
      saved.some((f) => f.name === name);
    let name = base;
    for (let n = 2; used(name); n++) name = `${base}_${n}`;
    this.db.customFields.add({
      type,
      name,
      field: clean,
      position: (this.db.customFields.newest("position").first()?.position ?? 0) + 1,
    });
    return name;
  }

  /** Change what a field is called, its hint, its choices or who it's for. What kind it is stays, since it has values. */
  changeField(
    p: Principal,
    type: string,
    name: string,
    to: { label?: string; help?: string; choices?: Record<string, string>; sensitive?: boolean },
  ): void {
    this.allowFields(p, type);
    const { field } = this.oneField(type, name);
    const clean = this.cleanField({ ...field, ...to } as FieldDef);
    if (field.kind === "choice" && clean.kind === "choice")
      for (const [id, words] of Object.entries(field.choices)) {
        const used = Object.hasOwn(clean.choices, id) ? 0 : this.usesOf(type, name, id);
        if (used)
          refuse(
            `${used} ${used === 1 ? "item has" : "items have"} “${words}” chosen. Choose something else there first, or keep it and change its name`,
          );
      }
    this.changeFields(
      p,
      "change",
      type,
      clean.sensitive === field.sensitive
        ? `Changed the field “${clean.label}” of every ${this.one(type)}`
        : `${clean.sensitive ? "Made" : "Stopped keeping"} the field “${clean.label}” of every ${this.one(type)} sensitive`,
      () => this.db.customFields.find({ type, name }).set({ field: clean }),
    );
  }

  /** How many items have this choice, live, as a draft or in the trash. */
  private usesOf(type: string, name: string, choice: string): number {
    const rows = this.db.ask<{ data: string; id: string }>(
      "SELECT d.id, v.data FROM documents d JOIN versions v ON v.id IN (d.draft_version_id, d.published_version_id) WHERE d.type = ?",
      type,
    );
    return new Set(
      rows
        .filter(({ data }) => [JSON.parse(data)[name]].flat().includes(choice))
        .map(({ id }) => id),
    ).size;
  }

  /** Take a field out of sight everywhere. What's written in it is kept, for when it's brought back. */
  removeField(p: Principal, type: string, name: string): void {
    this.allowFields(p, type);
    const { field } = this.oneField(type, name);
    this.changeFields(
      p,
      "remove",
      type,
      `Removed the field “${field.label}” from every ${this.one(type)}`,
      () => this.db.customFields.find({ type, name }).set({ removed: true }),
    );
  }

  bringBackField(p: Principal, type: string, name: string): void {
    this.allowFields(p, type);
    const { field } = this.oneField(type, name);
    this.changeFields(p, "restore", type, `Brought back the field “${field.label}”`, () =>
      this.db.customFields.find({ type, name }).set({ removed: false }),
    );
  }

  /** Move a field one place up or down in the editor. */
  moveField(p: Principal, type: string, name: string, way: "up" | "down"): void {
    this.allowFields(p, type);
    const { field } = this.oneField(type, name);
    const shown = this.db.customFields.find({ type, removed: false }).oldest("position").all();
    const at = shown.findIndex((f) => f.name === name);
    const [one, other] = [shown[at], shown[at + (way === "up" ? -1 : 1)]];
    if (!one || !other) return;
    this.changeFields(p, "move", type, `Moved the field “${field.label}” ${way}`, () => {
      this.db.customFields.find({ type, name }).set({ position: other.position });
      this.db.customFields.find({ type, name: other.name }).set({ position: one.position });
    });
  }
}
