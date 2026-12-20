import { pageType } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { kindNameProblem } from "../../access/role.ts";
import { type Called, wordsFor } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { Backups } from "../backups/backups.ts";
import type { DocRow } from "../broker/types.ts";
import { purgeDocuments } from "../erase.ts";
import { renameType } from "../fit-content.ts";
import { oneLine } from "../mail.ts";
import { prefixProblem } from "../prefix.ts";
import type { Fields } from "./fields.ts";
import {
  checkMade,
  forgetKind,
  itemsOf,
  type KindHost,
  linkedInCode,
  relink,
  savedFields,
} from "./known.ts";
import { named, nameFrom, prefixFor } from "./names.ts";

const mostTypes = 30;

/** The kinds every site has that it can add fields to, and call something else. */
export const usual = ["posts", "pages", "categories", "tags"];

const refuse = (reason: string): never => {
  throw new ContentFlurryError("CF-DOC015", { reason });
};

/** What goes when a type is removed with everything in it. */
export interface TypeContents {
  items: number;
  live: number;
  trashed: number;
  /** Fields of other content that link to it. */
  linkedFrom: { type: string; label: string }[];
}

interface MadeHost extends KindHost {
  fields: Fields;
  backups: Backups;
  erase(run: () => void): void;
  livePath(id: string): string | null;
  trashed(row: DocRow, path: string): void;
}

/** Kinds of content a site makes for itself, such as books (D-165), and what it calls the others. */
export class Kinds {
  private readonly host: MadeHost;

  constructor(host: MadeHost) {
    this.host = host;
  }

  /** The kinds of content this site made, without the ones a plugin describes now. */
  find(p: Principal): string[] {
    this.host.allow(p, { can: "see", table: "settings", to: "see the content types you made" });
    return [...this.host.known.made];
  }

  /** Whether this type was made in the admin, also when a plugin describes it now. */
  isMade(type: string): boolean {
    return this.host.known.made.has(type) || this.host.known.adopted.has(type);
  }

  /** What people here call a kind of content, such as “Books” where categories are books. */
  called(type: string): Called {
    const row = this.host.db.typeCalled.find({ type }).first();
    if (row) return { one: row.one, many: row.many };
    return wordsFor(type, this.host.known.types[type]);
  }

  /** Whether it can be called something else here. One that was made here has a name of its own, to change. */
  canCall(type: string): boolean {
    return usual.includes(type) && type in this.host.known.types;
  }

  /** Whether another kind of content goes by this name already. */
  private callsAnother(type: string, words: string): boolean {
    const said = words.toLowerCase();
    return Object.keys(this.host.known.types).some((other) => {
      const { one, many } = this.called(other);
      return other !== type && [one, many].some((name) => name.toLowerCase() === said);
    });
  }

