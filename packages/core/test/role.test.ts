import { builtInTypes, f, type } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import {
  about,
  fieldsIn,
  matches,
  may,
  opening,
  problem,
  type Sentence,
  type Who,
} from "../src/access/role.ts";
import { fixedRoles, startingRoles } from "../src/access/starting-roles.ts";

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
const who = (...sentences: Sentence[]): Who => ({ id: "me", sentences });
const fields = (me: Who, verb: "see" | "write") =>
  fieldsIn(opening(me, verb, "order", packing, order), verb);
const packing = { data: { number: "7", status: "packing", total: 50 } };

describe("a role", () => {
  it("opens nothing until a sentence does", () => {
    expect(may(who(), "see", "post")).toBe(false);
    const editor = who(...(startingRoles.editor?.sentences ?? []));
    expect(may(editor, "publish", "post", {})).toBe(true);
    // A new kind of content is closed to everyone but the Owner and Manager.
    expect(may(editor, "see", "order", {})).toBe(false);
    for (const fixed of Object.values(fixedRoles))
      expect(may(who(...fixed.sentences), "delete", "order", {})).toBe(true);
  });

  it("lets someone see what they can change, but not the other way round", () => {
    expect(may(who({ can: "write", on: "order" }), "see", "order", {})).toBe(true);
    expect(may(who({ can: "see", on: "order" }), "write", "order", {})).toBe(false);
    expect(may(who({ can: "suggest", on: "themes" }), "see", "themes")).toBe(false);
    expect(may(who({ can: "suggest", on: "themes" }), "manage", "themes")).toBe(false);
    expect(may(who({ can: "manage", on: "themes" }), "suggest", "themes")).toBe(true);
  });

  it("tells their own items from shared ones and everyone else's", () => {
    const own = who({ can: "write", on: "post", whose: "own" });
    const shared = who({ can: "write", on: "post", whose: "shared" });
    expect(
      [{ by: ["me"] }, { by: ["you"], sharedWith: ["me"] }, { by: ["you"] }].map((i) =>
        may(own, "write", "post", i),
      ),
    ).toEqual([true, false, false]);
    expect(
      [{ by: ["me"] }, { by: ["you"], sharedWith: ["me"] }, { by: ["you"] }].map((i) =>
        may(shared, "write", "post", i),
      ),
    ).toEqual([true, true, false]);
    // Without an item, the question is whether it opens every one there is.
    expect(may(own, "write", "post")).toBe(false);
    expect(about(own, "write", "post")).toHaveLength(1);
  });

  it("opens only items that match, and says no when it can't tell", () => {
    const helper = who({ can: "publish", on: "order", where: { total: { $gte: 0, $lte: 200 } } });
    expect(may(helper, "publish", "order", packing, order)).toBe(true);
    expect(may(helper, "publish", "order", { data: { total: 201 } }, order)).toBe(false);
    expect(may(helper, "publish", "order", {}, order)).toBe(false);
    expect(may(helper, "publish", "order", packing)).toBe(false);
  });

  it("doesn't reveal hidden fields to someone who can publish or delete", () => {
    const helper = who(
      { can: "see", on: "order", fields: ["number"] },
      { can: ["publish", "delete"], on: "order" },
    );
    expect(fields(helper, "see")).toEqual(["number"]);
    expect(fields(helper, "write")).toEqual([]);
  });

  it("only adds up, whatever the order", () => {
    const a: Sentence = { can: "see", on: "order", fields: ["number"] };
    const b: Sentence = { can: "write", on: "order", fields: ["note"] };
    expect(fields(who(a, b), "see")).toEqual(["number", "note"]);
    expect(fields(who(b, a), "see")).toEqual(["note", "number"]);
    expect(about(who(a, b), "write", "order")).toEqual([b]);
  });
});

describe("where", () => {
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
      for (const s of r.sentences) expect([r.name, problem(s, types)]).toEqual([r.name, null]);
  });

  it("keeps a sentence exactly as it was written", () => {
    const s: Sentence = {
      can: "see",
      on: "order",
      where: { total: { $gte: 0, $lte: 200 }, note: { $exists: false } },
    };
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });

  it.each<[Sentence, RegExp]>([
    [{ can: "manage", on: "everything" }, /Owner and Manager/],
    [{ can: "see", on: "toString" }, /no kind of content called toString/],
    [{ can: "manage", on: "post" }, /can't be opened to “manage”/],
    [{ can: "publish", on: "html" }, /can't be opened to “publish”/],
    [{ can: "manage", on: "people" }, /Owner and Manager/],
    [{ can: "see", on: "site" }, /Owner and Manager/],
    [{ can: "see", on: "images", whose: "own" }, /as a whole/],
    [{ can: [], on: "post" }, /something to do/],
    [{ can: "see", on: "order", fields: [] }, /no fields/],
    [{ can: "see", on: "order", fields: ["secret"] }, /no field called secret/],
    [{ can: "see", on: "order", whose: "anyone" as never }, /isn't a way/],
    [{ can: "see", on: "order", where: { status: "lost" } }, /fits the field/],
    [{ can: "see", on: "order", where: { status: { $gt: "a" } } }, /compared that way/],
    [{ can: "see", on: "order", where: { total: { $gte: "1" } } }, /fits the field/],
    [{ can: "see", on: "order", where: { total: { $ne: 1 } } as never }, /compared that way/],
    [{ can: "see", on: "order", where: { total: {} } }, /needs a value/],
    [{ can: "see", on: "order", except: "post" } as never, /no part called except/],
  ])("refuses %j", (s, why) => {
    expect(problem(s, types)).toMatch(why);
  });
});
