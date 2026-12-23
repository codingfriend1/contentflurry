import type { FieldDef } from "@contentflurry/schema";
import { check, typeToZod } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { BrokerHost } from "../members.ts";

export interface PeopleFieldsHost extends BrokerHost {
  /** The fields the site describes (`BrokerOptions.peopleFields`). */
  described(): Readonly<Record<string, FieldDef>>;
}

/**
 * What the site keeps about each person who works here, such as a plan. Only the Owner and a Manager set
 * a field, except one marked `self`, which the person can also change. Permissions may only depend on
 * the first kind (`asker`), so nobody can give themselves more.
 */
export class PeopleFields {
  private readonly host: PeopleFieldsHost;

  constructor(host: PeopleFieldsHost) {
    this.host = host;
  }

  /** What their fields say, without one the site no longer describes. For them and who manages people. */
  of(p: Principal, personId: string): Record<string, unknown> {
    if (p.id !== personId)
      this.host.allow(p, { can: "see", table: "people", to: "see someone's people fields" });
    return this.stored(personId);
  }

  /** Their fields as they're kept, for a permission's `asker`. Nobody is asked: it's for checking. */
  stored(personId: string): Record<string, unknown> {
    const fields =
      this.host.db.principals.find({ id: personId }).only("fields").first()?.fields ?? {};
    const described = this.host.described();
    return Object.fromEntries(
      Object.entries(fields).filter(([name]) => Object.hasOwn(described, name)),
    );
  }

  /** Change some of their fields. `null` empties one. */
  set(p: Principal, personId: string, changes: Record<string, unknown>): Record<string, unknown> {
    const described = this.host.described();
    const names = Object.keys(changes);
    const unknown = names.find((name) => !Object.hasOwn(described, name));
    if (unknown)
      throw new ContentFlurryError("CF-AUTH014", {
        reason: `people have no field called ${unknown}`,
      });
    // Their own fields marked `self` are theirs to change. An AI helper never changes them for them.
    const own = p.id === personId && p.kind === "user";
    if (!own || names.some((name) => !described[name]?.self))
      this.host.allow(p, { can: "write", table: "people", to: "change someone's people fields" });
    const row = this.host.db.principals.find({ id: personId }).first();
    if (row?.kind !== "user")
      throw new ContentFlurryError("CF-AUTH014", { reason: "there's nobody with that id" });
    const kept = { ...row.fields };
    for (const name of names) if (changes[name] === null) delete kept[name];
    const given = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== null));
    const checked = typeToZod({ fields: described }).partial().safeParse(given);
    if (!checked.success)
      throw new ContentFlurryError("CF-AUTH014", {
        reason: check(described, given, { partial: true })
          .problems.map((p) => p.problem)
          .join(" ")
          .replace(/\.$/, ""),
      });
    const next = { ...kept, ...checked.data };
    this.host.change(() => {
      this.host.db.principals.find({ id: personId }).set({ fields: next });
      this.host.audit(
        p,
        "people.fields",
        personId,
        `Changed ${names.length === 1 ? "a people field" : `${names.length} people fields`}: ${names.join(", ")}`,
      );
    });
    return this.stored(personId);
  }
}
