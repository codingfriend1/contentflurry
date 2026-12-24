import type { Asked, Find, Records } from "@contentflurry/query";
import type { Principal } from "../access/principal.ts";
import type { Facts, Operation, Permission } from "../access/role.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { Collection, RecordOf } from "./collection.ts";
import * as signIns from "./sign-ins.ts";

/** Every collection, by the name code asks it by: `site.asPerson(p).content.passkeys`. */
export const collections = { ...signIns } as const;
export type CollectionName = keyof typeof collections;
export type Content = {
  readonly [K in CollectionName]: Records<RecordOf<(typeof collections)[K]>>;
};

const theirs = Object.entries(collections)
  .filter(([, c]) => (c as Collection).whose)
  .map(([name]) => name);

/**
 * Permissions every person who works here has, whatever their roles. Nobody can change them, and the
 * Roles page shows them with why, so what's fixed is never only in the code (D-253).
 */
export const lockedPermissions: readonly { why: string; permission: Permission }[] = [
  {
    why: "Everyone can look after what's theirs, such as their passkeys.",
    permission: { can: ["see", "write"], tables: theirs, fields: ["all"], whose: "own", if: true },
  },
  {
    why: "Everyone can add and remove their own passkeys, once they've confirmed it's them.",
    permission: {
      can: ["create", "delete"],
      tables: theirs,
      whose: "own",
      if: true,
      confirm: true,
    },
  },
];

/**
 * What always asks for a passkey, in every role that opens it. The Roles page shows it ticked and
 * locked, so a role made carelessly can't turn it off.
 */
export const lockedAsking: Readonly<Record<string, { ops: readonly Operation[]; why: string }>> = {
  passkeys: {
    ops: ["create", "delete"],
    why: "Adding or removing a passkey always asks for one, so a stolen sign-in can't swap them.",
  },
};

/**
 * The roles the site's own jobs act in. Each opens only what that job needs, so no code can do
 * everything (D-253).
 */
export const siteRoles = {
  "sign-in": {
    why: "Signing in checks a passkey or a code from an email, then keeps where someone is signed in.",
    permissions: [
      { can: ["see", "write"], tables: ["passkeys"], fields: ["all"], whose: "any", if: true },
      {
        can: ["see", "create", "write", "delete"],
        tables: ["sessions", "signInCodes"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
    ],
  },
  members: {
    why: "Members sign in on the public site, with their own passkeys and codes, kept apart from the team's.",
    permissions: [
      {
        can: ["see", "create", "write", "delete"],
        tables: ["memberPasskeys", "memberSessions", "memberCodes"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
    ],
  },
} as const satisfies Record<string, { why: string; permissions: readonly Permission[] }>;
export type SiteRole = keyof typeof siteRoles;

/** What `asPerson` and `asRole` need from the broker. */
export interface AskingHost {
  /** Whether `p`, and everyone it has to stay within, may do this to the record, or to some records. */
  holds(p: Principal, op: Operation, on: string, record?: Facts): boolean;
  /** Whether doing this to the record needs a passkey used in the last few minutes. */
  asks(p: Principal, op: Operation, on: string, record: Facts, changed: readonly string[]): boolean;
  /** Stop unless they've just confirmed it's them. */
  confirm(p: Principal, action: string): void;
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
  const check = (op: Operation, row: Record<string, unknown>, changed: readonly string[] = []) => {
    if (!host.holds(p, op, name, facts(row))) throw refuse(op);
    if (op !== "read" && host.asks(p, op, name, facts(row), changed))
      host.confirm(p, `${verbs[op]} ${described.label.toLowerCase()}`);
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
      check("create", row, Object.keys(row));
      rows.create(row);
    },
    update(query, change) {
      // Checked as it is and as it would be, so nobody can hand a record to someone else.
      for (const row of matching("write", query))
        check("write", { ...row, ...change }, Object.keys(change));
      return rows.update(query, change);
    },
    remove(query) {
      matching("delete", query);
      return rows.remove(query);
    },
  };
}

/** Records asked for again on each request, so each one is checked as it's made. */
export function askedEachTime<R>(make: () => Records<R>): Records<R> {
  return {
    find: (asked) => make().find(asked),
    get: (query) => make().get(query),
    create: (row) => make().create(row),
    update: (query, change) => make().update(query, change),
    remove: (query) => make().remove(query),
  };
}

/** Someone the site's own job acts as, holding only that job's role. */
export const siteJob = (role: SiteRole): Principal => ({
  id: `system:${role}`,
  kind: "system",
  name: role,
  permissions: siteRoles[role].permissions,
});
