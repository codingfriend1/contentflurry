import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { f, type } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal, toProblem } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const editor: Principal = { id: "user:e", kind: "user", name: "E", roles: ["editor"] };
const visitor: Principal = { id: "system:public", kind: "system", name: "Visitor", roles: [] };

function site() {
  const dir = mkdtempSync(join(tmpdir(), "cf-types-"));
  const db = openDatabase(":memory:");
  const open = () =>
    new Broker({
      db,
      mediaDir: join(dir, "media"),
      backupDir: join(dir, "backups"),
      confirmChanges: false,
    });
  return { broker: open(), open };
}
const fix = (run: () => unknown) => {
  try {
    run();
  } catch (err) {
    return toProblem(err).detail;
  }
  return "nothing went wrong";
};
const plugin = {
  films: type.collection({
    route: "/films/:slug",
    title: "title",
    fields: { title: f.text({ required: true }), slug: f.slug({ required: true, unique: true }) },
  }),
  signup: type.collection({ fields: { email: f.text() } }),
};

describe("content types of your own", () => {
  it("is a type like any other, also after the site starts again", () => {
    const { broker, open } = site();
    expect(broker.addType(owner, "Case study")).toBe("case_studies");
    broker.addField(owner, "case_studies", f.text({ label: "Client" }));
    const { id } = broker.createDraft(owner, "case_studies", {
      title: "A bridge",
      slug: "a-bridge",
      client: "The town",
    });
    broker.publish(owner, id);
    for (const b of [broker, open()]) {
      expect(b.resolvePath(visitor, "/case-studies/a-bridge")).toMatchObject({ kind: "document" });
      expect(b.get(visitor, id).data).toMatchObject({ client: "The town" });
      expect(b.get(visitor, id).data.publishedAt).toBeTruthy();
    }
    expect(site().broker.types).not.toHaveProperty("case_studies");
    expect(broker.addType(owner, "t-shirt by McCoy")).toBe("t_shirt_by_mccoys");
    expect(open().called("t_shirt_by_mccoys")).toEqual({
      one: "T-shirt by McCoy",
      many: "T-shirt by McCoys",
    });
  });

  it("is closed until a role opens it, and only the owner and managers make one", () => {
    const { broker } = site();
    broker.addType(owner, "Book");
    expect(broker.may(editor, "see", "books")).toBe(false);
    expect(() => broker.createDraft(editor, "books", { title: "X", slug: "x" })).toThrow();
    for (const p of [editor, visitor, { ...owner, id: "agent:c", kind: "agent" } as Principal])
      expect(() => broker.addType(p, "Film")).toThrow();
  });

  it("refuses a name that means something else", () => {
    const { broker } = site();
    broker.setPluginTypes(plugin);
    for (const [name, why] of [
      ["Post", "already one called “Post”"],
      ["Film", "already one called “Film”"],
      ["Settings", "part of the site"],
      ["12", "letters in it"],
      ["日本", "letters in it"],
      ["", "letters in it"],
    ] as const)
      expect(fix(() => broker.addType(owner, name))).toContain(why);
  });

  it("goes away once nothing is left in it", () => {
    const { broker } = site();
    broker.addType(owner, "Book");
    broker.addField(owner, "books", f.text({ label: "Writer" }));
    broker.setAddresses(owner, { books: "library" });
    const { id } = broker.createDraft(owner, "books", { title: "X", slug: "x" });
    expect(fix(() => broker.removeType(owner, "books"))).toContain("1 book is still here");
    broker.trash(owner, id);
    expect(fix(() => broker.removeType(owner, "books"))).toContain("in the trash");
    broker.purge(owner, [id]);
    broker.removeType(owner, "books");
    expect(broker.types.books).toBeUndefined();
    expect(() => broker.removeType(owner, "posts")).toThrow();
    // Made again, it starts empty.
    broker.addType(owner, "Book");
    expect(broker.types.books?.route).toBe("/books/:slug");
    expect(broker.types.books?.fields).not.toHaveProperty("writer");
  });

  it("becomes a plugin's when one brings the same type, with everything in it", () => {
    const { broker, open } = site();
    broker.addType(owner, "Film");
    const year = broker.addField(owner, "films", f.number({ label: "Year" }));
    broker.addField(owner, "films", f.text({ label: "Crew" }));
    const { id } = broker.createDraft(owner, "films", {
      title: "Heat",
      slug: "heat",
      excerpt: "Two men",
      [year]: 1995,
      crew: "Ann",
    });
    broker.publish(owner, id);
    const film = type.collection({
      route: "/movies/:slug",
      title: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ from: "title", unique: true, required: true }),
        year: f.text(),
      },
    });
    for (const b of [broker, open()]) {
      b.setPluginTypes({ films: film });
      b.fitContent();
      const { fields = {}, route } = b.types.films ?? {};
      // The year is the plugin's field now, and what it has no place for is still there.
      expect(fields.year?.kind).toBe("text");
      expect(Object.keys(fields)).toEqual(expect.arrayContaining(["crew", "excerpt"]));
      expect(fields).not.toHaveProperty("body");
      expect(b.get(visitor, id).data).toMatchObject({ year: "1995", excerpt: "Two men" });
      // Nothing moves by itself.
      expect(route).toBe("/films/:slug");
      expect(b.resolvePath(visitor, "/films/heat").kind).toBe("document");
      expect(b.customTypes(owner)).toEqual([]);
      expect(b.adoptedTypes(owner)).toEqual([{ type: "films", items: 1 }]);
      expect(() => b.removeType(owner, "films")).toThrow();
    }
    // Without the plugin it's the site's own again.
    const without = open();
    without.fitContent();
    expect(without.customTypes(owner)).toEqual(["films"]);
    expect(without.get(visitor, id).data.title).toBe("Heat");
    // What only the plugin had a field for stays saved, also after an edit.
    const { versionId } = without.get(owner, id);
    without.updateDraft(owner, id, { title: "Heat!" }, { baseVersionId: versionId });
    const back = open();
    back.setPluginTypes({ films: film });
    back.fitContent();
    expect(back.get(owner, id, { drafts: true }).data).toMatchObject({
      title: "Heat!",
      year: "1995",
    });
    // One that would hide it can't have it.
    const { route: _, ...hidden } = film;
    expect(fix(() => without.setPluginTypes({ films: hidden }))).toContain("already has one");
    expect(without.types.films?.route).toBe("/films/:slug");
  });

  it("is the site's own again as soon as the plugin that took it over is removed", () => {
    const { broker } = site();
    broker.addType(owner, "Film");
    broker.addField(owner, "films", f.text({ label: "Crew" }));
    broker.setPluginTypes({
      films: type.collection({
        route: "/movies/:slug",
        title: "title",
        fields: { title: f.text(), slug: f.slug({ from: "title" }) },
      }),
    });
    broker.setPluginTypes({
      scene: type.collection({
        route: "/scenes/:slug",
        title: "title",
        fields: {
          title: f.text(),
          slug: f.slug({ from: "title" }),
          film: f.reference("films"),
        },
      }),
    });
    expect(() => broker.removeType(owner, "films")).toThrow();
    broker.pluginGone(["films", "scene", "menus"]);
    expect(broker.customTypes(owner)).toEqual(["films"]);
    expect(broker.types.scene).toBeUndefined();
    expect(broker.types.films?.fields).toHaveProperty("crew");
    expect(broker.types.menus).toBeDefined();
    broker.removeType(owner, "films");
  });

  it("comes back with a backup", async () => {
    const { broker } = site();
    broker.addType(owner, "Book");
    broker.addField(owner, "books", f.text({ label: "Writer" }));
    const backup = broker.backups.create(owner);
    broker.removeType(owner, "books");
    broker.addType(owner, "Recipe");
    await broker.backups.restore(owner, backup.name);
    expect(broker.types.books?.fields).toHaveProperty("writer");
    expect(broker.types.recipes).toBeUndefined();
  });

  it("adds fields to a plugin's type that has pages, and to no other", () => {
    const { broker } = site();
    broker.setPluginTypes(plugin);
    broker.addField(owner, "films", f.number({ label: "Minutes" }));
    broker.setPluginTypes(plugin);
    expect(Object.keys(broker.types.films?.fields ?? {})).toEqual(["title", "slug", "minutes"]);
    expect(plugin.films.fields).not.toHaveProperty("minutes");
    expect(broker.takesFields("signup")).toBe(false);
    expect(broker.takesFields("menus")).toBe(false);
  });
});

