import { type AskedSingle, askedEachTime, asking, type Checks } from "@contentflurry/collections";
import type { Records, Single } from "@contentflurry/query";
import type { Principal } from "../access/principal.ts";
import type { Facts, Fields, Operation, Permission, Table } from "../access/role.ts";
import type { Database } from "../data/database.ts";
import type { Collection, RecordOf } from "./collection.ts";
import { groups, invites, roles, teams } from "./people.ts";
import { settings } from "./settings.ts";
import * as signIns from "./sign-ins.ts";
import { activity, redirects, savedViews } from "./site.ts";

/** Every collection, by the name code asks it by: `site.asPerson(p).content.passkeys`. */
export const collections = {
  ...signIns,
  groups,
  teams,
  roles,
  invites,
  settings,
  redirects,
  savedViews,
  activity,
} as const;
type CollectionName = keyof typeof collections;
type Asking<C extends Collection> = C extends { single: true }
  ? AskedSingle<RecordOf<C>>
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
  {
    why: "Everyone can keep views of the lists they see, and use the ones someone shared with everyone.",
    permissions: [
      { can: ["see"], tables: ["savedViews"], fields: ["all"], whose: "own", if: true },
      { can: ["create", "delete"], tables: ["savedViews"], whose: "own", if: true },
      { can: ["see"], tables: ["savedViews"], fields: ["all"], whose: "any", if: { shared: true } },
    ],
  },
];

/**
 * What always asks for a passkey, in every role that opens it. The Roles page shows it ticked and
 * locked, so a role made carelessly can't turn it off.
 */
export const lockedAsking: Readonly<
  Record<string, { ops: readonly Operation[]; why: string; fields?: readonly string[] }>
> = {
  passkeys: {
    ops: ["create", "delete"],
    why: "Adding or removing a passkey always asks for one, so a stolen sign-in can't swap them.",
  },
  teams: {
    ops: ["create", "write", "delete"],
    why: "Teams give roles to the people in them, so making, changing or deleting one asks for a passkey.",
  },
  groups: {
    ops: ["create", "write", "delete"],
    why: "Groups open pages kept for some members, so making, changing or deleting one asks for a passkey.",
  },
  roles: {
    ops: ["create", "write", "delete"],
    why: "Roles say what people can do, so making, changing or deleting one asks for a passkey.",
  },
  invites: {
    ops: ["create"],
    why: "An invite or a sign-in link lets someone in, so making one asks for a passkey.",
  },
  // Only when one is set up or changed: turning it off stops trouble, which never asks.
  settings: {
    ops: ["create", "write"],
    fields: ["mail", "cdn", "offsite"],
    why: "Setting up email, Cloudflare or backups off the server hands the site's keys to another service, so it asks for a passkey.",
  },
};

/** Whether this change always asks for a passkey, whatever the role says. */
export function asksAlways(
  on: string,
  op: Operation,
  record: Facts,
  changed: readonly string[],
): boolean {
  const locked = lockedAsking[on];
  if (!locked?.ops.includes(op)) return false;
  const { fields } = locked;
  return !fields || changed.some((f) => fields.includes(f) && record.data?.[f] != null);
}

/**
 * Collections only a person may ask, whatever an AI helper, a key or a plugin was allowed. The settings
 * name the accounts the site sends through, even without their passwords. A plugin has groups of its own,
 * which it changes with `groups`.
 */
const forPeopleOnly: readonly string[] = ["settings", "savedViews", "groups"];

/** A collection's fields, for a permission's conditions about them, such as `{ shared: true }`. */
export const collectionDef = (on: string): Table | undefined =>
  (collections as Readonly<Record<string, Collection>>)[on];

/** The table a collection is kept in, by its key in the database. */
export const tableFor = (name: CollectionName): keyof Database =>
  ((collections as Readonly<Record<string, Collection>>)[name]?.table ?? name) as keyof Database;

/** Whether `p` may never ask this collection, because only a person may. */
export const isForPeopleOnly = (p: Principal, on: string): boolean =>
  forPeopleOnly.includes(on) && p.kind !== "user" && p.kind !== "system";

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
interface AskingHost {
  /** Whether `p`, and everyone it has to stay within, may do this to the record, or to some records. */
  holds(p: Principal, op: Operation, on: string, record?: Facts): boolean;
  /** The fields `p` may see or write in the record. */
  fields(p: Principal, op: "see" | "write", on: string, record: Facts): Fields;
  /** Whether doing this to the record needs a passkey used in the last few minutes. */
  asks(p: Principal, op: Operation, on: string, record: Facts, changed: readonly string[]): boolean;
  /** Stop unless they've just confirmed it's them. */
  confirm(p: Principal, action: string): void;
  /** The error for a request `p` may not make, written in the activity log first, like any refusal. */
  denied(p: Principal, op: Operation, on: string, action: string): Error;
  /** Which records `p` may ask about, as conditions any of which opens one (`Checks.opens`). */
  opens(
    p: Principal,
    op: Operation,
    on: string,
    whose: string | undefined,
  ): readonly Record<string, unknown>[] | "all";
  /** Throws when a record isn't one the collection keeps (`Askable.check`). */
  check(
    name: CollectionName,
    row: Record<string, unknown>,
    before: Record<string, unknown> | null,
  ): void;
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
  const label = (on: string) => collections[on as CollectionName].label.toLowerCase();
  const checks: Checks<Principal> = {
    holds: host.holds,
    fields: host.fields,
    confirm: (q, op, on, record, changed) => {
      if (host.asks(q, op, on, record, changed)) host.confirm(q, `${verbs[op]} ${label(on)}`);
    },
    refused: (q, op, on) => host.denied(q, op, on, `${verbs[op]} ${label(on)}`),
    opens: host.opens,
  };
  return Object.fromEntries(
    Object.entries(collections as Record<string, Collection>).map(([name, described]) => [
      name,
      described.single
        ? asking(
            checks,
            p,
            name,
            {
              single: true,
              check: (row, before) => host.check(name as CollectionName, row, before),
            },
            host.single(name as CollectionName),
          )
        : asking(
            checks,
            p,
            name,
            {
              ...(described.whose ? { whose: described.whose } : {}),
              check: (row, before) => host.check(name as CollectionName, row, before),
            },
            host.rows(name as CollectionName),
          ),
    ]),
  ) as unknown as Content;
}

export { askedEachTime };

/** Someone the site's own job acts as, holding only that job's role. */
export const siteJob = (role: SiteRole): Principal => ({
  id: `system:${role}`,
  kind: "system",
  name: role,
  permissions: siteRoles[role].permissions,
});
