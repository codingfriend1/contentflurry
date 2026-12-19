import { pageType, type TypeDef } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { kindNameProblem } from "../../access/role.ts";
import { type Called, typeName, typeNames } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { oneLine } from "../mail.ts";
import { prefixProblem } from "../prefix.ts";
import { Rules } from "./rules.ts";

const mostTypes = 30;

/** The kinds every site has that it can add fields to, and call something else. */
const usual = ["posts", "pages", "categories", "tags"];

/** “In short” becomes `in_short`. */
export const nameFrom = (label: string) =>
  label
    .normalize("NFKD")
    .replace(/[̀-ͯ'’]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 40)
    .replace(/_+$/, "") || "field";

const refuse = (reason: string): never => {
  throw new ContentFlurryError("CF-DOC015", { reason });
};

/** Kinds of content a site makes for itself, such as books (D-165). Each is a type like any other. */
export abstract class CustomTypes extends Rules {
  /** What each kind a site can add fields to comes with. */
  protected readonly comesWith = new Map<string, TypeDef["fields"]>(
    usual.map((type) => [type, this.types[type]?.fields ?? {}]),
  );
  protected readonly made = new Set<string>();
  /** Kinds this site made that a plugin describes now (D-188). */
  protected readonly adopted = new Set<string>();

  /** Have the kinds that were made, and no others. Called at start, after a change and a restore. */
  protected applyTypes(): void {
    const saved = this.db.customTypes.oldest("position").all();
    for (const type of this.made) {
      if (saved.some((s) => s.type === type)) continue;
      delete this.types[type];
      this.made.delete(type);
      this.comesWith.delete(type);
      this.usualPrefixes.delete(type);
      this.validators.delete(type);
    }
    for (const { type } of saved) {
      // One in the settings file wins, if its owner adds the same name there.
      if (type in this.types) continue;
      const def = pageType(prefixFor(type));
      this.types[type] = this.addressed(type, def);
      this.made.add(type);
      this.comesWith.set(type, def.fields);
    }
  }

  /** What people here call a kind of content, such as “Books” where categories are books. */
  called(type: string): Called {
    const row = this.db.typeCalled.find({ type }).first();
    if (row) return { one: row.one, many: row.many };
    const def = this.types[type];
    return { one: def?.one ?? typeName(type), many: def?.label ?? typeNames(type) };
  }

  /** Whether it can be called something else here. One that was made here has a name of its own, to change. */
  canCall(type: string): boolean {
    return usual.includes(type) && type in this.types;
  }

  /** Whether another kind of content goes by this name already. */
  private callsAnother(type: string, words: string): boolean {
    const said = words.toLowerCase();
    return Object.keys(this.types).some((other) => {
      const { one, many } = this.called(other);
      return other !== type && [one, many].some((name) => name.toLowerCase() === said);
    });
  }

  /**
   * Call posts, pages, categories or tags something else in the admin, or what they were called first:
   *
   *     broker.callType(p, "categories", { one: "Book", many: "Books" });
   *     broker.callType(p, "categories", null);
   *
   * Only the words change. Code, addresses and the web API still say `categories`.
   */
  callType(p: Principal, type: string, to: Called | null): void {
    this.allow(p, { can: "write", table: "settings", to: "rename a content type", person: true });
    if (!this.canCall(type)) throw new ContentFlurryError("CF-DOC001", { what: "type", id: type });
    const one = oneLine(to?.one ?? "", 40);
    const many = oneLine(to?.many ?? "", 40);
    if (to)
      for (const words of [one, many]) {
        if (!/\p{L}/u.test(words)) refuse("it needs a name for one and a name for several");
        if (this.callsAnother(type, words)) refuse(`there is already one called “${words}”`);
      }
    const before = this.called(type);
    this.change(() => {
      if (to) this.db.typeCalled.put({ type, one, many });
      else this.db.typeCalled.find({ type }).remove();
      this.audit(
        p,
        "type.call",
        `type:${type}`,
        `“${before.many}” are called “${this.called(type).many}” now`,
      );
    });
    this.applyFields();
  }

  /** Give the kinds of content their fields. */
  protected abstract applyFields(): void;

  /** Whether this type was made in the admin, also when a plugin describes it now. */
  isMade(type: string): boolean {
    return this.made.has(type) || this.adopted.has(type);
  }

  /** The kinds of content this site made, without the ones a plugin describes now. */
  customTypes(p: Principal): string[] {
    this.allow(p, { can: "see", table: "settings", to: "see the content types you made" });
    return [...this.made];
  }

  /** Why a new one can't be called this, or null. */
  typeProblem(called: string): string | null {
    if (!/[a-z]/i.test(called.normalize("NFKD"))) return "it needs a name with letters in it";
    const type = nameFrom(called);
    const words = typeName(type);
    if (type in this.types || this.callsAnother(type, words))
      return `there is already one called “${words}”`;
    const problem = kindNameProblem(type) ?? prefixProblem(prefixFor(type));
    if (problem) return `it can't be called “${words}”, because ${problem}`;
    return this.db.documents.find({ type }).any()
      ? `something a plugin kept is already called “${words}”`
      : null;
  }

  /**
   * Make a kind of content from what one of them is called, and get its name:
   *
   *     broker.addType(p, "Case study"); // "case_study", at /case-studies/…
   *
   * It starts with a title, a text, an excerpt, a cover and a date. Only the owner and managers can
   * work with it until a role opens it.
   */
  addType(p: Principal, called: string): string {
    this.allow(p, {
      can: "write",
      table: "settings",
      to: "make a content type",
      person: true,
    });
    const problem = this.typeProblem(called);
    if (problem) refuse(problem);
    if (this.made.size >= mostTypes) refuse(`${mostTypes} is the most a site can make`);
    const type = nameFrom(called);
    this.change(() => {
      this.db.customTypes.add({
        type,
        position: (this.db.customTypes.newest("position").first()?.position ?? 0) + 1,
      });
      this.audit(p, "type.add", `type:${type}`, `Made the content type “${typeName(type)}”`);
    });
    this.applyTypes();
    this.emitTags(["*"]);
    return type;
  }
}

/** `case_study` lives under `case-studies`. */
export const prefixFor = (type: string) => typeNames(type).toLowerCase().replace(/\s+/g, "-");
