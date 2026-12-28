import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { f, type } from "@contentflurry/schema";
import { markdownToDoc } from "@contentflurry/text";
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
  return { broker: open(), open, db };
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
    titleField: "title",
    fields: { title: f.text({ required: true }), slug: f.slug({ required: true, unique: true }) },
  }),
  signup: type.collection({ fields: { email: f.text() } }),
};

describe("content types of your own", () => {
  it("is a type like any other, also after the site starts again", () => {
    const { broker, open } = site();
    expect(broker.kinds.create(owner, "Case study")).toBe("case_studies");
    broker.fields.create(owner, "case_studies", f.text({ label: "Client" }));
    const { id } = broker.createDraft(owner, "case_studies", {
      title: "A bridge",
      slug: "a-bridge",
      client: "The town",
    });
    broker.publish(owner, id);
    for (const b of [broker, open()]) {
      expect(b.paths.resolve(visitor, "/case-studies/a-bridge")).toMatchObject({
        kind: "document",
      });
      expect(b.get(visitor, id).data).toMatchObject({ client: "The town" });
      expect(b.get(visitor, id).data.publishedAt).toBeTruthy();
    }
    expect(site().broker.types).not.toHaveProperty("case_studies");
    expect(broker.kinds.create(owner, "t-shirt by McCoy")).toBe("t_shirt_by_mccoys");
    expect(open().kinds.called("t_shirt_by_mccoys")).toEqual({
      one: "T-shirt by McCoy",
      many: "T-shirt by McCoys",
    });
  });

  it("does without the fields it doesn't need, and keeps what was in them", () => {
    const { broker, open } = site();
    broker.kinds.create(owner, "Question");
    const fields = (b: Broker) => Object.keys(b.types.questions?.fields ?? {});
    const body = markdownToDoc("Because of rain");
    const { id } = broker.createDraft(owner, "questions", { title: "Why?", slug: "why", body });
    broker.publish(owner, id);
    expect(broker.fields.startedWith("questions").map((f) => f.name)).toEqual([
      "body",
      "excerpt",
      "cover",
    ]);
    broker.fields.remove(owner, "questions", "body");
    for (const b of [broker, open()]) {
      expect(fields(b)).not.toContain("body");
      expect(b.get(visitor, id).data).not.toHaveProperty("body");
      expect(b.search.find(visitor, "rain")).toHaveLength(0);
    }
    const edited = broker.updateDraft(
      owner,
      id,
      { title: "Why not?" },
      { baseVersionId: broker.get(owner, id, { drafts: true }).versionId },
    );
    expect(edited.data.title).toBe("Why not?");
    broker.publish(owner, id);
    broker.fields.restore(owner, "questions", "body");
    expect(broker.get(visitor, id).data).toMatchObject({ title: "Why not?", body });
    expect(fields(broker)).toEqual(fields(open()));
    // An import that has a text for them brings the same field back, not a second one.
    broker.fields.remove(owner, "questions", "body");
    expect(broker.fields.create(owner, "questions", f.richText({ label: "Text" }), "body")).toBe(
      "body",
    );
    expect(broker.get(visitor, id).data).toMatchObject({ body });
    // It can't do without these, and posts keep all of theirs.
    for (const [type, name] of [
      ["questions", "title"],
      ["questions", "slug"],
      ["questions", "publishedAt"],
      ["posts", "body"],
    ] as const)
      expect(() => broker.fields.remove(owner, type, name)).toThrow();
    expect(broker.fields.startedWith("posts")).toEqual([]);
  });

  it("is closed until a role opens it, and only the owner and managers make one", () => {
    const { broker } = site();
    broker.kinds.create(owner, "Book");
    expect(broker.may(editor, "see", "books")).toBe(false);
    expect(() => broker.createDraft(editor, "books", { title: "X", slug: "x" })).toThrow();
    for (const p of [editor, visitor, { ...owner, id: "agent:c", kind: "agent" } as Principal])
      expect(() => broker.kinds.create(p, "Film")).toThrow();
  });

  it("refuses a name that means something else", () => {
    const { broker } = site();
    broker.pluginKinds.set(plugin);
    for (const [name, why] of [
      ["Post", "already one called “Post”"],
      ["Film", "already one called “Film”"],
      ["Settings", "part of the site"],
      ["12", "letters in it"],
      ["日本", "letters in it"],
      ["", "letters in it"],
    ] as const)
      expect(fix(() => broker.kinds.create(owner, name))).toContain(why);
  });

  it("goes away once nothing is left in it", () => {
    const { broker } = site();
    broker.kinds.create(owner, "Book");
    broker.fields.create(owner, "books", f.text({ label: "Writer" }));
    broker.addresses.update(owner, { books: "library" });
    const { id } = broker.createDraft(owner, "books", { title: "X", slug: "x" });
    expect(fix(() => broker.kinds.remove(owner, "books"))).toContain("1 book is still here");
    broker.trash.put(owner, id);
    expect(fix(() => broker.kinds.remove(owner, "books"))).toContain("in the trash");
    broker.trash.purge(owner, [id]);
    broker.kinds.remove(owner, "books");
    expect(broker.types.books).toBeUndefined();
    expect(() => broker.kinds.remove(owner, "posts")).toThrow();
    // Made again, it starts empty.
    broker.kinds.create(owner, "Book");
    expect(broker.types.books?.route).toBe("/books/:slug");
    expect(broker.types.books?.fields).not.toHaveProperty("writer");
  });

  it("stays the site's own beside a plugin's of the same name", () => {
    const { broker } = site();
    broker.kinds.create(owner, "Film");
    const { id } = broker.createDraft(owner, "films", { title: "Heat", slug: "heat" });
    broker.pluginKinds.set({
      "plugins.film.films": type.collection({
        route: "/movies/:slug",
        titleField: "title",
        fields: { title: f.text(), slug: f.slug({ from: "title" }), same: f.reference("films") },
      }),
    });
    expect(broker.get(owner, id, { drafts: true }).type).toBe("films");
    expect(broker.kinds.find(owner)).toEqual(["films"]);
    expect(broker.kinds.called("plugins.film.films").many).toBe("Films");
    // A link in code can't follow.
    expect(() => broker.kinds.remove(owner, "films")).toThrow();
    broker.pluginKinds.gone(["plugins.film.films", "menus"]);
    expect(broker.types["plugins.film.films"]).toBeUndefined();
    expect(broker.types.menus).toBeDefined();
    expect(broker.get(owner, id, { drafts: true }).type).toBe("films");
  });

  it("gives what a plugin stored before 0.24.0 its new name, with all that's said about it", () => {
    const { broker, open, db } = site();
    const order = type.collection({
      titleField: "item",
      fields: { item: f.text(), email: f.email({ eraseOnRequest: true, autoEraseAfterDays: 90 }) },
    });
    const product = type.collection({
      route: "/shop/:slug",
      titleField: "title",
      fields: { title: f.text(), slug: f.slug({ from: "title" }) },
    });
    broker.pluginKinds.set({ shop_order: order, shop_product: product });
    const { id } = broker.createDraft(owner, "shop_order", { item: "Mug", email: "a@b.example" });
    const mug = broker.createDraft(owner, "shop_product", { title: "Mug", slug: "mug" }).id;
    broker.publish(owner, mug);
    broker.fields.create(owner, "shop_product", f.text({ label: "Colour" }));
    broker.addresses.update(owner, { shop_product: "things" });
    db.eraseRules.add({
      type: "shop_order",
      field: "email",
      autoEraseAfterDays: 5,
      requiredPreservationDays: "0",
    });
    const asks = [
      "personal:shop_order:90:email:",
      'allow:{"can":["see"],"tables":["shop_product"]}',
      // A post's field, called the same as what the plugin keeps.
      'allow:{"can":["see"],"tables":["posts"],"fields":["shop_product"]}',
      "pages:my_shop_order",
    ];
    broker.plugins.approve(owner, "shop", asks);

    const now = open();
    now.pluginKinds.set({ "plugins.shop.order": order, "plugins.shop.product": product });
    expect(now.get(owner, id, { drafts: true })).toMatchObject({
      type: "plugins.shop.order",
      data: { item: "Mug" },
    });
    expect(now.paths.resolve(visitor, "/things/mug")).toMatchObject({ doc: { id: mug } });
    expect(now.types["plugins.shop.product"]?.fields).toHaveProperty("colour");
    expect(now.isPrivateType("plugins.shop.order")).toBe(true);
    expect(db.eraseRules.all().map((r) => r.type)).toEqual(["plugins.shop.order"]);
    expect(now.plugins.state("shop").approved).toEqual([
      "personal:plugins.shop.order:90:email:",
      'allow:{"can":["see"],"tables":["plugins.shop.product"]}',
      'allow:{"can":["see"],"tables":["posts"],"fields":["shop_product"]}',
      "pages:my_shop_order",
    ]);
  });

  it("keeps what the owner allowed a plugin that stored nothing yet", () => {
    const { broker } = site();
    broker.plugins.approve(owner, "opening-hours", ["shown:opening_hours_day"]);
    broker.pluginKinds.set({
      "plugins.opening_hours.day": type.collection({ drafts: true, fields: { day: f.text() } }),
    });
    expect(broker.plugins.state("opening-hours").approved).toEqual([
      "shown:plugins.opening_hours.day",
    ]);
  });

  it("gives it in a backup from before 0.24.0 its new name too", async () => {
    const { broker, db } = site();
    const order = { "plugins.shop.order": type.collection({ fields: { item: f.text() } }) };
    broker.pluginKinds.set(order);
    const { id } = broker.createDraft(owner, "plugins.shop.order", { item: "Mug" });
    db.documents.find({ id }).set({ type: "shop_order" });
    const backup = broker.backups.create(owner);
    await broker.backups.restore(owner, backup.name);
    expect(broker.get(owner, id, { drafts: true }).type).toBe("plugins.shop.order");
  });

  it("never takes what the site's own type holds for something a plugin stored", () => {
    const { broker } = site();
    broker.kinds.create(owner, "Shop order");
    const { id } = broker.createDraft(owner, "shop_orders", { title: "One", slug: "one" });
    broker.pluginKinds.set({ "plugins.shop.orders": type.collection({ fields: { a: f.text() } }) });
    expect(broker.get(owner, id, { drafts: true }).type).toBe("shop_orders");
  });

  it("comes back with a backup", async () => {
    const { broker } = site();
    broker.kinds.create(owner, "Book");
    broker.fields.create(owner, "books", f.text({ label: "Writer" }));
    const backup = broker.backups.create(owner);
    broker.kinds.remove(owner, "books");
    broker.kinds.create(owner, "Recipe");
    await broker.backups.restore(owner, backup.name);
    expect(broker.types.books?.fields).toHaveProperty("writer");
    expect(broker.types.recipes).toBeUndefined();
  });

  it("adds fields to a plugin's type that has pages, and to no other", () => {
    const { broker } = site();
    broker.pluginKinds.set(plugin);
    broker.fields.create(owner, "films", f.number({ label: "Minutes" }));
    broker.pluginKinds.set(plugin);
    expect(Object.keys(broker.types.films?.fields ?? {})).toEqual(["title", "slug", "minutes"]);
    expect(plugin.films.fields).not.toHaveProperty("minutes");
    expect(broker.fields.takes("signup")).toBe(false);
    expect(broker.fields.takes("menus")).toBe(false);
  });
});

