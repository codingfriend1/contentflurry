import { f, type } from "@contentflurry/schema";
import { expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const message = type.collection({
  titleField: "subject",
  fields: { subject: f.text(), email: f.email(), order: f.int() },
});

const site = (db = openDatabase(":memory:"), kinds = { message }) => {
  const broker = new Broker({ db, types: kinds, confirmChanges: false });
  broker.principal(owner);
  return broker;
};
// biome-ignore lint/complexity/useLiteralKeys: the database is protected, and only a test reads it.
const dbOf = (broker: Broker) => broker["db"];

it("keeps a kind that's never published in a table of its own, with a column for each field", () => {
  const broker = site();
  const made = broker.createDraft(owner, "message", {
    subject: "Hi",
    email: "a@example.com",
    order: 2,
  });
  const row = dbOf(broker).ask<Record<string, unknown>>("SELECT * FROM kind_message")[0];
  expect(row).toMatchObject({ id: made.id, subject: "Hi", email: "a@example.com", order: 2 });
  expect(dbOf(broker).documents.find({ id: made.id }).any()).toBe(false);
  expect(broker.find(owner, "message", { drafts: true, sort: { order: 1 } })).toHaveLength(1);
  // None of it waits to go live, so what's live is all of it.
  expect(broker.find(owner, "message")).toHaveLength(1);
  expect(() => broker.history.find(owner, made.id)).toThrow(/never published/);
  expect(() => broker.publish(owner, made.id)).toThrow(/never published/);
});

it("puts an item in the trash, brings it back, and deletes it for good", () => {
  const broker = site();
  const { id } = broker.createDraft(owner, "message", { subject: "Hi" });
  broker.trash.put(owner, id);
  expect(broker.find(owner, "message", { drafts: true })).toEqual([]);
  expect(() => broker.get(owner, id, { drafts: true })).toThrow();
  expect(broker.trash.find(owner)).toMatchObject([
    { id, type: "message", title: "Hi", wasLive: false },
  ]);
  broker.trash.takeOut(owner, id);
  expect(broker.get(owner, id, { drafts: true }).data.subject).toBe("Hi");
  broker.trash.put(owner, id);
  broker.trash.purge(owner, [id]);
  expect(broker.trash.find(owner)).toEqual([]);
  expect(dbOf(broker).ask("SELECT * FROM kind_message")).toEqual([]);
});

it("empties the trash of what's been there for its days", () => {
  let now = new Date("2027-01-01T00:00:00Z");
  const broker = new Broker({
    db: openDatabase(":memory:"),
    types: { message },
    confirmChanges: false,
    clock: () => now,
  });
  broker.principal(owner);
  const { id } = broker.createDraft(owner, "message", { subject: "Hi" });
  broker.trash.put(owner, id);
  expect(broker.trash.prune()).toBe(0);
  now = new Date("2027-02-15T00:00:00Z");
  expect(broker.trash.prune()).toBe(1);
  expect(broker.trash.find(owner)).toEqual([]);
});

it("moves what was kept as documents into the table, the trash too, and back when it's published", () => {
  const db = openDatabase(":memory:");
  const before = site(db, { message: { ...message, drafts: true } });
  const kept = before.createDraft(owner, "message", { subject: "Kept" });
  before.updateDraft(
    owner,
    kept.id,
    { subject: "Kept, changed" },
    { baseVersionId: kept.versionId },
  );
  const binned = before.createDraft(owner, "message", { subject: "Binned" });
  before.trash.put(owner, binned.id);

  const now = site(db);
  expect(now.get(owner, kept.id, { drafts: true }).data.subject).toBe("Kept, changed");
  expect(now.trash.find(owner).map((t) => t.id)).toEqual([binned.id]);
  expect(db.ask("SELECT 1 FROM versions")).toEqual([]);
  expect(db.documents.find({ type: "message" }).any()).toBe(false);

  const later = site(db, { message: { ...message, drafts: true } });
  expect(later.get(owner, kept.id, { drafts: true }).data.subject).toBe("Kept, changed");
  expect(db.ask("SELECT 1 FROM sqlite_master WHERE name = 'kind_message'")).toEqual([]);
});

it("keeps who made an item, when, and every kind of value, when its kind gets pages", () => {
  const db = openDatabase(":memory:");
  const fields = {
    subject: f.text(),
    seen: f.boolean(),
    topics: f.json(),
  };
  const plain = type.collection({ titleField: "subject", fields }) as unknown as typeof message;
  const before = site(db, { message: plain });
  const said = { subject: "Hi", seen: true, topics: ["a", "b"] };
  const made = before.createDraft(owner, "message", said);
  const binned = before.createDraft(owner, "message", { subject: "Binned" });
  before.trash.put(owner, binned.id);

  const after = site(db, { message: { ...plain, drafts: true } });
  const doc = after.get(owner, made.id, { drafts: true });
  expect(doc.data).toEqual(said);
  expect(doc).toMatchObject({ createdBy: owner.id, createdAt: made.createdAt });
  expect(after.trash.find(owner).map((t) => t.id)).toEqual([binned.id]);
});

it("refuses a field whose name the table keeps for itself", () => {
  expect(() =>
    site(openDatabase(":memory:"), {
      message: type.collection({ fields: { createdAt: f.text() } }) as typeof message,
    }),
  ).toThrow(/means something else on every item|keeps for itself/);
});

it("keeps what a field held when it's called something else now", () => {
  const db = openDatabase(":memory:");
  const before = site(db);
  const { id } = before.createDraft(owner, "message", { subject: "Hi", email: "a@example.com" });
  const renamed = type.collection({
    titleField: "subject",
    fields: { subject: f.text(), address: f.email({ renamedFrom: "email" }) },
  });
  const after = site(db, { message: renamed as typeof message });
  expect(after.get(owner, id, { drafts: true }).data).toMatchObject({ address: "a@example.com" });
});
