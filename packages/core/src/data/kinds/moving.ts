import { type FieldDef, fieldToZod, routeParams, startingData } from "@contentflurry/schema";
import type { z } from "zod";
import type { Principal } from "../../access/principal.ts";
import type { Ask } from "../../access/role.ts";
import { slugify } from "../../content/slugify.ts";
import { typeName } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { Backups } from "../backups/backups.ts";
import { buildPath } from "../broker/documents.ts";
import type { Data } from "../broker/types.ts";
import { converted, followType } from "../fit-content.ts";
import { moveRoutes } from "../move-routes.ts";
import { addField, type Fields } from "./fields.ts";
import type { Kinds } from "./kinds.ts";
import {
  checkMade,
  forgetKind,
  type Item,
  itemsOf,
  type KindHost,
  linkedInCode,
  relink,
} from "./known.ts";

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

interface MoveHost extends KindHost {
  kinds: Kinds;
  fields: Fields;
  backups: Backups;
  defaultLocale: string;
  confirmBefore(p: Principal, steps: readonly (readonly [Ask, string])[], action: string): void;
  versionData(id: string): Data;
  insertRefs(documentId: string, versionId: string, data: Data): void;
}

/** Moving everything of one kind of content to another one (D-190). */
export class Moving {
  private readonly host: MoveHost;

  constructor(host: MoveHost) {
    this.host = host;
  }

  /** The kinds of content that everything of this one can move to. None when code links to this one. */
  to(type: string): string[] {
    if (!this.holdsPages(type) || linkedInCode(this.host, type)) return [];
    return Object.keys(this.host.known.types).filter((to) => to !== type && this.holdsPages(to));
  }