describe("calling categories something else", () => {
  const books = { one: "Book", many: "Books" };

  it("changes the words and nothing else, until they're changed back", async () => {
    const { broker, open } = site();
    broker.kinds.call(owner, "categories", books);
    expect(broker.kinds.called("categories")).toEqual(books);
    expect(open().types.posts?.fields.categories).toMatchObject({
      label: "Books",
      to: "categories",
    });
    expect(broker.types.categories?.route).toBe("/category/:slug");
    const backup = broker.backups.create(owner);
    broker.kinds.call(owner, "categories", null);
    expect(broker.kinds.called("categories")).toEqual({ one: "Category", many: "Categories" });
    expect(broker.types.posts?.fields.categories?.label).toBeUndefined();
    await broker.backups.restore(owner, backup.name);
    expect(broker.types.posts?.fields.categories?.label).toBe("Books");
  });

  it("never gives two the same name", () => {
    const { broker } = site();
    broker.kinds.call(owner, "categories", books);
    expect(fix(() => broker.kinds.call(owner, "tags", books))).toContain("already one called");
    expect(fix(() => broker.kinds.call(owner, "tags", { one: "Post", many: "Topics" }))).toContain(
      "already one called",
    );
    expect(fix(() => broker.kinds.create(owner, "Book"))).toContain("already one called");
    expect(fix(() => broker.kinds.call(owner, "tags", { one: "", many: "Topics" }))).toContain(
      "name",
    );
    // What they were called first is free for something else.
    broker.kinds.call(owner, "tags", { one: "Category", many: "Categories" });
  });

  it("is for the owner and managers, and for what every site has", () => {
    const { broker } = site();
    expect(() => broker.kinds.call(editor, "categories", books)).toThrow();
    expect(() => broker.kinds.call(owner, "menus", books)).toThrow();
    broker.kinds.create(owner, "Recipe");
    expect(() => broker.kinds.call(owner, "recipes", books)).toThrow();
  });
});

describe("what a kind of content is called", () => {
  it("uses the words its description gives", () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-called-"));
    const broker = new Broker({
      db: openDatabase(":memory:"),
      types: {
        products: { label: "Shop items", one: "Shop item", fields: {} },
      },
      mediaDir: join(dir, "media"),
      backupDir: join(dir, "backups"),
      confirmChanges: false,
    });
    expect(broker.kinds.called("products")).toEqual({ one: "Shop item", many: "Shop items" });
  });
});
