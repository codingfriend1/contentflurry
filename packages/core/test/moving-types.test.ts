import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { f, type } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal, toProblem } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const editor: Principal = { id: "user:e", kind: "user", name: "E", roles: ["editor"] };
const visitor: Principal = { id: "system:public", kind: "system", name: "Visitor", roles: [] };

const film = type.collection({
  route: "/films/:slug",
  titleField: "name",
  fields: {
    name: f.text({ required: true }),
    slug: f.slug({ required: true, unique: true }),
    story: f.richText(),
    year: f.number(),
    mood: f.choice({ happy: "Happy", sad: "Sad" }),
  },
});

/** A site with two books, one live and one in the trash, and a post about the first. */
function site(types = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cf-moving-"));
  const db = openDatabase(":memory:");
  const open = () =>
    new Broker({
      db,
      mediaDir: join(dir, "media"),
      backupDir: join(dir, "backups"),
      confirmChanges: false,
      types,
    });
  const broker = open();
  broker.kinds.create(owner, "Book");
  broker.fields.create(owner, "books", f.text({ label: "Printed" }));
  broker.fields.create(owner, "books", f.choice({ m1: "Sad", m2: "Funny" }, { label: "Mood" }));
  broker.fields.create(owner, "books", f.reference("books", { label: "Part of" }));
  broker.fields.create(owner, "posts", f.reference("books", { label: "About" }));
  const make = (data: object) => broker.createDraft(owner, "books", data as never).id;
  const gone = make({ title: "Gone", slug: "gone" });
  const one = make({ title: "One", slug: "one", printed: "1999", mood: "m1", part_of: gone });
  broker.publish(owner, one);
  const draft = broker.get(owner, one, { drafts: true });
  broker.updateDraft(owner, one, { title: "One, again" }, { baseVersionId: draft.versionId });
  const post = broker.createDraft(owner, "posts", { title: "P", slug: "p", about: one }).id;
  broker.publish(owner, post);
  db.documents.find({ id: gone }).set({ deletedAt: new Date().toISOString() });
  const backups = () => readdirSync(join(dir, "backups")).length;
  return { broker, db, open, one, gone, post, backups };
}
const why = (run: () => unknown) => {
  try {
    run();
  } catch (err) {
    return toProblem(err).detail;
  }
  return "nothing went wrong";
};
const role = (types: string[]) => ({
  name: "Librarian",
  description: "",
  permissions: [{ can: ["see", "write"], tables: types, fields: ["all"], whose: "any", if: true }],
});

describe("renaming a content type", () => {
  it("keeps the items, their addresses, links and who works with them", () => {
    const { broker, db, open, one, post } = site();
    db.roles.add({
      id: "librarian",
      ...role(["books", "posts"]),
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    } as never);
    db.savedViews.add({
      id: "v",
      principalId: owner.id,
      type: "books",
      name: "Mine",
      query: "",
      shared: false,
    } as never);
    expect(broker.kinds.rename(owner, "books", "Publication")).toBe("publications");
    const reader: Principal = { ...editor, id: "user:l", roles: ["librarian"] };
    for (const b of [broker, open()]) {
      expect(Object.keys(b.types)).not.toContain("books");
      expect(b.paths.resolve(visitor, "/books/one")).toMatchObject({
        kind: "document",
        doc: { type: "publications", data: { title: "One", printed: "1999" } },
      });
      expect(b.types.posts?.fields.about).toMatchObject({ to: "publications" });
      expect(b.types.publications?.fields.part_of).toMatchObject({ to: "publications" });
      expect(b.get(visitor, post).data.about).toBe(one);
      expect(b.may(reader, "write", "publications")).toBe(true);
      expect(b.may(reader, "write", "books")).toBe(false);
    }
    expect(db.savedViews.all()[0]?.type).toBe("publications");
  });

  it("refuses a name that's taken, and types it didn't make", () => {
    const { broker } = site();
    expect(why(() => broker.kinds.rename(owner, "books", "Post"))).toContain("already one called");
    expect(() => broker.kinds.rename(owner, "posts", "Article")).toThrow();
    expect(() => broker.kinds.rename(editor, "books", "Publication")).toThrow();
    expect(broker.kinds.rename(owner, "books", "BOOK")).toBe("books");
  });
});

