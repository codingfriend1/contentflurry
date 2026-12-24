import { matches } from "@contentflurry/authorization";
import { f, type } from "@contentflurry/schema";
import { expect, it } from "vitest";
import { builtInTypes } from "../src/content/built-in-types.ts";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };

// Every field that can be asked about, with the ways a record can leave it: missing, empty, or set.
const plant = type.collection({
  route: "/plants/:slug",
  fields: {
    title: f.text({ required: true }),
    slug: f.slug({ required: true, unique: true }),
    featured: f.boolean({ indexed: true }),
    height: f.number({ indexed: true }),
    sown: f.datetime({ indexed: true }),
    colour: f.text({ indexed: true }),
    season: f.choice(["spring", "summer", "autumn"], { indexed: true }),
    soils: f.choice(["clay", "sand", "loam"], { many: true, indexed: true }),
  },
});
const records: Record<string, unknown>[] = [
  {},
  { featured: true, height: 0, sown: "2026-03-01T09:00:00Z", colour: "", soils: [] },
  {
    featured: false,
    height: 30,
    sown: "2026-03-01T10:30:00+02:00",
    colour: "red",
    season: "spring",
  },
  { height: -5, sown: "2026-02-28T23:00:00-05:00", colour: "blue", soils: ["clay", "loam"] },
  { featured: true, height: 120, colour: "red", season: "autumn", soils: ["sand"] },
];
// What a permission's `if` can say, asked as a query too.
const asked: Record<string, unknown>[] = [
  { featured: false },
  { featured: true },
  { height: 0 },
  { height: { $gt: 0 } },
  { height: { $lte: 30 } },
  { height: { $in: [0, 120] } },
  { height: { $exists: true } },
  { height: { $exists: false } },
  { sown: { $gt: "2026-03-01T08:00:00Z" } },
  { sown: { $lt: "2026-03-01T05:00:00+01:00" } },
  { sown: { $exists: false } },
  { colour: "red" },
  { colour: { $in: ["blue", "red"] } },
  { colour: { $exists: true } },
  { colour: { $exists: false } },
  { season: "spring" },
  { season: { $exists: false } },
  { soils: "clay" },
  { soils: { $in: ["sand", "loam"] } },
  { soils: { $exists: true } },
  { soils: { $exists: false } },
];

it("finds exactly what a permission with the same words opens", () => {
  const types = { ...builtInTypes, plants: plant };
  const broker = new Broker({ db: openDatabase(":memory:"), types, confirmChanges: false });
  records.forEach((data, i) => {
    const { id } = broker.createDraft(owner, "plants", { title: `P${i}`, slug: `p${i}`, ...data });
    broker.publish(owner, id);
  });
  const all = broker.find(owner, "plants", {});
  expect(all).toHaveLength(records.length);
  for (const query of asked) {
    const listed = broker.find(owner, "plants", { query: query as never }).map((d) => d.slug);
    const opened = all.filter((d) => matches(query as never, d.data, plant)).map((d) => d.slug);
    expect(listed.sort(), JSON.stringify(query)).toEqual(opened.sort());
  }
});

it("opens what a linked item allows, as that item is live, in lists and one at a time", () => {
  const types = {
    ...builtInTypes,
    books: type.collection({ drafts: true, fields: { title: f.text(), open: f.boolean() } }),
    chapters: type.collection({
      drafts: true,
      fields: { title: f.text(), book: f.reference("books") },
    }),
  };
  const broker = new Broker({ db: openDatabase(":memory:"), types, confirmChanges: false });
  broker.principal(owner);
  const book = (title: string, open: boolean) => {
    const { id } = broker.createDraft(owner, "books", { title, open });
    broker.publish(owner, id);
    return id;
  };
  const [open, closed] = [book("Open", true), book("Closed", false)];
  const chapters = [open, closed, open].map((id, i) => {
    const doc = broker.createDraft(owner, "chapters", { title: `C${i}`, book: id });
    broker.publish(owner, doc.id);
    return doc.id;
  });
  const role = broker.roles.create(owner, {
    name: "Readers",
    permissions: [
      {
        can: ["see"],
        tables: ["chapters"],
        fields: ["all"],
        whose: "any",
        if: { "book.open": true },
      },
    ],
  }).id;
  const token = broker.invites.create(owner, { name: "Reader", roles: [role] });
  const reader = broker.principal(broker.invites.accept(token, { name: "Reader" }).principal);
  const seen = () => broker.find(reader, "chapters", { drafts: true }).map((d) => d.data.title);

  expect(seen().sort()).toEqual(["C0", "C2"]);
  expect(chapters.map((id) => broker.may(reader, "see", { id }))).toEqual([true, false, true]);
  // A change to the book that isn't live yet opens nothing.
  const base = broker.get(owner, closed, { drafts: true })?.versionId ?? "";
  broker.updateDraft(owner, closed, { open: true }, { baseVersionId: base });
  expect(seen().sort()).toEqual(["C0", "C2"]);
  expect(broker.may(reader, "see", { id: chapters[1] ?? "" })).toBe(false);
  broker.publish(owner, closed);
  expect(seen().sort()).toEqual(["C0", "C1", "C2"]);
  expect(broker.may(reader, "see", { id: chapters[1] ?? "" })).toBe(true);
});
