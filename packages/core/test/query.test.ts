import { ask, type Bound, bind, increment, schemaOf, singleOf } from "@contentflurry/query";
import { onlyValues } from "@contentflurry/query/compare";
import { beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../src/data/database.ts";
import {
  boolean,
  json,
  number,
  oneOf,
  queue,
  settings,
  table,
  text,
  time,
} from "../src/query/table.ts";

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
      device: oneOf("Mac", "Phone").default("Mac"),
      seenAt: time(),
      endsAt: time().optional(),
      times: number().default(0),
      trusted: boolean().default(false),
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
    columns: { color: text(), dark: boolean().default(false), problem: text().optional() },
  }),
  letters: queue({ about, restore, retry: [60, 600], days: 3, columns: { who: text() } }),
  calls: queue({ about, restore, retry: [60], days: 3, keepDone: true, columns: { who: text() } }),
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
  it("gives the same answers when a question is asked again, also while going through the same one row by row", () => {
    const seen: string[] = [];
    for (const visit of db.visits.find({ person: "ann" }).each()) {
      const again = db.visits.find({ person: "ann" });
      seen.push(`${visit.id}:${ids(again.all())}:${again.count()}`);
      for (const inner of again.each()) if (inner.id === visit.id) seen.push("found");
    }
    expect(seen).toEqual([
      "v1:v1 v3 v5:3",
      "found",
      "v3:v1 v3 v5:3",
      "found",
      "v5:v1 v3 v5:3",
      "found",
    ]);
    db.visits.find({ id: "v1" }).set({ times: increment(1) });
    expect(db.visits.find({ id: "v1" }).first()?.times).toBe(2);
  });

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
    expect(found({ times: { $gt: 3 } })).toBe("v4 v5");
    expect(found({ seenAt: { $lt: day(3) } })).toBe("v1 v2");
    expect(found({ times: { $gte: 2, $lte: 3 } })).toBe("v2 v3");
    expect(found({ times: { $gte: 4 } })).toBe("v4 v5");
    expect(found({ times: { $lte: 2 } })).toBe("v1 v2");
    expect(found({ id: { $in: ["v1", "v4", "x"] } })).toBe("v1 v4");
    expect(found({ id: { $in: [] } })).toBe("");
    expect(found({ person: { $ne: "bo" }, times: { $lt: 5 } })).toBe("v1 v3");
    expect(found({ endsAt: { $exists: true } })).toBe("v5");
    expect(db.visits.find({ endsAt: { $exists: false } }).count()).toBe(4);
    // Something empty isn't that value either.
    expect(db.visits.find({ endsAt: { $ne: day(9) } }).count()).toBe(4);
  });

  it("finds rows where either is true", () => {
    expect(ids(db.visits.find({ id: "v2" }, { person: "ann", times: { $gt: 3 } }).all())).toBe(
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
    expect(db.visits.find({ person: "bo" }).set({ times: increment(10), endsAt: day(9) })).toBe(2);
    expect(db.visits.find({ id: "v4" }).first()).toMatchObject({ times: 14, endsAt: day(9) });
    expect(db.visits.find({ id: "v4" }).set({ endsAt: null, person: undefined } as never)).toBe(1);
    expect(db.visits.find({ id: "v4" }).first()).toMatchObject({ person: "bo", endsAt: null });
    expect(db.visits.find({ seenAt: { $lt: day(3) } }).remove()).toBe(2);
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
    for (const sent of ['{"over":""}', '["ann"]', "{}"])
      expect(() => db.visits.find({ person: JSON.parse(sent) })).toThrow(/can't be object/);
    for (const sent of ['{"$ne":""}', '{"a":[{"b":{"$exists":true}}]}'])
      expect(() => onlyValues(JSON.parse(sent))).toThrow(/start with \$/);
    expect(onlyValues({ person: "$ann", tags: ["a", null] })).toBeTruthy();
    // One that isn't known, or has nothing in it, finds nothing by accident.
    expect(() => db.visits.find({ person: { $regex: "." } } as never)).toThrow(
      /\$regex isn't a way/,
    );
    expect(() => db.visits.find({ person: { $gt: undefined } } as never)).toThrow(
      /nothing to compare/,
    );
    expect(() => db.visits.find({ person: { $constructor: 1 } } as never)).toThrow(/isn't a way/);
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
  db.visits.find({ person: { $gt: 5 } });
  // @ts-expect-error a needed column is missing
  db.visits.add({ id: "v9" });
  // @ts-expect-error only numbers can be added to
  db.visits.every().set({ person: increment(1) });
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

  it("are asked with get and set, which saves them the first time and changes them after", () => {
    const look = singleOf(db.look);
    expect(look.get()).toBeNull();
    look.set({ color: "red" });
    expect(look.get()).toEqual({ color: "red", dark: false, problem: null });
    look.set({ dark: true });
    expect(look.get()).toEqual({ color: "red", dark: true, problem: null });
  });

  it("forget what isn't named when they're saved again", () => {
    db.look.save({ color: "red", dark: true, problem: "too bright" });
    db.look.save({ color: "green" });
    expect(db.look.get()).toEqual({ color: "green", dark: false, problem: null });
  });
});

describe("waiting lists", () => {
  let now = day(1);
  const later = (seconds: number) => {
    now = new Date(Date.parse(now) + seconds * 1000).toISOString();
  };
  const take = () => db.letters.take(now)?.who ?? null;
  beforeEach(() => {
    now = day(1);
  });

  it("give what's due, oldest first, to one at a time", () => {
    db.letters.wait(now, { who: "ann" });
    db.letters.wait(now, { who: "bo" });
    db.letters.wait(now, { who: "later", nextAt: day(2) });
    expect([take(), take(), take()]).toEqual(["ann", "bo", null]);
    now = day(2);
    expect(db.letters.take(now, { who: "later" })).toMatchObject({ who: "later", tries: 1 });
  });

  it("give it again when nobody said how it went", () => {
    const id = db.letters.wait(now, { who: "ann" });
    db.letters.take(now);
    later(119);
    expect(take()).toBeNull();
    later(1);
    expect(db.letters.take(now)).toMatchObject({ id, tries: 2 });
  });

  it("wait longer after each failure, then give up", () => {
    const id = db.letters.wait(now, { who: "ann" });
    for (const wait of [60, 600]) {
      db.letters.take(now);
      const next = db.letters.failed(now, id, "no answer") ?? "";
      const waited = (Date.parse(next) - Date.parse(now)) / 1000;
      expect(waited).toBeGreaterThanOrEqual(wait);
      expect(waited).toBeLessThanOrEqual(wait * 1.1);
      later(wait * 1.1);
    }
    db.letters.take(now);
    expect(db.letters.failed(now, id, "no answer")).toBeNull();
    expect(db.letters.stuck().all()).toMatchObject([{ id, tries: 3, problem: "no answer" }]);
    expect(db.letters.again(now, { id })).toBe(1);
    expect(db.letters.take(now)).toMatchObject({ id, tries: 1, problem: null });
  });

  it("listen to how long the other side asks to wait, and to a final no", () => {
    const [slow, no] = [db.letters.wait(now, { who: "slow" }), db.letters.wait(now, { who: "no" })];
    db.letters.take(now);
    db.letters.take(now);
    expect(db.letters.failed(now, slow, "busy", { after: 3600 })).toBe(
      new Date(Date.parse(now) + 3_600_000).toISOString(),
    );
    expect(db.letters.failed(now, no, "gone", { final: true })).toBeNull();
  });

  it("don't bring back what was stopped while it was on its way", () => {
    const id = db.letters.wait(now, { who: "ann" });
    db.letters.take(now);
    expect(db.letters.stop({ who: "ann" }, "paused")).toBe(1);
    expect(db.letters.failed(now, id, "no answer")).toBeNull();
  });

  it("forget what's finished, or keep it for a while when asked", () => {
    const [letter, call] = [
      db.letters.wait(now, { who: "ann" }),
      db.calls.wait(now, { who: "ann" }),
    ];
    db.letters.done(now, letter);
    db.calls.done(now, call);
    expect(db.letters.count()).toBe(0);
    expect(db.calls.all()).toMatchObject([{ doneAt: now, nextAt: null }]);
    expect(db.calls.stuck().any()).toBe(false);
    now = day(4);
    expect(db.calls.tidy(now)).toBe(0);
    later(1);
    expect(db.calls.tidy(now)).toBe(1);
  });
});
