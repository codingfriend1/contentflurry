import { type FieldDef, fieldToZod, routeParams, startingData } from "@contentflurry/schema";
import type { z } from "zod";
import type { Principal } from "../../access/principal.ts";
import { slugify } from "../../content/slugify.ts";
import { typeName } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { purgeDocuments } from "../erase.ts";
import { converted, followType, renameType } from "../fit-content.ts";
import { BackupLayer } from "./backups.ts";
import { named, prefixFor } from "./custom-types.ts";
import { buildPath } from "./documents.ts";
import type { Data, DocRow } from "./types.ts";

/** Where a field's content goes: a field there, a new one like it, or nowhere. */
export type Place = string | { add: true } | null;

/** A field with something in it, and where that could go. */
export interface FieldToPlace {
  name: string;
  label: string;
  /** How many items have something in it. */
  items: number;
  fits: { name: string; label: string }[];
  canAdd: boolean;
  /** None when nothing there is like it, so someone has to choose. */
  suggested: string | { add: true } | undefined;
}

/** What goes when a type is removed with everything in it. */
export interface TypeContents {
  items: number;
  live: number;
  trashed: number;
  /** Fields of other content that link to it. */
  linkedFrom: { type: string; label: string }[];
}

/** An item, with all its versions. */
interface Item {
  row: DocRow;
  versions: { id: string; data: Data }[];
}

/** A field, and the one its content goes to. */
interface Move {
  name: string;
  place: string;
  field: FieldDef;
  there: FieldDef;
  fits: z.ZodType;
}

const refuse = (reason: string): never => {
  throw new ContentFlurryError("CF-DOC015", { reason });
};
const empty = (v: unknown) =>
  v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && !v.length);