  /**
   * Call posts, pages, categories or tags something else in the admin, or what they were called first:
   *
   *     broker.kinds.call(p, "categories", { one: "Book", many: "Books" });
   *     broker.kinds.call(p, "categories", null);
   *
   * Only the words change. Code, addresses and the web API still say `categories`.
   */
  call(p: Principal, type: string, to: Called | null): void {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "rename a content type",
      person: true,
    });
    if (!this.canCall(type)) throw new ContentFlurryError("CF-DOC001", { what: "type", id: type });
    const one = oneLine(to?.one ?? "", 40);
    const many = oneLine(to?.many ?? "", 40);
    if (to)
      for (const words of [one, many]) {
        if (!/\p{L}/u.test(words)) refuse("it needs a name for one and a name for several");
        if (this.callsAnother(type, words)) refuse(`there is already one called “${words}”`);
      }
    const before = this.called(type);
    this.host.change(() => {
      if (to) this.host.db.typeCalled.put({ type, one, many });
      else this.host.db.typeCalled.find({ type }).remove();
      this.host.audit(
        p,
        "type.call",
        `type:${type}`,
        `“${before.many}” are called “${this.called(type).many}” now`,
      );
    });
    this.host.fields.apply();
  }

  /**
   * Why a kind can't be called this, or null. `many` is only needed where English has a word of its own,
   * such as “Children”. `now` is the kind that gets the name, when it's one that's already here.
   */
  nameProblem(called: string, many = "", now = ""): string | null {
    const { type, words } = named(called, many);
    for (const said of [words.one, words.many]) {
      if (!/[a-z]/i.test(said.normalize("NFKD"))) return "it needs a name with letters in it";
      if (this.callsAnother(now, said)) return `there is already one called “${said}”`;
      const problem = kindNameProblem(nameFrom(said));
      if (problem) return `it can't be called “${said}”, because ${problem}`;
    }
    if (type === now) return null;
    if (type in this.host.known.types) return `there is already one called “${words.many}”`;
    const problem = prefixProblem(prefixFor(type));
    if (problem) return `it can't be called “${words.many}”, because ${problem}`;
    return this.host.db.documents.find({ type }).any()
      ? `something a plugin kept is already called “${words.many}”`
      : null;
  }

  /**
   * Make a kind of content from what one of them is called, and get its name:
   *
   *     broker.kinds.create(p, "Case study"); // "case_studies", at /case-studies/…
   *     broker.kinds.create(p, "Child", "Children"); // "children"
   *
   * It starts with a title, a text, an excerpt, a cover and a date, and `fields.remove` takes the ones
   * it can do without. Only the owner and managers can
   * work with it until a role opens it.
   */
  create(p: Principal, called: string, many = ""): string {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "make a content type",
      person: true,
    });
    const problem = this.nameProblem(called, many);
    if (problem) refuse(problem);
    if (this.host.known.made.size >= mostTypes) refuse(`${mostTypes} is the most a site can make`);
    const { type, words } = named(called, many);
    this.host.change(() => {
      this.host.db.customTypes.add({
        type,
        ...words,
        position: (this.host.db.customTypes.newest("position").first()?.position ?? 0) + 1,
      });
      this.host.audit(p, "type.add", `type:${type}`, `Made the content type “${words.one}”`);
    });
    this.apply();
    this.host.changed(["*"]);
    return type;
  }

  /**
   * Call a kind this site made something else, and get its new name. Its pages stay where they are, and
   * whoever works with it still does:
   *
   *     broker.kinds.rename(p, "books", "Publication"); // "publications", still at /books/…
   *     broker.kinds.rename(p, "childs", "Child", "Children"); // "children"
   */
  rename(p: Principal, type: string, called: string, many = ""): string {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "rename a content type",
      person: true,
    });
    checkMade(this.host.known, type);
    const { type: name, words } = named(called, many);
    const was = this.called(type);
    if (words.one === was.one && words.many === was.many) return type;
    if (name !== type) this.checkFree(type);
    const problem = this.nameProblem(called, many, type);
    if (problem) refuse(problem);
    const at = this.host.chosenPrefixes().get(type) ?? prefixFor(type);
    this.host.change(() => {
      this.host.db.customTypes.find({ type }).set({ type: name, ...words });
      if (name !== type) {
        this.host.db.customFields.find({ type }).set({ type: name });
        relink(this.host.db, type, name);
        this.host.db.documents.find({ type }).set({ type: name });
        this.host.db.addresses.find({ type }).remove();
        if (at !== prefixFor(name)) this.host.db.addresses.put({ type: name, prefix: at });
        renameType(this.host.db, type, name);
      }
      this.host.audit(
        p,
        "type.rename",
        `type:${name}`,
        `Renamed the content type “${was.one}” to “${words.one}”`,
      );
    });
    this.applyAll();
    return name;
  }

  /** What removing a kind this site made would take with it. */
  contents(p: Principal, type: string): TypeContents {
    this.host.allow(p, { can: "see", table: "settings", to: "see the content types you made" });
    checkMade(this.host.known, type);
    const items = this.host.db.documents.find({ type }).all();
    return {
      items: items.length,
      live: items.filter((d) => !d.deletedAt && d.publishedVersionId).length,
      trashed: items.filter((d) => d.deletedAt).length,
      linkedFrom: this.linksTo(type)
        .filter((f) => !f.removed)
        .map(({ type, field }) => ({ type, label: field.label })),
    };
  }

  /**
   * Remove a kind this site made, and the fields that link to it. With something left in it, also in the
   * trash, it only goes with `everything`: that deletes it all for good, after backing up the site.
   */
  remove(p: Principal, type: string, options: { everything?: boolean } = {}): void {
    const to = "remove a content type";
    this.host.allow(p, { can: "write", table: "settings", to, person: true });
    checkMade(this.host.known, type);
    this.checkFree(type);
    const rows = this.host.db.documents.find({ type }).all();
    const ids = rows.map((d) => d.id);
    const live = rows.flatMap((row) => {
      const path = this.host.livePath(row.id);
      return path ? [{ row, path }] : [];
    });
    if (ids.length) {
      if (!options.everything)
        refuse(
          `${ids.length} ${ids.length === 1 ? `${this.called(type).one.toLowerCase()} is` : `${this.called(type).many.toLowerCase()} are`} still here or in the trash`,
        );
      this.host.allow(p, {
        can: "anyone",
        to: "delete these forever",
        person: true,
        confirm: true,
      });
      if (this.host.backups.on) this.host.backups.create(p, "before-change");
    }
    this.host.erase(() => {
      for (const field of this.linksTo(type)) {
        this.host.db.customFields.find({ type: field.type, name: field.name }).remove();
        for (const { versions } of itemsOf(this.host.db, field.type))
          for (const { id, data } of versions) {
            if (!Object.hasOwn(data, field.name)) continue;
            const { [field.name]: _, ...rest } = data;
            this.host.db.versions.find({ id }).set({ data: rest });
          }
      }
      purgeDocuments(this.host.db, ids);
      for (const { row, path } of live) this.host.trashed(row, path);
      forgetKind(this.host.db, type);
      this.host.audit(
        p,
        "type.remove",
        `type:${type}`,
        `Removed the content type “${this.called(type).one}”${ids.length ? ` and the ${ids.length} ${ids.length === 1 ? "item" : "items"} in it, forever` : ""}`,
      );
    });
    this.applyAll();
  }

  /** A link in code can't follow. */
  private checkFree(type: string): void {
    if (linkedInCode(this.host, type))
      refuse(`a plugin or your settings file links to ${this.called(type).many.toLowerCase()}`);
  }

  /** The fields of other content that link to this kind. */
  private linksTo(type: string) {
    return savedFields(this.host.db).filter(
      ({ type: from, field }) => from !== type && field.kind === "reference" && field.to === type,
    );
  }

  /** Have the kinds that were made, and no others. Called at start, after a change and a restore. */
  apply(): void {
    const saved = this.host.db.customTypes.oldest("position").all();
    for (const type of this.host.known.made) {
      if (saved.some((s) => s.type === type)) continue;
      delete this.host.known.types[type];
      this.host.known.made.delete(type);
      this.host.known.own.delete(type);
      this.host.known.usualPrefixes.delete(type);
      this.host.known.validators.delete(type);
    }
    for (const { type, one, many } of saved) {
      const there = this.host.known.types[type];
      if (there && this.host.known.made.has(type))
        this.host.known.types[type] = { ...there, one, label: many };
      // One in the settings file wins, if its owner adds the same name there.
      if (there) continue;
      const def = { ...pageType(prefixFor(type)), one, label: many };
      this.host.known.types[type] = this.host.addressed(type, def);
      this.host.known.made.add(type);
      this.host.known.own.set(type, def.fields);
    }
  }

  /** Have the kinds of content, and everything that's kept about them, as they're saved now. */
  applyAll(): void {
    this.host.forgetPrefixes();
    this.apply();
    this.host.fields.apply();
    this.host.indexAll();
    this.host.changed(["*"]);
  }
}
