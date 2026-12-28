import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { f, type } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal, toProblem } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const editor: Principal = { id: "user:e", kind: "user", name: "E", roles: ["editor"] };
const visitor: Principal = { id: "system:public", kind: "system", name: "Visitor", roles: [] };

/** A site with two books, one live and one in the trash, and a post about the first. */
function site() {
  const dir = mkdtempSync(join(tmpdir(), "cf-moving-"));
  const db = openDatabase(":memory:");
  const open = () =>
    new Broker({
      db,
      mediaDir: join(dir, "media"),
      backupDir: join(dir, "backups"),
      confirmChanges: false,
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

describe("a content type a plugin links to", () => {
  it("refuses to take away what a plugin's field links to", () => {
    const { broker } = site();
    broker.pluginKinds.set({ shelf: type.collection({ fields: { first: f.reference("books") } }) });
    for (const run of [
      () => broker.kinds.rename(owner, "books", "Novel"),
      () => broker.kinds.remove(owner, "books", { everything: true }),
    ])
      expect(why(run)).toContain("a plugin or your settings file links to books");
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
