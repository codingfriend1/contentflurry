import { f, type } from "@contentflurry/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { builtInTypes } from "../src/content/built-in-types.ts";
import {
  Broker,
  openDatabase,
  type DataPermission as Permission,
  type Principal,
} from "../src/index.ts";

const types = {
  ...builtInTypes,
  book: type.collection({
    titleField: "title",
    route: "/books/:slug",
    fields: {
      title: f.text({ required: true }),
      slug: f.slug({ from: "title" }),
      notes: f.text(),
      stage: f.choice(["idea", "ready"], { indexed: true }),
      tags: f.reference("tags", { many: true }),
      signed: f.boolean(),
    },
  }),
};
const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const visitor: Principal = { id: "system:public", kind: "system", name: "Visitor", roles: [] };
let broker: Broker;
let n = 0;

beforeEach(() => {
  broker = new Broker({ db: openDatabase(":memory:"), types, confirmChanges: false });
  broker.principal(owner);
  n = 0;
});

const holder = (...permissions: Permission[]): Principal => {
  const role = broker.roles.create(owner, { name: `Role ${++n}`, permissions }).id;
  const token = broker.invites.create(owner, { name: `P${n}`, roles: [role] });
  return broker.principal(broker.invites.accept(token, { name: `P${n}` }).principal);
};
const book = (p: Principal, data: Record<string, unknown>, publish = false) => {
  const doc = broker.createDraft(p, "book", { title: "Book", ...data });
  return publish ? broker.publish(owner, doc.id) : doc;
};
const ids = (rows: readonly { id?: unknown }[]) => rows.map((row) => row.id).sort();

describe("a kind of content asked as a collection", () => {
  it("has what's live for visitors, with what every item has and its fields", () => {
    book(owner, { title: "Soup", stage: "ready", signed: true }, true);
    book(owner, { title: "Draft" });
    const [soup, ...rest] = broker.asKind(visitor, "book").find();
    expect(rest).toEqual([]);
    expect(soup).toMatchObject({
      title: "Soup",
      slug: "soup",
      stage: "ready",
      signed: true,
      status: "published",
      published: true,
      audience: "everyone",
      createdBy: owner.id,
    });
  });

  it("finds the same items as the broker, for each kind of permission", () => {
    const writer = holder({
      can: ["see", "create", "write"],
      tables: ["book"],
      fields: ["all"],
      whose: "own",
      if: true,
    });
    const ready = holder({
      can: ["see"],
      tables: ["book"],
      fields: ["all"],
      whose: "any",
      if: { stage: "ready" },
    });
    book(owner, { title: "A", stage: "ready" }, true);
    book(owner, { title: "B", stage: "idea" });
    book(writer, { title: "C", stage: "idea" });
    book(writer, { title: "D", stage: "ready" });
    for (const p of [owner, writer, ready]) {
      const broker_ = ids(broker.find(p, "book", { drafts: true }));
      expect(ids(broker.asKind(p, "book", "drafts").find())).toEqual(broker_);
      expect(broker.asKind(p, "book", "drafts").count()).toBe(broker_.length);
    }
    expect(ids(broker.asKind(visitor, "book").find())).toEqual(ids(broker.find(visitor, "book")));
    // A page holds what they may see, and only that.
    expect(broker.asKind(ready, "book", "drafts").find({ limit: 1, skip: 1 })).toHaveLength(1);
  });

  it("finds, sorts and limits by fields, like any collection", () => {
    for (const title of ["Pie", "Apple", "Soup"]) book(owner, { title, stage: "ready" }, true);
    const live = broker.asKind(visitor, "book");
    expect(live.find({ sort: { title: 1 }, limit: 2 }).map((b) => b.title)).toEqual([
      "Apple",
      "Pie",
    ]);
    expect(live.count({ title: { $startsWith: "S" } })).toBe(1);
  });

  it("keeps what's only for members from visitors", () => {
    const open = book(owner, { title: "Open" }, true);
    const kept = book(owner, { title: "Kept" }, true);
    broker.sharing.setAudience(owner, kept.id, "members");
    expect(ids(broker.asKind(visitor, "book").find())).toEqual([open.id]);
    expect(ids(broker.asKind(owner, "book").find())).toEqual(ids([open, kept]));
  });

  it("refuses drafts to someone who may see none, and leaves out fields they can't see", () => {
    const titles = holder({
      can: ["see"],
      tables: ["book"],
      fields: ["title"],
      whose: "any",
      if: true,
    });
    book(owner, { title: "Soup", notes: "secret" });
    expect(() => broker.asKind(visitor, "book", "drafts").find()).toThrow();
    const [soup] = broker.asKind(titles, "book", "drafts").find();
    expect(soup?.title).toBe("Soup");
    expect(soup).not.toHaveProperty("notes");
  });

  it("can only be read: changes go through the broker", () => {
    expect(() => broker.asKind(owner, "book", "drafts").create({ title: "New" })).toThrow(
      /through the broker/,
    );
  });
});