describe("moving everything to another content type", () => {
  const places = {
    title: "name",
    printed: "year",
    mood: "mood",
    part_of: null,
    publishedAt: null,
  };

  it("suggests where each field goes", () => {
    const { broker } = site({ films: film });
    const asked = broker.moving.fields(owner, "books", "films");
    expect(asked.map((a) => [a.name, a.suggested])).toEqual([
      ["title", "name"],
      ["publishedAt", undefined],
      ["printed", undefined],
      ["mood", "mood"],
      ["part_of", undefined],
    ]);
    broker.kinds.create(owner, "Novel");
    const novel = broker.moving.fields(owner, "books", "novels");
    expect(novel.map((a) => [a.name, a.suggested])).toEqual([
      ["title", "title"],
      ["publishedAt", "publishedAt"],
      ["printed", { add: true }],
      ["mood", { add: true }],
      ["part_of", { add: true }],
    ]);
  });

  it("keeps history, links and what's live, and redirects old addresses", () => {
    const { broker, db, open, one, gone, post, backups } = site();
    broker.kinds.create(owner, "Novel");
    const there = broker.createDraft(owner, "novels", { title: "Other", slug: "one" }).id;
    const asked = broker.moving.fields(owner, "books", "novels");
    const all = Object.fromEntries(asked.map((a) => [a.name, a.suggested ?? null]));
    const before = db.versions.find({ documentId: one }).count();
    expect(broker.moving.move(owner, "books", "novels", all, { remove: true })).toEqual({
      moved: 2,
    });
    expect(backups()).toBe(1);
    for (const b of [broker, open()]) {
      expect(Object.keys(b.types)).not.toContain("books");
      // Another one had its address.
      expect(b.paths.resolve(visitor, "/books/one")).toMatchObject({ to: "/novels/one-2" });
      expect(b.paths.resolve(visitor, "/books")).toMatchObject({ to: "/novels" });
      expect(b.paths.resolve(visitor, "/novels/one-2")).toMatchObject({
        doc: { id: one, data: { title: "One", printed: "1999", mood: "m1", part_of: gone } },
      });
      expect(b.get(owner, one, { drafts: true }).data.title).toBe("One, again");
      expect(b.types.posts?.fields.about).toMatchObject({ to: "novels" });
      expect(b.types.novels?.fields.part_of).toMatchObject({ to: "novels" });
      expect(b.whereUsed(one)).toEqual([post]);
    }
    expect(db.versions.find({ documentId: one }).count()).toBe(before);
    expect(broker.trash.takeOut(owner, gone)).toMatchObject({ type: "novels" });
    expect(broker.get(owner, there, { drafts: true }).data.slug).toBe("one");
  });

  it("fits values to the fields they go to, or changes nothing", () => {
    const { broker, db, one } = site({ films: film });
    db.documents.find({ id: one }).set({ draftVersionId: null, status: "published" });
    expect(why(() => broker.moving.move(owner, "books", "films", { title: "name" }))).toContain(
      "choose where “Published at” goes",
    );
    expect(
      why(() =>
        broker.moving.move(owner, "books", "films", { ...places, printed: null, title: null }),
      ),
    ).toContain("something has to go into “Name”");
    // Text can't go into a number.
    expect(why(() => broker.moving.move(owner, "books", "films", places))).toContain(
      "can't go there",
    );
    broker.moving.move(owner, "books", "films", { ...places, printed: null });
    expect(broker.get(visitor, one)).toMatchObject({
      type: "films",
      data: { name: "One", mood: "sad" },
    });
    expect(broker.get(visitor, one).data).not.toHaveProperty("printed");
  });

  it("says when something doesn't fit, and leaves everything as it was", () => {
    const { broker, db, one } = site({ films: film });
    broker.updateDraft(
      owner,
      one,
      { mood: "m2" },
      { baseVersionId: broker.get(owner, one, { drafts: true }).versionId },
    );
    const before = JSON.stringify([db.documents.all(), db.versions.all(), db.customFields.all()]);
    expect(
      why(() => broker.moving.move(owner, "books", "films", { ...places, printed: null })),
    ).toContain("what 1 item has in “Mood” doesn't fit");
    expect(JSON.stringify([db.documents.all(), db.versions.all(), db.customFields.all()])).toBe(
      before,
    );
    expect(broker.get(visitor, one).data.title).toBe("One");
  });

  it("moves to a type at the same address without sending visitors in circles", () => {
    const { broker, one } = site();
    broker.pluginKinds.set({
      shop_book: type.collection({ ...film, route: "/books/:slug" }),
    });
    const { printed: _, ...rest } = places;
    broker.moving.move(owner, "books", "shop_book", { ...rest, printed: null }, { remove: true });
    expect(broker.paths.resolve(visitor, "/books/one")).toMatchObject({ doc: { id: one } });
    expect(broker.paths.resolve(visitor, "/books")).toEqual({ kind: "none" });
  });

  it("opens nothing to anyone new in the type it goes to, and only owners do it", () => {
    const { broker } = site();
    broker.kinds.create(owner, "Novel");
    const all = Object.fromEntries(
      broker.moving.fields(owner, "books", "novels").map((a) => [a.name, a.suggested ?? null]),
    );
    expect(() => broker.moving.move(editor, "books", "novels", all)).toThrow();
    broker.moving.move(owner, "books", "novels", all);
    expect(broker.may(editor, "see", "novels")).toBe(false);
    expect(broker.types).toHaveProperty("books");
  });

  it("refuses to take away what a plugin's field links to", () => {
    const { broker } = site();
    broker.pluginKinds.set({ shelf: type.collection({ fields: { first: f.reference("books") } }) });
    expect(broker.moving.to("books")).toEqual([]);
    for (const run of [
      () => broker.kinds.rename(owner, "books", "Novel"),
      () => broker.kinds.remove(owner, "books", { everything: true }),
    ])
      expect(why(run)).toContain("a plugin or your settings file links to books");
  });

  it("leaves alone what code links to, such as categories and pages", () => {
    const { broker } = site();
    expect(broker.moving.to("categories")).toEqual([]);
    expect(broker.moving.to("pages")).toEqual([]);
    expect(broker.moving.to("books")).toEqual(["pages", "posts", "categories", "tags"]);
  });
});

