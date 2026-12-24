import type { Records } from "@contentflurry/query";
import { describe, expect, it } from "vitest";
import {
  type AbilityUse,
  Authorization,
  type Permission,
  type RoleHolder,
  type StoredRole,
  type TeamMember,
} from "../src/index.ts";

type Query = Record<string, unknown>;

/** Rows in memory, enough of a table for these tests: values, `$in`, `$gte` and `$lt`. */
function memory<R extends object>(rows: R[] = []): Records<R> & { rows: R[] } {
  const fits = (row: R, query: Query = {}) =>
    Object.entries(query).every(([key, wanted]) => {
      const value = (row as Record<string, unknown>)[key] as string;
      if (typeof wanted !== "object" || wanted === null) return value === wanted;
      const test = wanted as { $in?: unknown[]; $gte?: string; $lt?: string };
      if (test.$in) return test.$in.includes(value);
      if (test.$gte !== undefined) return value >= test.$gte;
      if (test.$lt !== undefined) return value < test.$lt;
      return false;
    });
  return {
    rows,
    find: (asked = {}) => rows.filter((row) => fits(row, asked.query as Query)),
    get: (query) => rows.find((row) => fits(row, query as Query)) ?? null,
    create: (row) => void rows.push(row as R),
    update: () => 0,
    remove(query) {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--)
        if (fits(rows[i] as R, query as Query)) rows.splice(i, 1);
      return before - rows.length;
    },
    count: (query) => rows.filter((row) => fits(row, query as Query)).length,
    search: () => [],
  };
}

const seePosts: Permission = {
  can: ["see"],
  tables: ["posts"],
  fields: ["all"],
  whose: "any",
  if: true,
};
const everything: Permission = { ...seePosts, tables: ["all"] };

function site(now = new Date("2026-12-24T10:00:00.000Z")) {
  const tables = {
    roles: memory<StoredRole>([{ id: "readers", permissions: [seePosts] }]),
    holders: memory<RoleHolder>(),
    teamMembers: memory<TeamMember>(),
    uses: memory<AbilityUse>(),
  };
  const clock = { now };
  const authorization = new Authorization({
    ...tables,
    fixed: { owner: { permissions: [everything] } },
    always: { visitors: [seePosts] },
    abilities: { backup: { says: "make a backup", takes: ["most", "confirm"] } },
    now: () => clock.now,
  });
  return { authorization, clock, ...tables };
}

describe("roles", () => {
  it("adds up what someone's roles open, themselves and through a team", () => {
    const { authorization, teamMembers } = site();
    authorization.give("ann", ["readers"]);
    authorization.give("news", ["owner"]);
    teamMembers.create({ teamId: "news", principalId: "ann" });
    // The fixed role comes first, as it does wherever roles are listed.
    expect(authorization.rolesOf("ann")).toEqual(["owner", "readers"]);
    expect(authorization.heldBy("ann")).toEqual(["readers"]);
    expect(authorization.withRoles(["readers"]).permissions).toEqual([seePosts]);
  });

  it("gives exactly the roles it's told, once each", () => {
    const { authorization, holders } = site();
    authorization.give("ann", ["readers", "owner"]);
    authorization.give("ann", ["readers", "readers"]);
    expect(holders.rows).toEqual([{ holder: "ann", role: "readers" }]);
  });

  it("opens nothing for a role that was deleted, or a name that isn't a role", () => {
    const { authorization } = site();
    expect(authorization.permissionsOf("gone")).toEqual([]);
    expect(authorization.permissionsOf("__proto__")).toEqual([]);
    expect(authorization.permissionsOf("constructor")).toEqual([]);
  });

  it("adds what a role always opens to what's saved for it", () => {
    const { authorization } = site();
    expect(authorization.permissionsOf("visitors")).toEqual([seePosts]);
  });
});

describe("abilities", () => {
  const asking = (confirm = () => {}) => ({ timeZone: "UTC", confirm });
  const backups = (limits: object): Permission =>
    ({ can: ["do"], abilities: ["backup"], limits }) as Permission;

  it("lets a use through within a cap, keeps it, and refuses one past the cap", () => {
    const { authorization, uses } = site();
    const who = {
      id: "ann",
      permissions: [backups({ most: [{ count: 1, per: "day", each: "person" }] })],
    };
    expect(authorization.able(who, "backup", {}, asking()).ok).toBe(true);
    expect(uses.rows).toHaveLength(1);
    const again = authorization.able(who, "backup", {}, asking());
    expect(again.ok).toBe(false);
    expect(uses.rows).toHaveLength(1);
  });

  it("keeps nothing when the passkey it asks for isn't there", () => {
    const { authorization, uses } = site();
    const who = {
      id: "ann",
      permissions: [
        backups({ confirm: "passkey", most: [{ count: 5, per: "day", each: "person" }] }),
      ],
    };
    const noPasskey = () => {
      throw new Error("Use your passkey first.");
    };
    expect(() => authorization.able(who, "backup", {}, asking(noPasskey))).toThrow("passkey");
    expect(uses.rows).toHaveLength(0);
  });

  it("lets go of uses older than a month", () => {
    const { authorization, uses, clock } = site();
    const who = {
      id: "ann",
      permissions: [backups({ most: [{ count: 9, per: "month", each: "person" }] })],
    };
    authorization.able(who, "backup", {}, asking());
    clock.now = new Date("2027-02-01T10:00:00.000Z");
    authorization.able(who, "backup", {}, asking());
    expect(uses.rows.map((u) => u.at)).toEqual(["2027-02-01T10:00:00.000Z"]);
  });
});
