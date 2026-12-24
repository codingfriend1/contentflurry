import type { PasskeyRow } from "@contentflurry/authentication";
import type { Asked, Find, Records } from "@contentflurry/query";
import type { Principal } from "../access/principal.ts";
import type { Facts, Operation, Permission } from "../access/role.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { Collection } from "./collection.ts";
import { passkeys } from "./passkeys.ts";

/** Every collection, by the name code asks it by: `site.asPerson(p).content.passkeys`. */
export const collections = { passkeys } as const;
export type CollectionName = keyof typeof collections;

/** What a record of each collection holds. */
interface RowOf {
  passkeys: PasskeyRow;
}
export type Content = { readonly [K in CollectionName]: Records<RowOf[K]> };

/** What every person who works here may do with records that are theirs, such as their passkeys. */
export const ownAccount: Permission = {
  can: ["see", "create", "write", "delete"],
  tables: Object.entries(collections)
    .filter(([, c]) => (c as Collection).whose)
    .map(([name]) => name),
  fields: ["all"],
  whose: "own",
  if: true,
};

/**
 * The roles the site's own jobs act in. Each opens only what that job needs, so no code can do
 * everything (D-253).
 */
export const siteRoles = {
  "sign-in": [
    { can: ["see", "write"], tables: ["passkeys"], fields: ["all"], whose: "any", if: true },
  ],
} as const satisfies Record<string, readonly Permission[]>;
export type SiteRole = keyof typeof siteRoles;

/** What `asPerson` and `asRole` need from the broker. */
export interface AskingHost {
  /** Whether `p`, and everyone it has to stay within, may do this to the record, or to some records. */
  holds(p: Principal, op: Operation, on: string, record?: Facts): boolean;
  /** The table a collection is kept in. */
  rows(name: CollectionName): Records<Record<string, unknown>>;
}

const verbs: Record<Operation, string> = {
  read: "see",
  see: "see",
  create: "add",
  write: "change",
  delete: "remove",
  publish: "publish",
  share: "share",
};

/** Every collection, asked as `p`: each request is checked by `p`'s roles, whoever makes it. */
export function contentAs(host: AskingHost, p: Principal): Content {
  return Object.fromEntries(
    Object.entries(collections).map(([name, described]) => [
      name,
      checked(host, p, name as CollectionName, described),
    ]),
  ) as unknown as Content;
}

function checked(
  host: AskingHost,
  p: Principal,
  name: CollectionName,
  described: Collection,
): Records<Record<string, unknown>> {
  const rows = host.rows(name);
  const { whose } = described;
  const facts = (row: Record<string, unknown>): Facts => ({
    by: whose ? [String(row[whose])] : [],
    data: row,
    published: true,
    sharedWith: [],
    teams: [],
  });
  const refuse = (op: Operation) =>
    new ContentFlurryError("CF-AUTH001", {
      principal: p.name,
      action: `${verbs[op]} ${described.label.toLowerCase()}`,
      permission: `${op} ${name}`,
    });
  const check = (op: Operation, row: Record<string, unknown>) => {
    if (!host.holds(p, op, name, facts(row))) throw refuse(op);
  };
  // Which records they may ask about at all, as a condition the database checks, so a limit counts
  // only those. Each one found is checked again.
  const scope = (op: Operation, query: Find<Record<string, unknown>> = {}) => {
    if (host.holds(p, op, name)) return query;
    const theirs = whose && host.holds(p, op, name, facts({ [whose]: p.id }));
    // Asking for someone else's is refused, not answered with nothing.
    if (!theirs || (whose in query && query[whose] !== p.id)) throw refuse(op);
    return { ...query, [whose]: p.id };
  };
  const matching = (op: Operation, query: Find<Record<string, unknown>>) => {
    const found = rows.find({ query: scope(op, query) });
    for (const row of found) check(op, row);
    return found;
  };
  return {
    find(asked: Asked<Record<string, unknown>> = {}) {
      const { fields, ...rest } = asked;
      const found = rows
        .find({ ...rest, query: scope("read", rest.query) })
        .filter((row) => host.holds(p, "read", name, facts(row)));
      if (!fields) return found;
      const keep = Object.keys(fields);
      return found.map((row) => Object.fromEntries(keep.map((key) => [key, row[key]])));
    },
    get(query) {
      const row = rows.get(query);
      if (row) check("read", row);
      return row;
    },
    create(row) {
      check("create", row);
      rows.create(row);
    },
    update(query, change) {
      // Checked as it is and as it would be, so nobody can hand a record to someone else.
      for (const row of matching("write", query)) check("write", { ...row, ...change });
      return rows.update(query, change);
    },
    remove(query) {
      matching("delete", query);
      return rows.remove(query);
    },
  };
}

/** Someone the site's own job acts as, holding only that job's role. */
export const siteJob = (role: SiteRole): Principal => ({
  id: `system:${role}`,
  kind: "system",
  name: role,
  permissions: siteRoles[role],
});
