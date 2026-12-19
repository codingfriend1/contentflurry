import { describe, expect, it } from "vitest";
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
  const list = (way: "asc" | "desc") =>
    broker
      .query(owner, "posts", { where: { categories: book.id }, orderBy: ["categories", way] })
      .map((d) => d.slug);
  const arrange = (postOrder: unknown) => {
    const { versionId } = broker.get(owner, book.id);
    broker.updateDraft(owner, book.id, { postOrder }, { baseVersionId: versionId });
    broker.publish(owner, book.id);
  };
  return { broker, post, list, arrange };
}

it("lists a category's posts in the order someone gave them, and the reverse", () => {
  const { post, list, arrange } = site();
  const [knead, bake, mix] = [post("knead", 1), post("bake", 2), post("mix", 3)];
  expect(list("asc")).toEqual(["knead", "bake", "mix"]);
  arrange([mix, knead, bake]);
  expect(list("asc")).toEqual(["mix", "knead", "bake"]);
  expect(list("desc")).toEqual(["bake", "knead", "mix"]);
});

it("puts what has no place yet at the end, oldest first", () => {
  const { post, list, arrange } = site();
  post("eat", 4);
  post("cool", 2);
  arrange([post("mix", 5), post("bake", 1)]);
  expect(list("asc")).toEqual(["mix", "bake", "cool", "eat"]);
  expect(list("desc")).toEqual(["eat", "cool", "bake", "mix"]);
});

it("goes by date when what was saved isn't an order", () => {
  const { post, list, arrange } = site();
  post("second", 2);
  post("first", 1);
  for (const odd of ["x", { a: 1 }, [1, null]]) {
    arrange(odd);
    expect(list("asc")).toEqual(["first", "second"]);
  }
});

it("needs to know which one's order to follow", () => {
  const { broker } = site();
  expect(() => broker.query(owner, "posts", { orderBy: ["categories", "asc"] })).toThrow(
    expect.objectContaining({ code: "CF-QRY004" }),
  );
});

it("says that a list in such an order also changes with the category", () => {
  const { broker } = site();
  expect(broker.typesIn("posts", { categories: "x" }, ["categories", "asc"])).toEqual([
    "posts",
    "categories",
  ]);
  expect(broker.typesIn("posts", {}, ["publishedAt", "asc"])).toEqual(["posts"]);
});

describe("the order of all posts", () => {
  function blog() {
    const { broker, post } = site();
    const settings = broker.publish(
      owner,
      broker.createDraft(owner, "site", { title: "Bakery" }).id,
    );
    const list = (way: "asc" | "desc" = "asc") =>
      broker.query(owner, "posts", { orderBy: ["postOrder", way] }).map((d) => d.slug);
    const arrange = (postOrder: unknown) => {
      const { versionId } = broker.get(owner, settings.id);
      broker.updateDraft(owner, settings.id, { postOrder }, { baseVersionId: versionId });
      broker.publish(owner, settings.id);
    };
    return { broker, post, list, arrange };
  }

  it("lists posts in the order the site gives them, with new ones first, newest first", () => {
    const { post, list, arrange } = blog();
    const [knead, bake] = [post("knead", 1), post("bake", 2)];
    expect(list()).toEqual(["bake", "knead"]);
    arrange([knead, bake]);
    post("serve", 4);
    post("cool", 3);
    expect(list()).toEqual(["serve", "cool", "knead", "bake"]);
    expect(list("desc")).toEqual(["bake", "knead", "cool", "serve"]);
  });

  it("goes by date without settings or an order", () => {
    const { broker, post } = site();
    post("first", 1);
    post("second", 2);
    expect(
      broker.query(owner, "posts", { orderBy: ["postOrder", "asc"] }).map((d) => d.slug),
    ).toEqual(["second", "first"]);
  });

  it("says that such a list also changes with the site's settings", () => {
    const { broker } = blog();
    expect(broker.typesIn("posts", {}, ["postOrder", "asc"])).toEqual(["posts", "site"]);
  });
});
