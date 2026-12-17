import type { FieldDef } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { all } from "../../access/role.ts";
import { slugify } from "../../content/slugify.ts";
import { typeName, typeNames } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { PublishStopped } from "../plugin-jobs.ts";
import type { CustomField } from "./custom-fields.ts";
import { Documents } from "./documents.ts";

type Choices = FieldDef & { kind: "choice"; label: string };

const refuse = (reason: string): never => {
  throw new ContentFlurryError("CF-DOC014", { reason });
};

/**
 * Giving the choices of a field a content type of their own (D-187). Each choice becomes an item with
 * a page, and what had it chosen links to that, the way a post links to its categories.
 */
export abstract class LinkedChoices extends Documents {
  /** The kinds of content that a choice of this one can become: all it takes is a title and an address. */
  choicesFit(type: string): string[] {
    return [...this.comesWith.keys()].filter(
      (to) =>
        to !== type &&
        this.titleOf(to) === "title" &&
        Object.entries(this.typeDef(to).fields).every(
          ([name, f]) => !f.required || name === "title" || name === "slug",
        ),
    );
  }

  /**
   * Turn the choices of a field into items of another type. The field keeps its name and its place, and
   * links to them from then on, so nothing anyone chose is lost:
   *
   *     broker.linkChoices(p, "post", "genre", { add: "Genre" }); // { to: "genre", made: 12, waiting: 0 }
   *
   * `where` can also be a type there is. An item there with the same title is used as it is. `waiting` is
   * how many of the new ones a rule keeps from being published. Those are drafts.
   */
  linkChoices(
    p: Principal,
    type: string,
    name: string,
    where: string | { add: string },
  ): { to: string; made: number; waiting: number } {
    this.allow(p, { can: "write", table: "settings", to: "change the fields", person: true });
    const field = this.choiceField(type, name);
    if (typeof where === "string" && !this.choicesFit(type).includes(where))
      refuse(`its choices can't become ${typeNames(where).toLowerCase()}`);
    const used = this.decidesBy(type, name);
    if (used) refuse(`${used} goes by what's chosen in it. Take that out first`);
    this.confirmBefore(
      p,
      [["publish", typeof where === "string" ? where : type]],
      "publish the new items",
    );
    const to = typeof where === "string" ? where : this.addType(p, where.add);
    const there = new Map(this.choices(p, to).map((item) => [item.name.toLowerCase(), item.id]));
    const ids = new Map<string, string>();
    const made: string[] = [];
    let waiting = 0;
    // The newest comes first in a list, so they're made from the last to the first.
    for (const [choice, title] of Object.entries(field.choices).reverse()) {
      let id = there.get(title.toLowerCase());
      if (!id) {
        id = this.createDraft(p, to, { title, slug: this.openSlug(to, slugify(title) || to) }).id;
        made.push(id);
        try {
          this.publish(p, id);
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
    };
    this.changeFields(
      p,
      "link",
      type,
      `Made the choices of “${field.label}” ${typeNames(to).toLowerCase()}, and linked every ${typeName(type).toLowerCase()} to its own`,
      () => {
        this.db.customFields.find({ type, name }).set({ field: link });
        for (const row of this.db.documents.find({ type }).all())
          for (const { id, data } of this.db.versions.find({ documentId: row.id }).all()) {
            const chosen = [data[name] ?? []].flat();
            if (!chosen.length) continue;
            const linked = chosen.flatMap((choice) => ids.get(String(choice)) ?? []);
            this.db.versions
              .find({ id })
              .set({ data: { ...data, [name]: field.many ? linked : (linked[0] ?? null) } });
            for (const toId of linked)
              this.db.refs.add({
                fromDocumentId: row.id,
                fromVersionId: id,
                fieldPath: name,
                toId,
              });
          }
        // Moving what was here already is no news to subscribers.
        for (const documentId of made) this.db.mailings.find({ documentId }).remove();
      },
    );
    return { to, made: made.length, waiting };
  }

  private choiceField(type: string, name: string): Choices {
    const { field } = this.oneField(type, name);
    return field.kind === "choice"
      ? field
      : refuse("only a field with choices can get a content type of its own");
  }

  /** Who or what would see other things once the choices are links, or null. */
  private decidesBy(type: string, name: string): string | null {
    const role = this.db.roles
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
    const rule = this.db.rules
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
      this.db.documents
        .find({ type, locale: this.defaultLocale, slug, deletedAt: { $exists: false } })
        .any();
    let slug = wanted;
    for (let n = 2; taken(slug); n++) slug = `${wanted}-${n}`;
    return slug;
  }
}
