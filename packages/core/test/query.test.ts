import { beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../src/data/database.ts";
import {
  atLeast,
  atMost,
  between,
  empty,
  filled,
  not,
  oneOf,
  over,
  under,
} from "../src/query/compare.ts";
import { ask, type Bound, bind, plus, schemaOf } from "../src/query/query.ts";
import { choice, json, number, settings, table, text, time, yesNo } from "../src/query/table.ts";

const about = "nothing";
const restore = "never";
const tables = {
  visits: table({
    about,
    restore,
    index: ["person", ["person", "seenAt"]],
    columns: {
      id: text().key(),
      person: text(),
      device: choice("Mac", "Phone").default("Mac"),
      seenAt: time(),
      endsAt: time().optional(),
      times: number().default(0),
      trusted: yesNo().default(false),
      tags: json<string[]>().default([]),
    },
  }),
  likes: table({
    about,
    restore,
    columns: { person: text().key(), thing: text().key(), note: text().default("it's good") },
  }),
  look: settings({
    about,
    restore,
    columns: { color: text(), dark: yesNo().default(false), problem: text().optional() },
  }),
  parts: table({ about, restore, columns: { id: text().key(), visit: text().partOf("visits") } }),
};
const day = (n: number) => new Date(Date.UTC(2026, 0, n)).toISOString();

let db: Bound<typeof tables>;
let sqlite: Database;
beforeEach(() => {
  sqlite = openDatabase(":memory:");
  sqlite.exec(schemaOf(tables));
  db = bind(sqlite, tables);
  for (let i = 1; i <= 5; i++)
    db.visits.add({ id: `v${i}`, person: i % 2 ? "ann" : "bo", seenAt: day(i), times: i });
});
const ids = (rows: { id: string }[]) => rows.map((r) => r.id).join(" ");

describe("finding", () => {
  it("gives rows as they were described, with what was left out filled in", () => {
    db.visits.find({ id: "v1" }).set({ tags: ["a", "b"], trusted: true });
    expect(db.visits.find({ id: "v1" }).first()).toEqual({
      id: "v1",
      person: "ann",
      device: "Mac",
      seenAt: day(1),
      endsAt: null,
      times: 1,
      trusted: true,
      tags: ["a", "b"],
    });
    expect(db.visits.find({ id: "nobody" }).first()).toBeNull();
    db.likes.add({ person: "ann", thing: "tea" });
    expect(db.likes.find({ person: "ann" }).first()?.note).toBe("it's good");
  });

  it("sorts, limits and skips", () => {
    expect(ids(db.visits.find({ person: "ann" }).newest("seenAt").limit(2).all())).toBe("v5 v3");
    expect(ids(db.visits.oldest("seenAt").limit(2, 1).all())).toBe("v2 v3");
    // Added later comes first among equals.
    expect(ids(db.visits.newest("device").all())).toBe("v5 v4 v3 v2 v1");
    expect(() => db.visits.newest("seenAt").limit(1.5)).toThrow(/number of rows/);
  });

  it("compares", () => {
    const found = (where: Parameters<typeof db.visits.find>[0]) => ids(db.visits.find(where).all());
    db.visits.find({ id: "v5" }).set({ endsAt: day(9) });
    expect(found({ times: over(3) })).toBe("v4 v5");
    expect(found({ seenAt: under(day(3)) })).toBe("v1 v2");
    expect(found({ times: between(2, 3) })).toBe("v2 v3");
    expect(found({ times: atLeast(4) })).toBe("v4 v5");
    expect(found({ times: atMost(2) })).toBe("v1 v2");
    expect(found({ id: oneOf(["v1", "v4", "x"]) })).toBe("v1 v4");
    expect(found({ id: oneOf([]) })).toBe("");
    expect(found({ person: not("bo"), times: under(5) })).toBe("v1 v3");
    expect(found({ endsAt: filled })).toBe("v5");
    expect(db.visits.find({ endsAt: empty }).count()).toBe(4);
    // Something empty isn't that value either.
    expect(db.visits.find({ endsAt: not(day(9)) }).count()).toBe(4);
  });

  it("finds rows where either is true", () => {
    expect(ids(db.visits.find({ id: "v2" }, { person: "ann", times: over(3) }).all())).toBe(
      "v2 v5",
    );
  });

  it("counts, and says whether there are any", () => {
    expect(db.visits.count()).toBe(5);
    expect(db.visits.find({ person: "ann" }).any()).toBe(true);
    expect(db.visits.find({ person: "cy" }).any()).toBe(false);
  });

  it("reads only some columns", () => {
    expect(db.visits.find({ id: "v1" }).only("person", "trusted").first()).toEqual({
      person: "ann",
      trusted: false,
    });
  });

  it("answers a question in SQL, with names as code writes them", () => {
    const rows = ask(sqlite)<{ seenAt: string }>("SELECT seen_at FROM visits WHERE id = ?", "v2");
    expect(rows).toEqual([{ seenAt: day(2) }]);
  });

  it("keeps a query as it was when it's continued", () => {
    const ann = db.visits.find({ person: "ann" });
    ann.newest("seenAt").limit(1);
    expect(ids(ann.all())).toBe("v1 v3 v5");
  });
});

describe("changing", () => {
  it("changes and removes only what it found, and says how many", () => {
    expect(db.visits.find({ person: "bo" }).set({ times: plus(10), endsAt: day(9) })).toBe(2);
    expect(db.visits.find({ id: "v4" }).first()).toMatchObject({ times: 14, endsAt: day(9) });
    expect(db.visits.find({ id: "v4" }).set({ endsAt: null, person: undefined } as never)).toBe(1);
    expect(db.visits.find({ id: "v4" }).first()).toMatchObject({ person: "bo", endsAt: null });
    expect(db.visits.find({ seenAt: under(day(3)) }).remove()).toBe(2);
    expect(db.visits.count()).toBe(3);
    expect(db.visits.every().remove()).toBe(3);
  });

  it("needs to know which rows", () => {
    expect(() => db.visits.remove()).toThrow("Say which rows of visits to remove, or every().");
    expect(() => db.visits.newest("seenAt").set({ times: 0 })).toThrow(/which rows/);
    expect(() => db.visits.find({})).toThrow(/use every/);
    expect(() => db.visits.find({ person: "ann" }).limit(1).remove()).toThrow(/limit/);
  });

  it("adds once, or puts a row in the place of the one with the same key", () => {
    expect(() => db.visits.add({ id: "v1", person: "x", seenAt: day(1) })).toThrow(/UNIQUE/);
    expect(db.likes.addOnce({ person: "ann", thing: "tea", note: "hot" })).toBe(true);
    expect(db.likes.addOnce({ person: "ann", thing: "tea", note: "cold" })).toBe(false);
    db.likes.put({ person: "ann", thing: "tea", note: "iced" });
    db.likes.put({ person: "ann", thing: "cake" });
    // What's left out stays.
    db.likes.put({ person: "ann", thing: "tea" });
    expect(db.likes.oldest("thing").all()).toEqual([
      { person: "ann", thing: "cake", note: "it's good" },
      { person: "ann", thing: "tea", note: "iced" },
    ]);
  });

  it("removes parts with what they belong to", () => {
    db.parts.add({ id: "p", visit: "v1" });
    db.visits.find({ id: "v1" }).remove();
    expect(db.parts.count()).toBe(0);
  });
});

describe("what comes from outside", () => {
  it("is only ever a value", () => {
    expect(db.visits.find({ person: "ann' OR '1'='1" }).count()).toBe(0);
    expect(() => db.visits.find({ "id = id OR id": "x" } as never)).toThrow(/no column/);
    expect(() => db.visits.only("constructor" as never)).toThrow(/no column/);
  });

  it("can't bring a comparison of its own", () => {
    for (const sent of ['{"over":""}', '{"empty":false}', '["ann"]'])
      expect(() => db.visits.find({ person: JSON.parse(sent) })).toThrow(/can't be object/);
    expect(() => db.visits.find({ person: undefined } as never)).toThrow(/Say what visits.person/);
    expect(() => db.visits.find({ person: null } as never)).toThrow(/Say what/);
    expect(() => db.visits.find({ times: "1" } as never)).toThrow(/can't be string/);
    expect(() => db.visits.find({ trusted: "yes" } as never)).toThrow(/can't be string/);
  });

  it("has to fit the column when it's saved", () => {
    const row = { id: "v9", person: "ann", seenAt: day(1) };
    expect(() => db.visits.add({ ...row, person: null } as never)).toThrow(/can't be empty/);
    expect(() => db.visits.add({ ...row, device: "Toaster" } as never)).toThrow(/CHECK/);
  });
});

/** Never run: what TypeScript underlines. */
export function mistakes() {
  // @ts-expect-error there's no such column
  db.visits.find({ nope: 1 });
  // @ts-expect-error a number where text belongs
  db.visits.find({ person: over(5) });
  // @ts-expect-error a needed column is missing
  db.visits.add({ id: "v9" });
  // @ts-expect-error only numbers can be added to
  db.visits.every().set({ person: plus(1) });
  // @ts-expect-error it wasn't read
  db.visits.only("id").first()?.person;
  // @ts-expect-error an index on a column that isn't there
  table({ about, restore, index: ["nope"], columns: { id: text().key() } });
}

describe("settings", () => {
  it("are there once, or not at all", () => {
    expect(db.look.get()).toBeNull();
    db.look.set({ color: "red" });
    expect(db.look.get()).toBeNull();
    db.look.save({ color: "red", dark: true, problem: "too bright" });
    db.look.set({ color: "blue" });
    expect(db.look.get()).toEqual({ color: "blue", dark: true, problem: "too bright" });
    db.look.remove();
    expect(db.look.get()).toBeNull();
  });

  it("forget what isn't named when they're saved again", () => {
    db.look.save({ color: "red", dark: true, problem: "too bright" });
    db.look.save({ color: "green" });
    expect(db.look.get()).toEqual({ color: "green", dark: false, problem: null });
  });
});
