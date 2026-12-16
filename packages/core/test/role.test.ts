import { builtInTypes, f, type } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import {
  about,
  between,
  empty,
  fields,
  matches,
  may,
  oneOf,
  over,
  problem,
  refused,
  type Sentence,
  under,
  type Who,
} from "../src/access/role.ts";
import { fixedRoles, startingRoles } from "../src/access/starting-roles.ts";

const order = type.collection({
  fields: {
    number: f.text(),
    status: f.enum(["new", "packing", "sent"]),
    total: f.number(),
    note: f.text(),
    due: f.datetime(),
    paid: f.boolean(),
  },
});
const types = { ...builtInTypes, order };
const who = (...sentences: Sentence[]): Who => ({ id: "me", sentences });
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
    // Without an item, the question is whether there could be one.
    expect(may(own, "write", "post")).toBe(true);
  });

  it("opens only items that match, and says no when it can't tell", () => {
    const helper = who({ can: "publish", on: "order", where: { total: between(0, 200) } });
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
    expect(fields(helper, "see", "order", packing, order)).toEqual(["number"]);
    expect(fields(helper, "write", "order", packing, order)).toEqual([]);
  });

  it("looks at an item before and after a change", () => {
    const helper = who({
      can: "write",
      on: "order",
      where: { status: "packing" },
      fields: ["status", "note"],
    });
    const change = (data: Record<string, unknown>) =>
      refused(
        helper,
        "order",
        packing,
        { data: { ...packing.data, ...data } },
        Object.keys(data),
        order,
      );
    expect(change({ note: "Fragile" })).toEqual([]);
    expect(change({ status: "sent" })).toEqual(["status"]);
    expect(change({ note: "Free", total: 0 })).toEqual(["total"]);
  });

  it("keeps Claude within its own role and the person it works for", () => {
    const claude = startingRoles.claude?.sentences ?? [];
    const writer = who(...(startingRoles.writer?.sentences ?? []));
    const helping: Who = { id: "claude", sentences: claude, within: [writer] };
    // Whose an item is gets asked for each of them, so one Claude makes for someone is theirs too.
    expect(may(helping, "write", "post", { by: ["me", "claude"] })).toBe(true);
    expect(may(helping, "write", "post", { by: ["you", "claude"] })).toBe(false);
    expect(may(helping, "write", "page", { by: ["me"] })).toBe(false);
    const own: Who = { ...helping, sentences: [{ can: "write", on: "post", whose: "own" }] };
    expect(may(own, "write", "post", { by: ["me"] })).toBe(false);
    const owner = who(...fixedRoles.owner.sentences);
    expect(may({ ...helping, within: [owner] }, "write", "page", {})).toBe(true);
    expect(may({ ...helping, within: [owner] }, "publish", "post", {})).toBe(false);
  });

  it("only adds up, whatever the order", () => {
    const a: Sentence = { can: "see", on: "order", fields: ["number"] };
    const b: Sentence = { can: "write", on: "order", fields: ["note"] };
    expect(fields(who(a, b), "see", "order", {}, order)).toEqual(["number", "note"]);
    expect(fields(who(b, a), "see", "order", {}, order)).toEqual(["number", "note"]);
    expect(about(who(a, b), "write", "order")).toEqual([b]);
  });
});

describe("where", () => {
  const data = { number: "7", status: "new", total: 10, due: "2026-12-16T01:00:00+02:00" };
  it.each([
    [{ status: "new" }, true],
    [{ status: oneOf("new", "sent") }, true],
    [{ status: oneOf("sent") }, false],
    [{ total: over(10) }, false],
    [{ total: { over: 5, under: 11 } }, true],
    [{ note: empty }, true],
    [{ total: empty }, false],
    // An unticked box that was never saved is a no.
    [{ paid: false }, true],
    [{ paid: true }, false],
    // The same moment, written in another time zone.
    [{ due: under("2026-12-15T23:30:00Z") }, true],
    [{ due: over("2026-12-15T23:30:00Z") }, false],
    [{ status: "new", total: 11 }, false],
    [{ missing: empty }, false],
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
    const s: Sentence = { can: "see", on: "order", where: { total: between(0, 200), note: empty } };
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });

  it.each<[Sentence, RegExp]>([
    [{ can: "manage", on: "everything" }, /Owner and Manager/],
    [{ can: "see", on: "toString" }, /no kind of content called toString/],
    [{ can: "manage", on: "post" }, /can't be opened to “manage”/],
    [{ can: "publish", on: "images" }, /can't be opened to “publish”/],
    [{ can: "see", on: "images", whose: "own" }, /as a whole/],
    [{ can: [], on: "post" }, /something to do/],
    [{ can: "see", on: "order", fields: [] }, /no fields/],
    [{ can: "see", on: "order", fields: ["secret"] }, /no field called secret/],
    [{ can: "see", on: "order", whose: "anyone" as never }, /isn't a way/],
    [{ can: "see", on: "order", where: { status: "lost" } }, /fits the field/],
    [{ can: "see", on: "order", where: { status: over("a") } }, /compared that way/],
    [{ can: "see", on: "order", where: { total: { between: [1] } as never } }, /needs a value/],
    [{ can: "see", on: "order", where: { total: {} } }, /needs a value/],
    [{ can: "see", on: "order", except: "post" } as never, /no part called except/],
  ])("refuses %j", (s, why) => {
    expect(problem(s, types)).toMatch(why);
  });
});