describe("removing a content type with everything in it", () => {
  it("only does when asked to, and takes the links to it along", () => {
    const { broker, db, open, post, backups } = site();
    expect(broker.kinds.contents(owner, "books")).toEqual({
      items: 2,
      live: 1,
      trashed: 1,
      linkedFrom: [{ type: "posts", label: "About" }],
    });
    expect(why(() => broker.kinds.remove(owner, "books"))).toContain("2 books are still here");
    expect(() => broker.kinds.remove(editor, "books", { everything: true })).toThrow();
    broker.principal(owner);
    broker.webhooks.create(owner, {
      name: "Elsewhere",
      url: "https://example.com/hook",
      events: ["content.trashed"],
    });
    broker.kinds.remove(owner, "books", { everything: true });
    expect(db.webhookDeliveries.every().count()).toBe(1);
    expect(backups()).toBe(1);
    expect(db.documents.find({ type: "books" }).any()).toBe(false);
    expect(db.versions.find({ documentId: post }).first()?.data).not.toHaveProperty("about");
    for (const b of [broker, open()]) {
      expect(b.types).not.toHaveProperty("books");
      expect(b.types.posts?.fields).not.toHaveProperty("about");
      expect(b.paths.resolve(visitor, "/books/one")).toEqual({ kind: "none" });
      expect(b.get(visitor, post).data.title).toBe("P");
    }
  });

  it("starts closed when another is made with the same name", () => {
    const { broker, db } = site();
    db.roles.add({
      id: "librarian",
      ...role(["books"]),
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    } as never);
    broker.kinds.remove(owner, "books", { everything: true });
    broker.kinds.create(owner, "Book");
    expect(broker.may({ ...editor, roles: ["librarian"] }, "see", "books")).toBe(false);
  });
});
