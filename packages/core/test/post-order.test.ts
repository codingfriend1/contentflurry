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
  const post = (slug: string, day: number, categories = [book.id]) =>
    live("posts", { title: slug, slug, categories, publishedAt: `2026-01-0${day}T00:00:00.000Z` })
      .id;
  const list = (way: 1 | -1 = 1) =>
    broker
      .find(owner, "posts", { query: { categories: book.id }, sort: { order: way } })
      .map((d) => d.slug);
  const arrange = (ids: string[]) => broker.order.set(owner, "posts", ids);
  return { broker, book, post, list, arrange };
}

it("lists a category's posts in the order of all posts", () => {
  const { post, list, arrange } = site();
  const [knead, bake, mix] = [post("knead", 1), post("bake", 2), post("mix", 3)];
  const other = post("other", 4, []);
  expect(list()).toEqual(["mix", "bake", "knead"]);
  arrange([other, mix, knead, bake]);
  expect(list()).toEqual(["mix", "knead", "bake"]);
  expect(list(-1)).toEqual(["bake", "knead", "mix"]);
});

it("goes by date again without an order, and says what it can't put in order", () => {
  const { broker, book, post, list, arrange } = site();
  const second = post("second", 2);
  const first = post("first", 1);
  arrange([first, second]);
  expect(list()).toEqual(["first", "second"]);
  expect(broker.order.get(owner, "posts")).toEqual([first, second]);
  arrange([]);
  expect(list()).toEqual(["second", "first"]);
  expect(broker.order.get(owner, "posts")).toEqual([]);
  const refused = expect.objectContaining({ code: "CF-DOC018" });
  for (const odd of [[first, first], [book.id], ["x"]]) expect(() => arrange(odd)).toThrow(refused);
});

it("is live at once, without a new version of anything", () => {
  const { broker, post, arrange } = site();
  const [one, two] = [post("one", 1), post("two", 2)];
  const versions = () => broker.history.find(owner, one).length;
  const before = versions();
  arrange([one, two]);
  expect(versions()).toBe(before);
  expect(broker.get(owner, one).status).toBe("published");
});

it("is for who may change the order of any post, without publishing", () => {
  const { broker, post } = site();
  const id = post("one", 1);
  const writer: Principal = { id: "user:w", kind: "user", name: "Writer", roles: ["contributor"] };
  expect(broker.order.may(writer, "posts")).toBe(false);
  expect(() => broker.order.set(writer, "posts", [id])).toThrow(
    expect.objectContaining({ code: "CF-AUTH001" }),
  );
  const editor: Principal = { id: "user:e", kind: "user", name: "Editor", roles: ["editor"] };
  broker.order.set(editor, "posts", [id]);
  expect(broker.order.get(owner, "posts")).toEqual([id]);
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
    const arrange = (posts: string[]) => broker.order.set(owner, "posts", posts);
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
      for (const [type, ids] of Object.entries(orders)) broker.order.set(owner, type, ids);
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
        drafts: true,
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