/** `publishedAt` is “Published at”. */
const labelOf = (name: string, field: FieldDef) =>
  field.label ?? typeName(name.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`));

/** Giving a kind of content another name, moving what's in it to another one, or removing it all (D-190). */
export abstract class MovingTypes extends BackupLayer {
  /** Whether what's on the site can live in this type: many of them, at an address of their own. */
  private holdsPages(type: string): boolean {
    const def = this.types[type];
    return (
      def?.kind === "collection" &&
      !this.collectedTypes.has(type) &&
      Boolean(def.route) &&
      routeParams(def.route ?? "").join() === "slug"
    );
  }

  /** The kinds of content that everything of this one can move to. None when code links to this one. */
  movesTo(type: string): string[] {
    if (!this.holdsPages(type) || this.linkedInCode(type)) return [];
    return Object.keys(this.types).filter((to) => to !== type && this.holdsPages(to));
  }

  /** Whether a field that nobody can change in the admin links to this type, as a post does to categories. */
  private linkedInCode(type: string): boolean {
    const added = new Set(this.savedFields().map((f) => `${f.type}/${f.name}`));
    return Object.entries(this.types).some(
      ([from, def]) =>
        from !== type &&
        Object.entries(def.fields).some(
          ([name, f]) => f.kind === "reference" && f.to === type && !added.has(`${from}/${name}`),
        ),
    );
  }

  private versionsOf(type: string): Item[] {
    return this.db.documents
      .find({ type })
      .all()
      .map((row) => ({ row, versions: this.db.versions.find({ documentId: row.id }).all() }));
  }

  /** Each field of `from` that has something in it, with where in `to` that can go. */
  fieldsToPlace(p: Principal, from: string, to: string): FieldToPlace[] {
    this.allow(p, { can: "write", table: "settings", to: "move content", person: true });
    if (!this.movesTo(from).includes(to))
      refuse(`${this.called(from).many} can't move to ${this.called(to).many}`);
    const [source, target] = [this.typeDef(from), this.typeDef(to)];
    const items = this.versionsOf(from);
    return Object.entries(source.fields).flatMap(([name, field]) => {
      const filled = items.filter(({ versions }) => versions.some((v) => !empty(v.data[name])));
      if (name === "slug" || !filled.length) return [];
      const fits = Object.entries(target.fields)
        .filter(([other, f]) => other !== "slug" && this.goesIn(field, f, from, to))
        .map(([other, f]) => ({ name: other, label: labelOf(other, f) }));
      const label = labelOf(name, field);
      const canAdd = this.takesFields(to) && field.kind !== "json" && field.kind !== "slug";
      const same =
        name === this.titleOf(from)
          ? fits.find((f) => f.name === this.titleOf(to))
          : (fits.find((f) => f.name === name) ??
            fits.find((f) => f.label.toLowerCase() === label.toLowerCase()));
      return [
        {
          name,
          label,
          items: filled.length,
          fits,
          canAdd,
          suggested: same?.name ?? (canAdd ? { add: true as const } : undefined),
        },
      ];
    });
  }

  private goesIn(field: FieldDef, there: FieldDef, from: string, to: string): boolean {
    const now = (type: string) => (type === from ? to : type);
    if (field.kind === "reference")
      return there.kind === "reference" && now(field.to) === now(there.to);
    if (field.kind === there.kind) return true;
    if (there.kind === "text") return field.kind === "number" || field.kind === "url";
    return there.kind === "richText" && field.kind === "text";
  }

  /**
   * Move everything of one kind of content to another, with its history, comments, hearts and authors.
   * Live pages stay live, and their old addresses redirect:
   *
   *     broker.moveItems(p, "books", "publications", { title: "title", isbn: { add: true }, mood: null });
   *
   * A field with something in it has to be named. Whatever has nowhere to go is left out for good, and
   * the site is backed up first. With `remove`, a kind this site made goes once it's empty.
   */
  moveItems(
    p: Principal,
    from: string,
    to: string,
    places: Record<string, Place>,
    options: { remove?: boolean } = {},
  ): { moved: number } {
    const asked = this.fieldsToPlace(p, from, to);
    this.confirmBefore(p, [["publish", to]], `move ${this.called(from).many.toLowerCase()}`);
    if (options.remove) this.knowMade(from);
    this.checkPlaces(to, asked, places, this.titleOf(from));
    const source = this.typeDef(from);
    const items = this.versionsOf(from);
    const live = items.flatMap(({ row }) =>
      this.db.routes
        .find({ documentId: row.id })
        .all()
        .map((route) => ({ ...route, version: row.publishedVersionId as string })),
    );
    const list = this.listAt(from);
    if (this.backups.on) this.backups.create(p, "before-change");
    try {
      this.change(() => {
        // What links to them says the new name first, so a field that moves along does too.
        this.relink(from, to);
        const goesTo = asked.flatMap(({ name, label }): [string, string][] => {
          const place = places[name];
          if (!place) return [];
          if (typeof place === "string") return [[name, place]];
          const field = { ...(source.fields[name] as FieldDef), label };
          if (field.kind === "reference" && field.to === from) field.to = to;
          return [[name, this.saveField(to, field, name.replace(/[A-Z]/g, "_$&"))]];
        });
        this.applyFields();
        const target = this.typeDef(to);
        const moves = goesTo.map(([name, place]): Move => {
          const there = target.fields[place] as FieldDef;
          const fits = fieldToZod({ ...there, required: false });
          return { name, place, field: source.fields[name] as FieldDef, there, fits };
        });
        const wrong = items.flatMap((item) => this.moveItem(item, to, moves));
        const [first] = wrong;
        if (first) {
          const n = wrong.filter((name) => name === first).length;
          const label = asked.find((f) => f.name === first)?.label;
          refuse(
            `what ${n} ${n === 1 ? "item has" : "items have"} in “${label}” doesn't fit the field you chose for it`,
          );
        }
        this.moveRoutes(
          live.map(({ path, locale, documentId: id, version }) => {
            const now = buildPath(target.route ?? "", this.versionData(version));
            return { id, locale, from: path, to: now };
          }),
        );
        followType(this.db, from, to);
        if (options.remove) {
          this.forget(from);
          this.redirectList(list, this.listAt(to));
        }
        this.audit(
          p,
          "type.move",
          `type:${to}`,
          `Moved ${items.length} ${items.length === 1 ? "item" : "items"} from ${this.called(from).many} to ${this.called(to).many}`,
        );
      });
    } finally {
      // Also when it didn't work, since the fields were there for a moment.
      this.typesChanged();
    }
    return { moved: items.length };
  }

  /** Every field has one place, and the title has something in it. */
  private checkPlaces(
    to: string,
    asked: readonly FieldToPlace[],
    places: Record<string, Place>,
    titled: string,
  ): void {
    const used = new Set<string>();
    for (const { name, label, fits, canAdd } of asked) {
      const place = places[name];
      if (place === undefined) refuse(`choose where “${label}” goes`);
      if (typeof place !== "string") {
        if (place && !canAdd) refuse(`“${label}” can't get a new field there`);
        continue;
      }
      const there = fits.find((f) => f.name === place);
      if (!there) refuse(`“${label}” can't go there`);
      if (used.has(place)) refuse(`two fields can't both go into “${there?.label}”`);
      used.add(place);
    }
    const title = this.titleOf(to);
    const field = this.typeDef(to).fields[title];
    if (field && !used.has(title) && asked.some((f) => f.name === titled))
      refuse(`something has to go into “${labelOf(title, field)}”`);
  }

  /** Move one item, with its history. Returns the fields with something in them now that doesn't fit. */
  private moveItem({ row, versions }: Item, to: string, moves: readonly Move[]): string[] {
    const target = this.typeDef(to);
    const wrong = new Set<string>();
    const slugs = new Map<string, string>();
    this.db.documents.find({ id: row.id }).set({ type: to, slug: null });
    this.db.refs.find({ fromDocumentId: row.id }).remove();
    for (const { id, data } of versions) {
      const next: Data = startingData(target);
      for (const { name, place, field, there, fits } of moves) {
        if (empty(data[name]) && data[name] !== false) continue;
        const value = carried(field, there, data[name]);
        if (fits.safeParse(value).success) next[place] = value;
        // Something like it in an old version is left out.
        else if (id === row.draftVersionId || id === row.publishedVersionId) wrong.add(name);
      }
      const had =
        typeof data.slug === "string" && data.slug
          ? data.slug
          : slugify(String(next[this.titleOf(to)] ?? "")) || to;
      next.slug = slugs.get(had) ?? this.slugFree(to, row, had);
      slugs.set(had, String(next.slug));
      this.db.versions.find({ id }).set({ data: next });
      this.insertRefs(row.id, id, next);
      if (id === (row.draftVersionId ?? row.publishedVersionId))
        this.db.documents.find({ id: row.id }).set({ slug: String(next.slug) });
    }
    return [...wrong];
  }

  /** Send visitors of a list that's gone to the one its items are in now. */
  private redirectList(from: string | null, to: string | null): void {
    const locale = this.defaultLocale;
    if (!from || !to || from === to || this.db.routes.find({ path: from, locale }).any()) return;
    this.db.redirects.put({ fromPath: from, locale, toPath: to, status: 301 });
  }

  /** A slug nothing else there has, live or as a draft. */
  private slugFree(type: string, { id, locale }: { id: string; locale: string }, wanted: string) {
    const route = this.typeDef(type).route ?? "";
    const taken = (slug: string) =>
      this.db.documents
        .find({ type, locale, slug, deletedAt: { $exists: false }, id: { $ne: id } })
        .any() ||
      this.db.routes
        .find({ path: buildPath(route, { slug }), locale, documentId: { $ne: id } })
        .any();
    let slug = wanted;
    for (let n = 2; taken(slug); n++) slug = `${wanted}-${n}`;
    return slug;
  }

  /** The address that lists all of this kind, such as `/books`. */
  private listAt(type: string): string | null {
    return this.types[type]?.route?.replace(/\/:slug$/, "") || null;
  }

  /** Move live pages, with a redirect from each old address. */
  protected moveRoutes(
    moves: readonly { id: string; locale: string; from: string; to: string }[],
  ): void {
    // All leave before any arrives, so two kinds can swap places.
    for (const m of moves) this.db.routes.find({ documentId: m.id }).remove();
    for (const { to: path, locale, id } of moves) {
      if (this.db.routes.find({ path, locale }).any())
        throw new ContentFlurryError("CF-RED003", { path });
      this.db.routes.add({ path, locale, documentId: id });
    }
    // Redirects stay one hop long, and none leads away from a live page.
    const key = (path: string, locale: string) => `${locale} ${path}`;
    const moved = new Map(moves.map((m) => [key(m.from, m.locale), m.to]));
    for (const { fromPath, locale, toPath } of this.db.redirects.all()) {
      const to = moved.get(key(toPath, locale));
      if (to) this.db.redirects.find({ fromPath, locale }).set({ toPath: to });
    }
    for (const { from, locale, to } of moves)
      this.db.redirects.put({ fromPath: from, locale, toPath: to, status: 301 });
    this.db.exec(
      "DELETE FROM redirects WHERE EXISTS (SELECT 1 FROM routes r WHERE r.path = redirects.from_path AND r.locale = redirects.locale)",
    );
  }

  /** Have the kinds of content, and everything that's kept about them, as they're saved now. */
  private typesChanged(): void {
    this.prefixes = null;
    this.applyTypes();
    this.applyFields();
    this.indexAll();
    this.emitTags(["*"]);
  }

  /**
   * Call a kind this site made something else, and get its new name. Its pages stay where they are, and
   * whoever works with it still does:
   *
   *     broker.renameType(p, "books", "Publication"); // "publications", still at /books/…
   *     broker.renameType(p, "childs", "Child", "Children"); // "children"
   */
  renameType(p: Principal, type: string, called: string, many = ""): string {
    this.allow(p, {
      can: "write",
      table: "settings",
      to: "rename a content type",
      person: true,
    });
    this.knowMade(type);
    const { type: name, words } = named(called, many);
    const was = this.called(type);
    if (words.one === was.one && words.many === was.many) return type;
    if (name !== type) this.freeToGo(type);
    const problem = this.typeProblem(called, many, type);
    if (problem) refuse(problem);
    const at = this.chosenPrefixes().get(type) ?? prefixFor(type);
    this.change(() => {
      this.db.customTypes.find({ type }).set({ type: name, ...words });
      if (name !== type) {
        this.db.customFields.find({ type }).set({ type: name });
        this.relink(type, name);
        this.db.documents.find({ type }).set({ type: name });
        this.db.addresses.find({ type }).remove();
        if (at !== prefixFor(name)) this.db.addresses.put({ type: name, prefix: at });
        renameType(this.db, type, name);
      }
      this.audit(
        p,
        "type.rename",
        `type:${name}`,
        `Renamed the content type “${was.one}” to “${words.one}”`,
      );
    });
    this.typesChanged();
    return name;
  }

  /** Have the fields that link to one kind of content link to another. */
  private relink(from: string, to: string): void {
    for (const { type, name, field } of this.savedFields())
      if (field.kind === "reference" && field.to === from)
        this.db.customFields.find({ type, name }).set({ field: { ...field, to } });
  }

  private knowMade(type: string): void {
    if (!this.made.has(type))
      throw new ContentFlurryError("CF-DOC005", { type, known: [...this.made].join(", ") });
  }

  /** A link in code can't follow. */
  private freeToGo(type: string): void {
    if (this.linkedInCode(type))
      refuse(`a plugin or your settings file links to ${this.called(type).many.toLowerCase()}`);
  }

  /** What removing a kind this site made would take with it. */
  typeContents(p: Principal, type: string): TypeContents {
    this.allow(p, { can: "see", table: "settings", to: "see the content types you made" });
    this.knowMade(type);
    const items = this.db.documents.find({ type }).all();
    return {
      items: items.length,
      live: items.filter((d) => !d.deletedAt && d.publishedVersionId).length,
      trashed: items.filter((d) => d.deletedAt).length,
      linkedFrom: this.linksTo(type)
        .filter((f) => !f.removed)
        .map(({ type, field }) => ({ type, label: field.label })),
    };
  }

  /** The fields of other content that link to this kind. */
  private linksTo(type: string) {
    return this.savedFields().filter(
      ({ type: from, field }) => from !== type && field.kind === "reference" && field.to === type,
    );
  }

  /**
   * Remove a kind this site made, and the fields that link to it. With something left in it, also in the
   * trash, it only goes with `everything`: that deletes it all for good, after backing up the site.
   */
  removeType(p: Principal, type: string, options: { everything?: boolean } = {}): void {
    const to = "remove a content type";
    this.allow(p, { can: "write", table: "settings", to, person: true });
    this.knowMade(type);
    this.freeToGo(type);
    const rows = this.db.documents.find({ type }).all();
    const ids = rows.map((d) => d.id);
    const live = rows.flatMap((row) => {
      const path = this.livePath(row.id);
      return path ? [{ row, path }] : [];
    });
    if (ids.length) {
      if (!options.everything)
        refuse(
          `${ids.length} ${ids.length === 1 ? `${this.called(type).one.toLowerCase()} is` : `${this.called(type).many.toLowerCase()} are`} still here or in the trash`,
        );
      this.allow(p, { can: "anyone", to: "delete these forever", person: true, confirm: true });
      if (this.backups.on) this.backups.create(p, "before-change");
    }
    this.erase(() => {
      for (const field of this.linksTo(type)) {
        this.db.customFields.find({ type: field.type, name: field.name }).remove();
        for (const { versions } of this.versionsOf(field.type))
          for (const { id, data } of versions) {
            if (!Object.hasOwn(data, field.name)) continue;
            const { [field.name]: _, ...rest } = data;
            this.db.versions.find({ id }).set({ data: rest });
          }
      }
      purgeDocuments(this.db, ids);
      for (const { row, path } of live) this.notifyContent("content.trashed", row, path);
      this.forget(type);
      this.audit(
        p,
        "type.remove",
        `type:${type}`,
        `Removed the content type “${this.called(type).one}”${ids.length ? ` and the ${ids.length} ${ids.length === 1 ? "item" : "items"} in it, forever` : ""}`,
      );
    });
    this.typesChanged();
  }

  /** Nothing names it any more, so one made later with the same name starts closed. */
  private forget(type: string): void {
    this.db.customTypes.find({ type }).remove();
    this.db.customFields.find({ type }).remove();
    this.db.addresses.find({ type }).remove();
    renameType(this.db, type, null);
  }
}

/** The value as the field it goes to wants it. A choice goes by its words. */
function carried(field: FieldDef, there: FieldDef, value: unknown): unknown {
  if (field.kind !== "choice" || there.kind !== "choice") return converted(there, value);
  const ids = new Map(
    Object.entries(there.choices).map(([id, words]) => [words.toLowerCase(), id]),
  );
  const same = (id: unknown) => ids.get((field.choices[String(id)] ?? "").toLowerCase()) ?? id;
  return converted(there, Array.isArray(value) ? value.map(same) : same(value));
}
