import { type Facts, type Fields, may, type Operation } from "@contentflurry/authorization";
import type { Records } from "@contentflurry/query";
import { expect, it } from "vitest";
import { asking, type Checks, columnsOf } from "../src/index.ts";

const notes = {
  whose: "owner",
  fields: { owner: { kind: "text", required: true }, text: { kind: "text" } },
};
type Note = Record<string, unknown>;

// Ann may see and change the text of her own notes, and nobody else's.
const ann = {
  id: "ann",
  permissions: [
    {
      can: ["see", "write"],
      tables: ["notes"],
      fields: ["text"],
      whose: "own",
      if: true,
    },
  ] as const,
};
type Asker = typeof ann;
const checks: Checks<Asker> = {
  holds: (a, op, on, record) => may(a, op, on, record),
  fields: (_a, _op, _on, _record: Facts): Fields => ["text"],
  confirm: () => {},
  refused: (a, op: Operation, on) => new Error(`${a.id} may not ${op} ${on}`),
  opens: (a, _op, _on, whose) => (whose ? [{ [whose]: a.id }] : []),
};

/** Records kept in a list, which is all a test needs. */
function listOf(rows: Note[]): Records<Note> {
  const fits =
    (query: Note | readonly Note[] = {}) =>
    (row: Note): boolean =>
      Array.isArray(query)
        ? query.some((one) => fits(one)(row))
        : Object.entries(query).every(([key, value]) => row[key] === value);
  return {
    find: ({ query, limit, skip = 0 } = {}) =>
      rows.filter(fits(query)).slice(skip, limit === undefined ? undefined : skip + limit),
    get: (query) => rows.find(fits(query)) ?? null,
    create: (row) => void rows.push(row),
    update: (query, change) =>
      rows.filter(fits(query)).map((row) => Object.assign(row, change)).length,
    remove: (query) => {
      const kept = rows.filter((row) => !fits(query)(row));
      const gone = rows.length - kept.length;
      rows.splice(0, rows.length, ...kept);
      return gone;
    },
    count: (query) => rows.filter(fits(query)).length,
    search: () => [],
  };
}

function notesOf() {
  const rows = listOf([
    { id: "1", owner: "ann", text: "Mine" },
    { id: "2", owner: "bo", text: "His" },
  ]);
  return asking(checks, ann, "notes", notes, rows);
}

it("makes a column for each field, and an id", () => {
  expect(Object.keys(columnsOf(notes))).toEqual(["id", "owner", "text"]);
});

it("keeps several of anything as a list, and text a page is written in as what it holds", () => {
  const kinds = columnsOf({
    fields: {
      tags: { kind: "reference", many: true },
      picture: { kind: "media" },
      body: { kind: "richText" },
    },
  });
  expect(Object.fromEntries(Object.entries(kinds).map(([k, c]) => [k, c.kind]))).toEqual({
    id: "TEXT",
    tags: "TEXT",
    picture: "TEXT",
    body: "TEXT",
  });
  expect(kinds.tags?.save(["a", "b"] as never)).toBe('["a","b"]');
  expect(() => columnsOf({ fields: { place: { kind: "map" } } })).toThrow(/can't be a map field/);
});

it("fills a page with what the asker may read, when the conditions opened more", () => {
  const rows = listOf([
    { id: "1", owner: "bo", text: "His" },
    { id: "2", owner: "ann", text: "Mine" },
    { id: "3", owner: "ann", text: "Also mine" },
  ]);
  // Conditions the database can't say open everything, and each record is checked again.
  const broad = { ...checks, opens: () => "all" as const };
  const mine = asking(broad, ann, "notes", notes, rows);
  expect(mine.find({ limit: 1 })).toEqual([{ id: "2", text: "Mine" }]);
  expect(mine.find({ limit: 1, skip: 1 })).toEqual([{ id: "3", text: "Also mine" }]);
  const always = asking(broad, ann, "notes", { ...notes, always: ["owner"] }, rows);
  expect(always.find({ limit: 1 })).toEqual([{ id: "2", owner: "ann", text: "Mine" }]);
});

it("finds only what the asker's permissions open, with only the fields they open", () => {
  expect(notesOf().find()).toEqual([{ id: "1", text: "Mine" }]);
});

it("refuses someone else's records, and a change to a field that isn't open", () => {
  const asAnn = notesOf();
  expect(() => asAnn.find({ query: { owner: "bo" } })).toThrow("may not read notes");
  asAnn.update({ id: "1" }, { text: "Changed" });
  expect(asAnn.get({ id: "1" })).toEqual({ id: "1", text: "Changed" });
  expect(() => asAnn.update({ id: "1" }, { owner: "bo" })).toThrow("may not write notes");
});

it("counts only what the asker's permissions open", () => {
  expect(notesOf().count()).toBe(1);
});

it("changes and removes only the records it checked, whatever the query", () => {
  const asAnn = notesOf();
  // Bo's note fits the query, but isn't hers, so nothing reaches it.
  expect(asAnn.update({ id: "2" }, { text: "Changed" })).toBe(0);
  expect(asAnn.update({}, { text: "Both?" })).toBe(1);
  expect(asAnn.find()).toEqual([{ id: "1", text: "Both?" }]);
});

it("saves nothing the collection doesn't keep, checking what a change would make", () => {
  const rows = listOf([{ id: "1", owner: "ann", text: "Mine" }]);
  const seen: [Note, Note | null][] = [];
  const short = {
    ...notes,
    check(row: Note, before: Note | null) {
      seen.push([{ ...row }, before && { ...before }]);
      if (String(row.text).length > 10) throw new Error("A note is 10 letters at most.");
    },
  };
  const asAnn = asking(checks, ann, "notes", short, rows);
  expect(() => asAnn.update({ id: "1" }, { text: "Far too long" })).toThrow("10 letters");
  expect(asAnn.get({ id: "1" })).toEqual({ id: "1", text: "Mine" });
  asAnn.update({ id: "1" }, { text: "Short" });
  expect(seen.at(-1)).toEqual([
    { id: "1", owner: "ann", text: "Short" },
    { id: "1", owner: "ann", text: "Mine" },
  ]);
  // Someone who may not change it is refused first, before anything is checked.
  const before = seen.length;
  expect(() => asAnn.update({ id: "1" }, { owner: "bo" })).toThrow("may not write notes");
  expect(seen).toHaveLength(before);
});