  /** Each field of `from` that has something in it, with where in `to` that can go. */
  fields(p: Principal, from: string, to: string): FieldToPlace[] {
    this.host.allow(p, { can: "write", table: "settings", to: "move content", person: true });
    if (!this.to(from).includes(to))
      refuse(
        `${this.host.kinds.called(from).many} can't move to ${this.host.kinds.called(to).many}`,
      );
    const [source, target] = [this.host.typeDef(from), this.host.typeDef(to)];
    const items = itemsOf(this.host.db, from);
    return Object.entries(source.fields).flatMap(([name, field]) => {
      const filled = items.filter(({ versions }) => versions.some((v) => !empty(v.data[name])));
      if (name === "slug" || !filled.length) return [];
      const fits = Object.entries(target.fields)
        .filter(([other, f]) => other !== "slug" && this.goesIn(field, f, from, to))
        .map(([other, f]) => ({ name: other, label: labelOf(other, f) }));
      const label = labelOf(name, field);
      const canAdd = this.host.fields.takes(to) && field.kind !== "json" && field.kind !== "slug";
      const same =
        name === this.host.titleOf(from)
          ? fits.find((f) => f.name === this.host.titleOf(to))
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

  /**
   * Move everything of one kind of content to another, with its history, comments, hearts and authors.
   * Live pages stay live, and their old addresses redirect:
   *
   *     broker.moving.move(p, "books", "publications", { title: "title", isbn: { add: true }, mood: null });
   *
   * A field with something in it has to be named. Whatever has nowhere to go is left out for good, and
   * the site is backed up first. With `remove`, a kind this site made goes once it's empty.
   */
  move(
    p: Principal,
    from: string,
    to: string,
    places: Record<string, Place>,
    options: { remove?: boolean } = {},
  ): { moved: number } {
    const asked = this.fields(p, from, to);
    this.host.confirmBefore(
      p,
      [["publish", to]],
      `move ${this.host.kinds.called(from).many.toLowerCase()}`,
    );
    if (options.remove) checkMade(this.host.known, from);
    this.checkPlaces(to, asked, places, this.host.titleOf(from));
    const source = this.host.typeDef(from);
    const items = itemsOf(this.host.db, from);
    const live = items.flatMap(({ row }) =>
      this.host.db.routes
        .find({ documentId: row.id })
        .all()
        .map((route) => ({ ...route, version: row.publishedVersionId as string })),
    );
    const list = this.listAt(from);
    if (this.host.backups.on) this.host.backups.create(p, "before-change");
    try {
      this.host.change(() => {
        // What links to them says the new name first, so a field that moves along does too.
        relink(this.host.db, from, to);
        const goesTo = asked.flatMap(({ name, label }): [string, string][] => {
          const place = places[name];
          if (!place) return [];
          if (typeof place === "string") return [[name, place]];
          const field = { ...(source.fields[name] as FieldDef), label };
          if (field.kind === "reference" && field.to === from) field.to = to;
          return [[name, addField(this.host, to, field, name.replace(/[A-Z]/g, "_$&"))]];
        });
        this.host.fields.apply();
        const target = this.host.typeDef(to);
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
        moveRoutes(
          this.host.db,
          live.map(({ path, locale, documentId: id, version }) => {
            const now = buildPath(target.route ?? "", this.host.versionData(version));
            return { id, locale, from: path, to: now };
          }),
        );
        followType(this.host.db, from, to);
        if (options.remove) {
          forgetKind(this.host.db, from);
          this.redirectList(list, this.listAt(to));
        }
        this.host.audit(
          p,
          "type.move",
          `type:${to}`,
          `Moved ${items.length} ${items.length === 1 ? "item" : "items"} from ${this.host.kinds.called(from).many} to ${this.host.kinds.called(to).many}`,
        );
      });
    } finally {
      // Also when it didn't work, since the fields were there for a moment.
      this.host.kinds.applyAll();
    }
    return { moved: items.length };
  }

  /** Whether what's on the site can live in this type: many of them, at an address of their own. */
  private holdsPages(type: string): boolean {
    const def = this.host.known.types[type];
    return (
      def?.kind === "collection" &&
      !this.host.known.collected.has(type) &&
      Boolean(def.route) &&
      routeParams(def.route ?? "").join() === "slug"
    );
  }

  private goesIn(field: FieldDef, there: FieldDef, from: string, to: string): boolean {
    const now = (type: string) => (type === from ? to : type);
    if (field.kind === "reference")
      return there.kind === "reference" && now(field.to) === now(there.to);
    if (field.kind === there.kind) return true;
    if (there.kind === "text") return field.kind === "number" || field.kind === "url";
    return there.kind === "richText" && field.kind === "text";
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
    const title = this.host.titleOf(to);
    const field = this.host.typeDef(to).fields[title];
    if (field && !used.has(title) && asked.some((f) => f.name === titled))
      refuse(`something has to go into “${labelOf(title, field)}”`);
  }

  /** Move one item, with its history. Returns the fields with something in them now that doesn't fit. */
  private moveItem({ row, versions }: Item, to: string, moves: readonly Move[]): string[] {
    const target = this.host.typeDef(to);
    const wrong = new Set<string>();
    const slugs = new Map<string, string>();
    this.host.db.documents.find({ id: row.id }).set({ type: to, slug: null });
    this.host.db.refs.find({ fromDocumentId: row.id }).remove();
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
          : slugify(String(next[this.host.titleOf(to)] ?? "")) || to;
      next.slug = slugs.get(had) ?? this.slugFree(to, row, had);
      slugs.set(had, String(next.slug));
      this.host.db.versions.find({ id }).set({ data: next });
      this.host.insertRefs(row.id, id, next);
      if (id === (row.draftVersionId ?? row.publishedVersionId))
        this.host.db.documents.find({ id: row.id }).set({ slug: String(next.slug) });
    }
    return [...wrong];
  }

  /** Send visitors of a list that's gone to the one its items are in now. */
  private redirectList(from: string | null, to: string | null): void {
    const locale = this.host.defaultLocale;
    if (!from || !to || from === to || this.host.db.routes.find({ path: from, locale }).any())
      return;
    this.host.db.redirects.put({ fromPath: from, locale, toPath: to, status: 301 });
  }

  /** A slug nothing else there has, live or as a draft. */
  private slugFree(type: string, { id, locale }: { id: string; locale: string }, wanted: string) {
    const route = this.host.typeDef(type).route ?? "";
    const taken = (slug: string) =>
      this.host.db.documents
        .find({ type, locale, slug, deletedAt: { $exists: false }, id: { $ne: id } })
        .any() ||
      this.host.db.routes
        .find({ path: buildPath(route, { slug }), locale, documentId: { $ne: id } })
        .any();
    let slug = wanted;
    for (let n = 2; taken(slug); n++) slug = `${wanted}-${n}`;
    return slug;
  }

  /** The address that lists all of this kind, such as `/books`. */
  private listAt(type: string): string | null {
    return this.host.known.types[type]?.route?.replace(/\/:slug$/, "") || null;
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
