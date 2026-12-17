import { pageType, type TypeDef } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { kindNameProblem } from "../../access/role.ts";
import { typeName, typeNames } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { prefixProblem } from "../prefix.ts";
import { Rules } from "./rules.ts";

const mostTypes = 30;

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
    ["post", "page"].map((type) => [type, this.types[type]?.fields ?? {}]),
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
    if (type in this.types) return `there is already one called “${words}”`;
    const problem = kindNameProblem(type) ?? prefixProblem(prefixFor(type));
    if (problem) return `it can't be called “${words}”, because ${problem}`;
    if (this.db.documents.find({ type }).any())
      return `something a plugin kept is already called “${words}”`;
    return this.made.size < mostTypes ? null : `${mostTypes} is the most a site can make`;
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

  /** Remove a kind this site made. Only once nothing is left of it, also in the trash. */
  removeType(p: Principal, type: string): void {
    this.allow(p, {
      can: "write",
      table: "settings",
      to: "remove a content type",
      person: true,
    });
    if (!this.made.has(type))
      throw new ContentFlurryError("CF-DOC005", { type, known: [...this.made].join(", ") });
    const left = this.db.documents.find({ type }).count();
    if (left)
      refuse(
        `${left} ${left === 1 ? `${typeName(type).toLowerCase()} is` : `${typeNames(type).toLowerCase()} are`} still here or in the trash. Delete ${left === 1 ? "it" : "them"} for good first`,
      );
    this.change(() => {
      this.db.customTypes.find({ type }).remove();
      this.db.customFields.find({ type }).remove();
      this.db.addresses.find({ type }).remove();
      this.audit(p, "type.remove", `type:${type}`, `Removed the content type “${typeName(type)}”`);
    });
    this.prefixes = null;
    this.applyTypes();
    this.emitTags(["*"]);
  }
}

/** `case_study` lives under `case-studies`. */
const prefixFor = (type: string) => typeNames(type).toLowerCase().replace(/\s+/g, "-");
