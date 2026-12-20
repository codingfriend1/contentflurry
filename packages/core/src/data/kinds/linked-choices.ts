import type { FieldDef } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { type Ask, all } from "../../access/role.ts";
import { slugify } from "../../content/slugify.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { Data, Doc } from "../broker/types.ts";
import { PublishStopped } from "../plugin-jobs.ts";
import { type CustomField, type Fields, oneField } from "./fields.ts";
import type { Kinds } from "./kinds.ts";
import type { KindHost } from "./known.ts";

type Choices = FieldDef & { kind: "choice"; label: string };

const refuse = (reason: string): never => {
  throw new ContentFlurryError("CF-DOC014", { reason });
};

interface LinkHost extends KindHost {
  kinds: Kinds;
  fields: Fields;
  defaultLocale: string;
  confirmBefore(p: Principal, steps: readonly (readonly [Ask, string])[], action: string): void;
  choices(p: Principal, type: string): { id: string; name: string }[];
  createDraft(p: Principal, type: string, data: Data): Doc;
  publish(p: Principal, id: string): unknown;
}

/**
 * Giving the choices of a field a content type of their own (D-187). Each choice becomes an item with
 * a page, and what had it chosen links to that, the way a post links to its categories.
 */
export class LinkedChoices {
  private readonly host: LinkHost;

  constructor(host: LinkHost) {
    this.host = host;
  }

  /** The kinds of content that a choice of this one can become: all it takes is a title and an address. */
  fits(type: string): string[] {
    return [...this.host.known.own.keys()].filter(
      (to) =>
        to !== type &&
        this.host.titleOf(to) === "title" &&
        Object.entries(this.host.typeDef(to).fields).every(
          ([name, f]) => !f.required || name === "title" || name === "slug",
        ),
    );
  }

  /**
   * Turn the choices of a field into items of another type. The field keeps its name and its place, and
   * links to them from then on, so nothing anyone chose is lost:
   *
   *     broker.linkedChoices.create(p, "posts", "genre", { add: "Genre" }); // { to: "genres", made: 12, waiting: 0 }
   *
   * `where` can also be a type there is. An item there with the same title is used as it is. `waiting` is
   * how many of the new ones a rule keeps from being published. Those are drafts.
   */
  create(
    p: Principal,
    type: string,
    name: string,
    where: string | { add: string },
  ): { to: string; made: number; waiting: number } {
    this.host.allow(p, { can: "write", table: "settings", to: "change the fields", person: true });
    const field = this.choiceField(type, name);
    if (typeof where === "string" && !this.fits(type).includes(where))
      refuse(`its choices can't become ${this.host.kinds.called(where).many.toLowerCase()}`);
    const used = this.decidesBy(type, name);
    if (used) refuse(`${used} goes by what's chosen in it. Take that out first`);
    this.host.confirmBefore(
      p,
      [["publish", typeof where === "string" ? where : type]],
      "publish the new items",
    );
    const to = typeof where === "string" ? where : this.host.kinds.create(p, where.add);
    const there = new Map(
      this.host.choices(p, to).map((item) => [item.name.toLowerCase(), item.id]),
    );
    const ids = new Map<string, string>();
    const made: string[] = [];
    let waiting = 0;
    // The newest comes first in a list, so they're made from the last to the first.
    for (const [choice, title] of Object.entries(field.choices).reverse()) {
      let id = there.get(title.toLowerCase());
      if (!id) {
        id = this.host.createDraft(p, to, {
          title,
          slug: this.openSlug(to, slugify(title) || to),
        }).id;
        made.push(id);
        try {
          this.host.publish(p, id);
        } catch (err) {
          if (!(err instanceof PublishStopped)) throw err;
          waiting++;
        }
      }
      ids.set(choice, id);
    }
    const link: CustomField["field"] = {
      kind: "reference",
      to,
      ...(field.many ? { many: true } : {}),
      label: field.label,
      ...(field.help ? { help: field.help } : {}),
      ...(field.sensitive ? { sensitive: true } : {}),
    };
    this.host.change(() => {
      this.host.db.customFields.find({ type, name }).set({ field: link });
      for (const row of this.host.db.documents.find({ type }).all())
        for (const { id, data } of this.host.db.versions.find({ documentId: row.id }).all()) {
          const chosen = [data[name] ?? []].flat();
          if (!chosen.length) continue;
          const linked = chosen.flatMap((choice) => ids.get(String(choice)) ?? []);
          this.host.db.versions
            .find({ id })
            .set({ data: { ...data, [name]: field.many ? linked : (linked[0] ?? null) } });
          for (const toId of linked)
            this.host.db.refs.add({
              fromDocumentId: row.id,
              fromVersionId: id,
              fieldPath: name,
              toId,
            });
        }
      // Moving what was here already is no news to subscribers.
      for (const documentId of made) this.host.db.mailings.find({ documentId }).remove();
      this.host.audit(
        p,
        "field.link",
        `type:${type}`,
        `Made the choices of “${field.label}” ${this.host.kinds.called(to).many.toLowerCase()}, and linked every ${this.host.kinds.called(type).one.toLowerCase()} to its own`,
      );
    });
    this.host.fields.apply();
    this.host.indexAll();
    this.host.changed(["*"]);
    return { to, made: made.length, waiting };
  }

  private choiceField(type: string, name: string): Choices {
    const { field } = oneField(this.host.db, type, name);
    return field.kind === "choice"
      ? field
      : refuse("only a field with choices can get a content type of its own");
  }

  /** Who or what would see other things once the choices are links, or null. */
  private decidesBy(type: string, name: string): string | null {
    const role = this.host.db.roles
      .all()
      .find(({ permissions }) =>
        permissions.some(
          (may) =>
            (may.tables.includes(type) || may.tables.includes(all)) &&
            may.if !== true &&
            Object.hasOwn(may.if, name),
        ),
      );
    if (role) return `the role “${role.name}”`;
    const rule = this.host.db.rules
      .all()
      .some(
        ({ rule }) =>
          rule.type === type &&
          [...rule.when, ...rule.must].some(
            (c) => "field" in c && c.field === name && "value" in c && c.value !== undefined,
          ),
      );
    return rule ? "a rule under Before publishing" : null;
  }

  private openSlug(type: string, wanted: string): string {
    const taken = (slug: string) =>
      this.host.db.documents
        .find({ type, locale: this.host.defaultLocale, slug, deletedAt: { $exists: false } })
        .any();
    let slug = wanted;
    for (let n = 2; taken(slug); n++) slug = `${wanted}-${n}`;
    return slug;
  }
}
