import { markdownToDoc } from "@contentflurry/text";
import { describe, expect, it } from "vitest";
import { Broker, checkContent, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };

function site() {
  const broker = new Broker({ db: openDatabase(":memory:") });
  const publish = (type: string, data: Record<string, unknown>) =>
    broker.publish(owner, broker.createDraft(owner, type, data).id);
  const check = (body: string, data: Record<string, unknown> = {}, who = owner) =>
    checkContent(
      broker,
      who,
      {
        type: "posts",
        data: {
          title: "Garlic",
          excerpt: "All about it",
          cover: "x",
          body: markdownToDoc(body),
          ...data,
        },
      },
      "https://garden.example",
    );
  return { broker, publish, check };
}

describe("checks before publishing", () => {
  it("has nothing to say about a page that's fine", () => {
    const { publish, check } = site();
    publish("pages", { title: "About", slug: "about" });
    expect(
      check(
        "![Rows](/media/1/a.webp)\n\n## One\n\n### Two\n\n## Three\n\n[a](/about) [b](/about/#team) [c](https://garden.example/about?x=1) " +
          "[d](https://other.example/gone) [e](mailto:a@example.com) [f](/) [g](/search?q=x) [h](#top)",
      ),
    ).toEqual([]);
  });

  it("finds pictures without a description, once each", () => {
    expect(site().check("![](/media/1/a.webp)\n\n![ ](/media/1/a.webp)")).toEqual([
      { what: "picture", field: "body", src: "/media/1/a.webp" },
    ]);
  });

  it("tells a link to nothing from one to a draft, which only those who may see drafts learn", () => {
    const { broker, check } = site();
    broker.createDraft(owner, "pages", { title: "Soon", slug: "soon" });
    const link = (href: string, leads: string) => ({
      what: "link",
      field: "body",
      href,
      text: "x",
      leads,
    });
    expect(check("[x](/soon) and [x](https://garden.example/gone)")).toEqual([
      link("/soon", "draft"),
      link("https://garden.example/gone", "nowhere"),
    ]);
    const visitor: Principal = { id: "user:v", kind: "user", name: "V", roles: ["reviewer"] };
    const seen = check("[x](/soon)", {}, visitor);
    expect(seen).toEqual([
      link("/soon", broker.may(visitor, "see", "pages") ? "draft" : "nowhere"),
    ]);
  });

  it("follows an address that moved, and knows /blog only once posts are listed there", () => {
    const { broker, publish, check } = site();
    broker.redirects.save(owner, "/old/", "/about");
    expect(check("[x](/old)")).toEqual([]);
    expect(check("[x](/blog)")).toHaveLength(1);
    const home = publish("pages", { title: "Home", slug: "home" });
    publish("branding", { title: "Garden", homePage: home.id });
    expect(check("[x](/blog)")).toEqual([]);
  });

  it("finds headings that skip a level", () => {
    expect(site().check("#### Deep\n\n## Fine\n\n#### Again")).toEqual([
      { what: "heading", field: "body", text: "Deep", level: 4, after: 1 },
      { what: "heading", field: "body", text: "Again", level: 4, after: 2 },
    ]);
  });

  it("suggests a summary, a cover and a shorter title for search", () => {
    const { check } = site();
    const title = "A".repeat(80);
    expect(check("Text", { title, excerpt: " ", cover: null })).toEqual([
      { what: "long-title", length: 80 },
      { what: "no-summary" },
      { what: "no-cover", field: "cover" },
    ]);
    const search = { searchTitle: "Short", searchDescription: "What it's about" };
    expect(check("Text", { title, excerpt: "", ...search })).toEqual([]);
  });
});
