import { f, type } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import { builtInTypes } from "../src/content/built-in-types.ts";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };

function site() {
  const broker = new Broker({ db: openDatabase(":memory:") });
  const live = (type: string, data: Record<string, unknown>) =>
    broker.publish(owner, broker.createDraft(owner, type, data).id);
  const book = live("categories", { name: "Bread", slug: "bread" });
  const post = (slug: string, day: number) =>
    live("posts", {
      title: slug,
      slug,
      categories: [book.id],
      publishedAt: `2026-01-0${day}T00:00:00.000Z`,
    }).id;
  const list = (way: 1 | -1) =>
    broker
      .find(owner, "posts", { query: { categories: book.id }, sort: { categories: way } })
      .map((d) => d.slug);
  const arrange = (ids: string[]) => broker.reorder(owner, "posts", ids, { categories: book.id });
  return { broker, book, post, list, arrange };
}

it("lists a category's posts in the order someone gave them, and the reverse", () => {
  const { post, list, arrange } = site();
  const [knead, bake, mix] = [post("knead", 1), post("bake", 2), post("mix", 3)];
  expect(list(1)).toEqual(["knead", "bake", "mix"]);
  arrange([mix, knead, bake]);
  expect(list(1)).toEqual(["mix", "knead", "bake"]);
  expect(list(-1)).toEqual(["bake", "knead", "mix"]);
});

it("puts what has no place yet at the end, oldest first", () => {
  const { post, list, arrange } = site();
  post("eat", 4);
  post("cool", 2);
  arrange([post("mix", 5), post("bake", 1)]);
  expect(list(1)).toEqual(["mix", "bake", "cool", "eat"]);
  expect(list(-1)).toEqual(["eat", "cool", "bake", "mix"]);
});

it("goes by date again without an order, and says what it can't put in order", () => {
  const { broker, book, post, list, arrange } = site();
  const second = post("second", 2);
  const first = post("first", 1);
  arrange([second, first]);
  expect(list(1)).toEqual(["second", "first"]);
  expect(broker.order(owner, "posts", { categories: book.id })).toEqual([second, first]);
  arrange([]);
  expect(list(1)).toEqual(["first", "second"]);
  const refused = expect.objectContaining({ code: "CF-DOC018" });
  for (const odd of [[first, first], [book.id], ["x"]]) expect(() => arrange(odd)).toThrow(refused);
  expect(() => broker.reorder(owner, "posts", [], { title: book.id })).toThrow(refused);
});

it("lets only who may change the category put its posts in order", () => {
  const { broker, book, post } = site();
  const reader: Principal = { id: "user:r", kind: "user", name: "Reader", roles: ["contributor"] };
  const id = post("one", 1);
  expect(() => broker.reorder(reader, "posts", [id], { categories: book.id })).toThrow(
    expect.objectContaining({ code: "CF-AUTH001" }),
  );
  expect(() => broker.reorder(reader, "posts", [id])).toThrow(
    expect.objectContaining({ code: "CF-AUTH001" }),
  );
});

it("needs to know which one's order to follow", () => {
  const { broker } = site();
  expect(() => broker.find(owner, "posts", { sort: { categories: 1 } })).toThrow(
    expect.objectContaining({ code: "CF-QRY004" }),
  );
});

it("says that a list in such an order changes with its posts", () => {
  const { broker } = site();
  expect(broker.typesIn("posts", { categories: "x" }, { categories: 1 })).toEqual(["posts"]);
  expect(broker.typesIn("posts", {}, { publishedAt: 1 })).toEqual(["posts"]);
});

