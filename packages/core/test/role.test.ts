import { f, type } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import {
  about,
  type DataPermission,
  type Facts,
  fieldsIn,
  matches,
  may,
  opening,
  type Permission,
  problem,
  type Who,
  within,
} from "../src/access/role.ts";
import { fixedRoles, startingRoles } from "../src/access/starting-roles.ts";
import { builtInTypes } from "../src/content/built-in-types.ts";

const order = type.collection({
  fields: {
    number: f.text(),
    status: f.choice(["new", "packing", "sent"]),
    total: f.number(),
    note: f.text(),
    due: f.datetime(),
    paid: f.boolean(),
  },
});
const types = { ...builtInTypes, order };
const who = (...permissions: Permission[]): Who => ({ id: "me", permissions });
const fields = (me: Who, verb: "see" | "write") =>
  fieldsIn(opening(me, verb, "order", packing, order), verb);
const packing = { data: { number: "7", status: "packing", total: 50 } };

describe("a role", () => {
  it("opens nothing until a permission does", () => {
    expect(may(who(), "see", "posts")).toBe(false);
    const editor = who(...(startingRoles.editor?.permissions ?? []));
    expect(may(editor, "publish", "posts", {})).toBe(true);
    // A new kind of content is closed to everyone but the Owner and Manager.
    expect(may(editor, "see", "order", {})).toBe(false);
    for (const fixed of Object.values(fixedRoles))
      expect(may(who(...fixed.permissions), "delete", "order", {})).toBe(true);
  });

  it("lets someone see what they can change, but not the other way round", () => {
    expect(
      may(
        who({
          can: ["create", "write"],
          tables: ["order"],
          fields: ["all"],
          whose: "any",
          if: true,
        }),
        "see",
        "order",
        {},
      ),
    ).toBe(true);
    expect(
      may(
        who({ can: ["see"], tables: ["order"], fields: ["all"], whose: "any", if: true }),
        "write",
        "order",
        {},
      ),
    ).toBe(false);
    expect(
      may(
        who({
          can: ["see", "create"],
          tables: ["themes"],
          fields: ["all"],
          whose: "any",
          if: true,
        }),
        "publish",
        "themes",
      ),
    ).toBe(false);
    expect(
      may(
        who(
          {
            can: ["see", "create", "delete"],
            tables: ["themes"],
            fields: ["all"],
            whose: "any",
            if: true,
          },
          { can: ["write"], tables: ["themes"], fields: ["published"], whose: "any", if: true },
        ),
        "create",
        "themes",
      ),
    ).toBe(true);
  });

  it("tells their own items from shared ones and everyone else's", () => {
    const own = who({
      can: ["create", "write"],
      tables: ["posts"],
      fields: ["all"],
      whose: "own",
      if: true,
    });
    const shared = who({
      can: ["create", "write"],
      tables: ["posts"],
      fields: ["all"],
      whose: "shared",
      if: true,
    });
    expect(
      [{ by: ["me"] }, { by: ["you"], sharedWith: ["me"] }, { by: ["you"] }].map((i) =>
        may(own, "write", "posts", i),
      ),
    ).toEqual([true, false, false]);
    expect(
      [{ by: ["me"] }, { by: ["you"], sharedWith: ["me"] }, { by: ["you"] }].map((i) =>
        may(shared, "write", "posts", i),
      ),
    ).toEqual([true, true, false]);
    // Without an item, the question is whether it opens every one there is.
    expect(may(own, "write", "posts")).toBe(false);
    expect(about(own, "write", "posts")).toHaveLength(1);
  });

  it("knows what someone in a team made", () => {
    const helper = (whose: DataPermission["whose"]) =>
      who({ can: ["delete"], tables: ["posts"], whose, if: true });
    const by = (...teams: [string, string][]) => ({
      by: ["you"],
      teams: teams.map(([kind, name]) => ({ kind, name })),
    });
    const can = (whose: DataPermission["whose"], record: Facts) =>
      may(helper(whose), "delete", "posts", record);
    expect(can({ team: "News" }, by(["team", "News"]))).toBe(true);
    expect(can({ team: "News" }, by(["region", "News"]))).toBe(false);
    expect(can({ team: "News" }, by())).toBe(false);
    // Not even their own, unless another permission says so.
    expect(can({ team: "News" }, { by: ["me"] })).toBe(false);
    expect(can({ team: { $in: ["News", "Sports"] } }, by(["team", "Sports"]))).toBe(true);
    const both = { team: "News", region: "South" };
    expect(can(both, by(["team", "News"]))).toBe(false);
    expect(can(both, by(["team", "News"], ["region", "South"]))).toBe(true);
  });

  it("only publishes when that's named", () => {
    const writer = (...fields: string[]) =>
      who({ can: ["write"], tables: ["posts"], fields, whose: "any", if: true });
    expect(may(writer("all"), "publish", "posts")).toBe(false);
    expect(may(writer("all", "published"), "publish", "posts")).toBe(true);
    expect(may(writer("published"), "publish", "posts")).toBe(true);
    expect(may(writer("published"), "write", "posts")).toBe(false);
    expect(fieldsIn(writer("title", "published").permissions, "write")).toEqual(["title"]);
  });

  it("can depend on whether something is live", () => {
    const reader = who({
      can: ["see"],
      tables: ["posts"],
      fields: ["all"],
      whose: "any",
      if: { published: true },
    });
    // It opens what's live, and not the changes waiting in it.
    expect(may(reader, "read", "posts")).toBe(true);
    expect(may(reader, "see", "posts", { published: true })).toBe(false);
    const drafts = who({
      can: ["write"],
      tables: ["posts"],
      fields: ["all"],
      whose: "any",
      if: { published: false },
    });
    expect(may(drafts, "write", "posts", { published: false })).toBe(true);
    expect(may(drafts, "write", "posts", { published: true })).toBe(false);
    expect(may(drafts, "write", "posts", {})).toBe(false);
    expect(may(drafts, "read", "posts")).toBe(false);
  });

  it("opens only items that match, and says no when it can't tell", () => {
    const helper = who({
      can: ["write"],
      tables: ["order"],
      fields: ["published"],
      whose: "any",
      if: { total: { $gte: 0, $lte: 200 } },
    });
    expect(may(helper, "publish", "order", packing, order)).toBe(true);
    expect(may(helper, "publish", "order", { data: { total: 201 } }, order)).toBe(false);
    expect(may(helper, "publish", "order", {}, order)).toBe(false);
    expect(may(helper, "publish", "order", packing)).toBe(false);
  });

  it("doesn't reveal hidden fields to someone who can publish or delete", () => {
    const helper = who(
      { can: ["see"], tables: ["order"], fields: ["number"], whose: "any", if: true },
      { can: ["delete"], tables: ["order"], whose: "any", if: true },
      { can: ["write"], tables: ["order"], fields: ["published"], whose: "any", if: true },
    );
    expect(fields(helper, "see")).toEqual(["number"]);
    expect(fields(helper, "write")).toEqual([]);
  });

  it("only adds up, whatever the order", () => {
    const a: Permission = {
      can: ["see"],
      tables: ["order"],
      fields: ["number"],
      whose: "any",
      if: true,
    };
    const b: Permission = {
      can: ["create", "write"],
      tables: ["order"],
      fields: ["note"],
      whose: "any",
      if: true,
    };
    expect(fields(who(a, b), "see")).toEqual(["number", "note"]);
    expect(fields(who(b, a), "see")).toEqual(["note", "number"]);
    expect(about(who(a, b), "write", "order")).toEqual([b]);
  });
});

