import { f, type } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import { Broker, ContentFlurryError, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
// Who draws the public site: no person, only what visitors may see.
const visitor: Principal = {
  id: "system:render",
  kind: "system",
  name: "Pages",
  roles: ["visitors"],
};
const book = type.collection({
  titleField: "title",
  route: "/books/:slug",
  fields: { title: f.text({ required: true }), slug: f.slug() },
});
const message = type.collection({ fields: { text: f.text() } });

function site() {
  const broker = new Broker({ db: openDatabase(":memory:"), types: { book, message } });
  const live = (type: string) => {
    const d = broker.createDraft(owner, type, { title: type, slug: type });
    broker.publish(owner, d.id);
    return d.id;
  };
  return { broker, live };
}

describe("visitors", () => {
  it("see what's published of every kind at first, and never a kind that isn't published", () => {
    const { broker, live } = site();
    live("posts");
    live("book");
    broker.createDraft(owner, "message", { text: "Hello" });
    expect(broker.roles.visitors(owner)).toMatchObject({ everything: true });
    expect(broker.find(visitor, "book")).toHaveLength(1);
    expect(broker.find(visitor, "posts")).toHaveLength(1);
    expect(broker.find(visitor, "message")).toEqual([]);
  });

  it("see only the kinds the owner chose, and the site's name and menus whatever they chose", () => {
    const { broker, live } = site();
    live("posts");
    live("book");
    broker.roles.setVisitors(owner, ["posts"]);
    expect(broker.roles.visitors(owner)).toEqual({ everything: false, types: ["posts"] });
    expect(broker.find(visitor, "posts")).toHaveLength(1);
    expect(() => broker.find(visitor, "book")).toThrow(ContentFlurryError);
    broker.roles.setVisitors(owner, []);
    expect(() => broker.find(visitor, "posts")).toThrow(ContentFlurryError);
    expect(() => broker.find(visitor, "branding")).not.toThrow();
  });

  it("are asked about one kind at a time, as a new kind is made", () => {
    const { broker } = site();
    broker.roles.showToVisitors(owner, "book", false);
    expect(broker.roles.visitors(owner).types).not.toContain("book");
    expect(broker.roles.visitors(owner).types).toContain("posts");
    broker.roles.showToVisitors(owner, "book", true);
    expect(broker.roles.visitors(owner).types).toContain("book");
  });

  it("can't be given to anyone, removed, or opened to a kind that's never published", () => {
    const { broker } = site();
    expect(broker.roles.find(owner).map((r) => r.id)).not.toContain("visitors");
    expect(broker.roles.exists("visitors")).toBe(false);
    expect(() => broker.roles.remove(owner, "visitors")).toThrow(ContentFlurryError);
    expect(() => broker.roles.setVisitors(owner, ["message"])).toThrow(/never published/);
  });
});