describe("the order of all posts", () => {
  function blog() {
    const { broker, post } = site();
    const settings = broker.publish(
      owner,
      broker.createDraft(owner, "branding", { title: "Bakery" }).id,
    );
    const list = (way: 1 | -1 = 1) =>
      broker.find(owner, "posts", { sort: { order: way } }).map((d) => d.slug);
    const arrange = (posts: string[]) => broker.reorder(owner, "posts", posts);
    return { broker, post, list, arrange, settings };
  }

  it("lists posts in the order the site gives them, with new ones first, newest first", () => {
    const { post, list, arrange } = blog();
    const [knead, bake] = [post("knead", 1), post("bake", 2)];
    expect(list()).toEqual(["bake", "knead"]);
    arrange([knead, bake]);
    post("serve", 4);
    post("cool", 3);
    expect(list()).toEqual(["serve", "cool", "knead", "bake"]);
    expect(list(-1)).toEqual(["bake", "knead", "cool", "serve"]);
  });

  it("goes by date without settings or an order", () => {
    const { broker, post } = site();
    post("first", 1);
    post("second", 2);
    expect(broker.find(owner, "posts", { sort: { order: 1 } }).map((d) => d.slug)).toEqual([
      "second",
      "first",
    ]);
  });

  it("says that such a list changes with its posts", () => {
    const { broker } = blog();
    expect(broker.typesIn("posts", {}, { order: 1 })).toEqual(["posts"]);
  });
});

describe("the order the site gives any type", () => {
  function pages() {
    // Each thing happens a second after the last, so two pages are never made at the same moment.
    let time = Date.parse("2026-03-01T12:00:00Z");
    const broker = new Broker({
      db: openDatabase(":memory:"),
      clock: () => {
        time += 1000;
        return new Date(time);
      },
    });
    const settings = broker.publish(
      owner,
      broker.createDraft(owner, "branding", { title: "Bakery" }).id,
    );
    const page = (slug: string) =>
      broker.publish(owner, broker.createDraft(owner, "pages", { title: slug, slug }).id).id;
    const list = (way: 1 | -1 = 1) =>
      broker.find(owner, "pages", { sort: { order: way } }).map((d) => d.slug);
    const arrange = (orders: Record<string, string[]>) => {
      for (const [type, ids] of Object.entries(orders)) broker.reorder(owner, type, ids);
    };
    return { broker, page, list, arrange, settings };
  }

  it("lists pages in the order the site gives them, with new ones at the end", () => {
    const { page, list, arrange } = pages();
    const [about, menu] = [page("about"), page("menu")];
    expect(list()).toEqual(["about", "menu"]);
    arrange({ pages: [menu, about] });
    page("visit");
    expect(list()).toEqual(["menu", "about", "visit"]);
    expect(list(-1)).toEqual(["visit", "about", "menu"]);
  });

  it("keeps each type's order apart, and goes by when they were made without one", () => {
    const { broker, page, list, arrange } = pages();
    const [about, menu] = [page("about"), page("menu")];
    const tag = broker.publish(
      owner,
      broker.createDraft(owner, "tags", { name: "Rye", slug: "rye" }).id,
    );
    arrange({ tags: [tag.id] });
    expect(list()).toEqual(["about", "menu"]);
    arrange({ pages: [menu, about] });
    expect(broker.find(owner, "tags", { sort: { order: 1 } }).map((d) => d.id)).toEqual([tag.id]);
  });

  it("follows the order of all posts too", () => {
    const { broker } = pages();
    const post = (slug: string, day: number) =>
      broker.publish(
        owner,
        broker.createDraft(owner, "posts", {
          title: slug,
          slug,
          publishedAt: `2026-01-0${day}T00:00:00.000Z`,
        }).id,
      ).id;
    post("old", 1);
    post("new", 2);
    expect(broker.find(owner, "posts", { sort: { order: 1 } }).map((d) => d.slug)).toEqual([
      "new",
      "old",
    ]);
  });

  it("sorts by a type's own field called order, when it has one", () => {
    const types = {
      ...builtInTypes,
      steps: type.collection({
        titleField: "name",
        fields: { name: f.text(), order: f.int({ indexed: true }) },
      }),
    };
    const broker = new Broker({ db: openDatabase(":memory:"), types });
    for (const [name, order] of [
      ["second", 2],
      ["first", 1],
    ] as const)
      broker.publish(owner, broker.createDraft(owner, "steps", { name, order }).id);
    expect(broker.find(owner, "steps", { sort: { order: 1 } }).map((d) => d.data.name)).toEqual([
      "first",
      "second",
    ]);
    expect(broker.typesIn("steps", {}, { order: 1 })).toEqual(["steps"]);
  });

  it("says that such a list changes with its pages", () => {
    const { broker } = pages();
    expect(broker.typesIn("pages", {}, { order: 1 })).toEqual(["pages"]);
  });
});