describe("if", () => {
  const data = { number: "7", status: "new", total: 10, due: "2026-12-16T01:00:00+02:00" };
  it.each([
    [{ status: "new" }, true],
    [{ status: { $in: ["new", "sent"] } }, true],
    [{ status: { $in: ["sent"] } }, false],
    [{ total: { $gt: 10 } }, false],
    [{ total: { $gt: 5, $lt: 11 } }, true],
    [{ note: { $exists: false } }, true],
    [{ total: { $exists: false } }, false],
    // An unticked box that was never saved is a no.
    [{ paid: false }, true],
    [{ paid: true }, false],
    // The same moment, written in another time zone.
    [{ due: { $lt: "2026-12-15T23:30:00Z" } }, true],
    [{ due: { $gt: "2026-12-15T23:30:00Z" } }, false],
    [{ status: "new", total: 11 }, false],
    [{ missing: { $exists: false } }, false],
    [{ total: {} }, false],
    [{ total: { near: 10 } as never }, false],
  ])("%j", (where, expected) => {
    expect(matches(where, data, order)).toBe(expected);
  });
});

describe("saving a role", () => {
  it("accepts every role a site starts with", () => {
    for (const r of Object.values(startingRoles))
      for (const s of r.permissions)
        expect([r.name, problem(s, { types, teams: [{ kind: "team", name: "News" }] })]).toEqual([
          r.name,
          null,
        ]);
  });

  it("keeps a permission exactly as it was written", () => {
    const s: Permission = {
      can: ["see"],
      tables: ["order"],
      fields: ["all"],
      whose: "any",
      if: { total: { $gte: 0, $lte: 200 }, note: { $exists: false } },
    };
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });

  it.each<[Permission, RegExp]>([
    [
      { can: ["see", "write"], tables: ["all"], fields: ["all"], whose: "any", if: true },
      /Owner and Manager/,
    ],
    [
      { can: ["see"], tables: ["toString"], fields: ["all"], whose: "any", if: true },
      /no table called toString/,
    ],
    [
      { can: ["publish"], tables: ["posts"], whose: "any", if: true } as never,
      /nobody can “publish”/,
    ],
    [
      { can: ["write"], tables: ["html"], fields: ["all"], whose: "any", if: true },
      /Owner and Manager/,
    ],
    [{ can: ["share"], tables: ["images"], whose: "any", if: true }, /opened to “share”/],
    [
      { can: ["write"], tables: ["themes"], fields: ["all"], whose: "any", if: true },
      /opened to “write”/,
    ],
    [
      { can: ["see"], tables: ["order"], fields: ["published"], whose: "any", if: true },
      /needs “write” too/,
    ],
    [
      {
        can: ["write"],
        tables: ["order"],
        fields: ["published"],
        whose: "any",
        if: { published: false },
      },
      /before and after/,
    ],
    [
      {
        can: ["see"],
        tables: ["order"],
        fields: ["all"],
        whose: "any",
        if: { published: "no" },
      },
      /yes or no/,
    ],
    [{ can: ["see"], tables: ["order"], whose: "any", if: true } as never, /which fields/],
    [
      { can: ["delete"], tables: ["order"], fields: ["all"], whose: "any", if: true } as never,
      /only seeing and writing/,
    ],
    [{ can: ["delete"], tables: ["order"], if: true } as never, /whose records/],
    [{ can: ["delete"], tables: ["order"], whose: {}, if: true }, /whose records/],
    [{ can: ["delete"], tables: ["order"], whose: "any" } as never, /say when/],
    [{ can: ["delete"], tables: ["order"], whose: "any", if: {} }, /say when/],
    [
      { can: ["delete"], tables: ["order"], whose: { team: "Sports" }, if: true },
      /no team called Sports/,
    ],
    [
      { can: ["delete"], tables: ["order"], whose: { region: "News" }, if: true },
      /no region called News/,
    ],
    [{ can: ["delete"], tables: ["order"], whose: { team: { $in: [] } }, if: true }, /which team/],
    [
      { can: ["see", "write"], tables: ["people"], fields: ["all"], whose: "any", if: true },
      /Owner and Manager/,
    ],
    [
      { can: ["see"], tables: ["branding"], fields: ["all"], whose: "any", if: true },
      /Owner and Manager/,
    ],
    [{ can: ["see"], tables: ["images"], fields: ["all"], whose: "own", if: true }, /as a whole/],
    [{ can: [], tables: ["posts"], whose: "any", if: true }, /something to do/],
    [{ can: ["see"], tables: ["order"], fields: [], whose: "any", if: true }, /which fields/],
    [
      { can: ["see"], tables: ["order"], fields: ["secret"], whose: "any", if: true },
      /no field called secret/,
    ],
    [
      { can: ["see"], tables: ["order"], fields: ["all"], whose: "anyone" as never, if: true },
      /whose records/,
    ],
    [
      { can: ["see"], tables: ["order"], fields: ["all"], whose: "any", if: { status: "lost" } },
      /fits the field/,
    ],
    [
      {
        can: ["see"],
        tables: ["order"],
        fields: ["all"],
        whose: "any",
        if: { status: { $gt: "a" } },
      },
      /compared that way/,
    ],
    [
      {
        can: ["see"],
        tables: ["order"],
        fields: ["all"],
        whose: "any",
        if: { total: { $gte: "1" } },
      },
      /fits the field/,
    ],
    [
      {
        can: ["see"],
        tables: ["order"],
        fields: ["all"],
        whose: "any",
        if: { total: { $ne: 1 } } as never,
      },
      /compared that way/,
    ],
    [
      { can: ["see"], tables: ["order"], fields: ["all"], whose: "any", if: { total: {} } },
      /needs a value/,
    ],
    [
      { can: ["delete"], tables: ["order"], whose: "any", if: true, except: "me" } as never,
      /no part called except/,
    ],
  ])("refuses %j", (s, why) => {
    expect(problem(s, { types, teams: [{ kind: "team", name: "News" }] })).toMatch(why);
  });
});

describe("one permission inside another", () => {
  const base = {
    can: ["see"],
    tables: ["posts"],
    fields: ["all"],
    whose: "any",
    if: true,
  } as const;
  it.each<[Permission, Permission, boolean]>([
    [{ ...base, if: { title: "A" } }, base, true],
    [base, { ...base, if: { title: "A" } }, false],
    [{ ...base, whose: "own" }, { ...base, whose: "shared" }, true],
    [{ ...base, whose: "shared" }, { ...base, whose: "own" }, false],
    [{ ...base, whose: { team: "News" } }, base, true],
    [{ ...base, whose: "own" }, { ...base, whose: { team: "News" } }, false],
    [base, { ...base, can: ["write"] }, true],
    [{ ...base, can: ["write"] }, base, false],
    [{ ...base, fields: ["title"] }, base, true],
    [{ ...base, can: ["write"], fields: ["published"] }, { ...base, can: ["write"] }, false],
    [{ ...base, can: ["delete"], fields: undefined as never }, base, false],
  ])("%j in %j", (p, other, expected) => {
    expect(within(p, other)).toBe(expected);
  });
});
