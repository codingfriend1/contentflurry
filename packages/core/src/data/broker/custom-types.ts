import { pageType, type TypeDef } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { kindNameProblem } from "../../access/role.ts";
import { type Called, severalOf, wordsFor } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { oneLine } from "../mail.ts";
import { prefixProblem } from "../prefix.ts";
import { RuleLayer } from "./rules.ts";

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
export abstract class CustomTypes extends RuleLayer {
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
    for (const { type, one, many } of saved) {
      const there = this.types[type];
      if (there && this.made.has(type)) this.types[type] = { ...there, one, label: many };
      // One in the settings file wins, if its owner adds the same name there.
      if (there) continue;
      const def = { ...pageType(prefixFor(type)), one, label: many };
      this.types[type] = this.addressed(type, def);
      this.made.add(type);
      this.comesWith.set(type, def.fields);
    }
  }

  /** What people here call a kind of content, such as “Books” where categories are books. */
  called(type: string): Called {
    const row = this.db.typeCalled.find({ type }).first();
    if (row) return { one: row.one, many: row.many };
    return wordsFor(type, this.types[type]);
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

  /**
   * Why a kind can't be called this, or null. `many` is only needed where English has a word of its own,
   * such as “Children”. `now` is the kind that gets the name, when it's one that's already here.
   */
  typeProblem(called: string, many = "", now = ""): string | null {
    const { type, words } = named(called, many);
    for (const said of [words.one, words.many]) {
      if (!/[a-z]/i.test(said.normalize("NFKD"))) return "it needs a name with letters in it";
      if (this.callsAnother(now, said)) return `there is already one called “${said}”`;
      const problem = kindNameProblem(nameFrom(said));
      if (problem) return `it can't be called “${said}”, because ${problem}`;
    }
    if (type === now) return null;
    if (type in this.types) return `there is already one called “${words.many}”`;
    const problem = prefixProblem(prefixFor(type));
    if (problem) return `it can't be called “${words.many}”, because ${problem}`;
    return this.db.documents.find({ type }).any()
      ? `something a plugin kept is already called “${words.many}”`
      : null;
  }

  /**
   * Make a kind of content from what one of them is called, and get its name:
   *
   *     broker.addType(p, "Case study"); // "case_studies", at /case-studies/…
   *     broker.addType(p, "Child", "Children"); // "children"
   *
   * It starts with a title, a text, an excerpt, a cover and a date. Only the owner and managers can
   * work with it until a role opens it.
   */
  addType(p: Principal, called: string, many = ""): string {
    this.allow(p, {
      can: "write",
      table: "settings",
      to: "make a content type",
      person: true,
    });
    const problem = this.typeProblem(called, many);
    if (problem) refuse(problem);
    if (this.made.size >= mostTypes) refuse(`${mostTypes} is the most a site can make`);
    const { type, words } = named(called, many);
    this.change(() => {
      this.db.customTypes.add({
        type,
        ...words,
        position: (this.db.customTypes.newest("position").first()?.position ?? 0) + 1,
      });
      this.audit(p, "type.add", `type:${type}`, `Made the content type “${words.one}”`);
    });
    this.applyTypes();
    this.emitTags(["*"]);
    return type;
  }
}

/** What code and people call a new kind, from what one of them is called: “Case study” is `case_studies`. */
export function named(called: string, several = ""): { type: string; words: Called } {
  const said = (words: string) => oneLine(words, 40).replace(/^./u, (first) => first.toUpperCase());
  const one = said(called);
  const many = said(several) || severalOf(one);
  return { type: nameFrom(many), words: { one, many } };
}

/** `case_studies` live under `case-studies`. */
export const prefixFor = (type: string) => type.replaceAll("_", "-");