describe("calling categories something else", () => {
  const books = { one: "Book", many: "Books" };

  it("changes the words and nothing else, until they're changed back", async () => {
    const { broker, open } = site();
    broker.callType(owner, "categories", books);
    expect(broker.called("categories")).toEqual(books);
    expect(open().types.posts?.fields.categories).toMatchObject({
      label: "Books",
      to: "categories",
    });
    expect(broker.types.categories?.route).toBe("/category/:slug");
    const backup = broker.backups.create(owner);
    broker.callType(owner, "categories", null);
    expect(broker.called("categories")).toEqual({ one: "Category", many: "Categories" });
    expect(broker.types.posts?.fields.categories?.label).toBeUndefined();
    await broker.backups.restore(owner, backup.name);
    expect(broker.types.posts?.fields.categories?.label).toBe("Books");
  });

  it("never gives two the same name", () => {
    const { broker } = site();
    broker.callType(owner, "categories", books);
    expect(fix(() => broker.callType(owner, "tags", books))).toContain("already one called");
    expect(fix(() => broker.callType(owner, "tags", { one: "Post", many: "Topics" }))).toContain(
      "already one called",
    );
    expect(fix(() => broker.addType(owner, "Book"))).toContain("already one called");
    expect(fix(() => broker.callType(owner, "tags", { one: "", many: "Topics" }))).toContain(
      "name",
    );
    // What they were called first is free for something else.
    broker.callType(owner, "tags", { one: "Category", many: "Categories" });
  });

  it("is for the owner and managers, and for what every site has", () => {
    const { broker } = site();
    expect(() => broker.callType(editor, "categories", books)).toThrow();
    expect(() => broker.callType(owner, "menus", books)).toThrow();
    broker.addType(owner, "Recipe");
    expect(() => broker.callType(owner, "recipes", books)).toThrow();
  });
});

describe("what a kind of content is called", () => {
  it("uses the words its description gives", () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-called-"));
    const broker = new Broker({
      db: openDatabase(":memory:"),
      types: {
        products: { kind: "collection", label: "Shop items", one: "Shop item", fields: {} },
      },
      mediaDir: join(dir, "media"),
      backupDir: join(dir, "backups"),
      confirmChanges: false,
    });
    expect(broker.called("products")).toEqual({ one: "Shop item", many: "Shop items" });
  });
});
