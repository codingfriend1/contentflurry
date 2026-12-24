import type { Asked, Find, Records, Single } from "@contentflurry/query";
import type { Principal } from "../access/principal.ts";
import {
  covers,
  type Facts,
  type Fields,
  type Operation,
  type Permission,
} from "../access/role.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { Collection, RecordOf } from "./collection.ts";
import { invites, roles, teams } from "./people.ts";
import * as signIns from "./sign-ins.ts";

/** Every collection, by the name code asks it by: `site.asPerson(p).content.passkeys`. */
export const collections = { ...signIns, teams, roles, invites } as const;
export type CollectionName = keyof typeof collections;
type Asking<C extends Collection> = C extends { single: true }
  ? Single<RecordOf<C>>
  : Records<RecordOf<C>>;
export type Content = { readonly [K in CollectionName]: Asking<(typeof collections)[K]> };

/**
 * Permissions every person who works here has, whatever their roles. Nobody can change them, and the
 * Roles page shows them with why, so what's fixed is never only in the code (D-253). Each opens only
 * what someone needs for their own account: a passkey's name can be changed, not its key.
 */
export const lockedPermissions: readonly { why: string; permissions: readonly Permission[] }[] = [
  {
    why: "Everyone can see their passkeys and rename them.",
    permissions: [
      { can: ["see"], tables: ["passkeys"], fields: ["all"], whose: "own", if: true },
      { can: ["write"], tables: ["passkeys"], fields: ["name"], whose: "own", if: true },
    ],
  },
  {
    why: "Everyone can add and remove their own passkeys, once they've confirmed it's them.",
    permissions: [
      {
        can: ["create", "delete"],
        tables: ["passkeys"],
        whose: "own",
        if: true,
        confirm: true,
      },
    ],
  },
  {
    why: "Everyone can see where they're signed in, and the AI apps that work for them, and end any of them.",
    permissions: [
      {
        can: ["see", "delete"],
        tables: ["sessions", "connections"],
        fields: ["all"],
        whose: "own",
        if: true,
      },
    ],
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
  teams: {
    ops: ["create", "write", "delete"],
    why: "Teams give roles to the people in them, so making, changing or deleting one asks for a passkey.",
  },
  roles: {
    ops: ["create", "write", "delete"],
    why: "Roles say what people can do, so making, changing or deleting one asks for a passkey.",
  },
  invites: {
    ops: ["create"],
    why: "An invite or a sign-in link lets someone in, so making one asks for a passkey.",
  },
};

/**
 * The roles the site's own jobs act in. Each opens only what that job needs, so no code can do
 * everything (D-253).
 */
export const siteRoles = {
  "sign-in": {
    why: "Signing in checks a passkey, a code from an email or an invite, then keeps where someone is signed in.",
    permissions: [
      {
        can: ["see", "write"],
        tables: ["passkeys", "apiKeys", "invites"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
      {
        can: ["see", "create", "write", "delete"],
        tables: ["sessions", "signInCodes", "oauthClients", "connections"],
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
  /** The fields `p` may see or write in the record. */
  fields(p: Principal, op: "see" | "write", on: string, record: Facts): Fields;
  /** Whether doing this to the record needs a passkey used in the last few minutes. */
  asks(p: Principal, op: Operation, on: string, record: Facts, changed: readonly string[]): boolean;
  /** Stop unless they've just confirmed it's them. */
  confirm(p: Principal, action: string): void;
  /** The table a collection is kept in. */
  rows(name: CollectionName): Records<Record<string, unknown>>;
  /** What a collection there's only one of keeps. */
  single(name: CollectionName): Single<Record<string, unknown>>;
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
): Records<Record<string, unknown>> | Single<Record<string, unknown>> {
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
    if (op === "write") {
      const open = host.fields(p, "write", name, facts(row));
      if (changed.some((field) => !covers(open, field))) throw refuse(op);
    }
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
  // Only the fields their roles open come back, and always the id.
  const visible = (row: Record<string, unknown>) => {
    const open = host.fields(p, "see", name, facts(row));
    return open === "all"
      ? row
      : Object.fromEntries(
          Object.entries(row).filter(([key]) => key === "id" || open.includes(key)),
        );
  };
  if (described.single) {
    const saved = host.single(name);
    return {
      get() {
        const now = saved.get();
        if (now) check("read", now);
        return now && visible(now);
      },
      set(change) {
        const now = saved.get();
        if (now) check("write", { ...now, ...change }, Object.keys(change));
        else check("create", change, Object.keys(change));
        saved.set(change);
      },
    };
  }
  const rows = host.rows(name);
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
        .filter((row) => host.holds(p, "read", name, facts(row)))
        .map(visible);
      if (!fields) return found;
      const keep = Object.keys(fields);
      return found.map((row) => Object.fromEntries(keep.map((key) => [key, row[key]])));
    },
    get(query) {
      const row = rows.get(query);
      if (row) check("read", row);
      return row && visible(row);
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
