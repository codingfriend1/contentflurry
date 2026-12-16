import { builtInTypes, f, type TypeDef, type } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import { looksLike } from "../src/content/own-rules.ts";
import {
  Broker,
  markdownToDoc,
  type OwnRule,
  openDatabase,
  type Principal,
  toProblem,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const editor: Principal = { id: "user:e", kind: "user", name: "E", roles: ["editor"] };
const claude: Principal = {
  id: "agent:c",
  kind: "agent",
  name: "Claude",
  sentences: [{ can: "manage", on: "everything" }],
};

function site(rules: Record<string, string[]> = {}) {
  let now = new Date("2026-12-15T12:00:00Z");
  const broker = new Broker({
    db: openDatabase(":memory:"),
    clock: () => now,
    siteUrl: "https://garden.example",
    confirmChanges: false,
  });
  broker.setPublishRules(owner, rules);
  const draft = (data: Record<string, unknown>, type = "post") =>
    broker.createDraft(owner, type, { title: "Garlic", slug: "garlic", ...data });
  const fixes = (id: string) => broker.unmetRules(owner, id).map((u) => u.fix);
  return { broker, draft, fixes, at: (d: string) => (now = new Date(d)) };
}

describe("rules before publishing", () => {
  it("stops everyone, the owner too, until it's right or the rule is off", () => {
    const { broker, draft } = site({ post: ["filled:cover", "filled:excerpt"] });
    const { id, versionId } = draft({ excerpt: "  " });
    for (const p of [owner, editor, claude])
      for (const heed of [false, true])
        expect(() => broker.publish(p, id, { heed })).toThrow(
          /“Garlic” can't be published yet. Fill in “Excerpt”. Fill in “Cover”./,
        );
    try {
      broker.publish(owner, id);
    } catch (err) {
      expect(toProblem(err)).toMatchObject({ status: 409, code: "CF-DOC012" });
    }
    broker.setPublishRules(owner, { post: ["filled:excerpt"] });
    broker.updateDraft(owner, id, { excerpt: "All about it" }, { baseVersionId: versionId });
    expect(broker.publish(owner, id).publishedVersionId).not.toBeNull();
    expect(JSON.stringify(broker.activity(owner))).toContain("no longer has to have: filled:cover");
  });

  it("only counts for the kind it's set for, and never for taking something down", () => {
    const { broker, draft } = site();
    const post = broker.publish(owner, draft({}).id);
    broker.setPublishRules(owner, { post: ["filled:excerpt"] });
    broker.publish(owner, draft({}, "page").id);
    broker.unpublish(owner, post.id);
  });

  it("checks pictures, links, headings, the title and the summary", () => {
    const { broker, draft, fixes } = site({
      post: ["pictures", "links", "headings", "title", "summary"],
    });
    const body = markdownToDoc(
      "#### Deep\n\n![](/media/1/a.webp) [x](/gone) [self](https://garden.example/blog/garlic) [out](https://other.example/x)",
    );
    const { id } = draft({ title: "A".repeat(80), body });
    expect(fixes(id)).toEqual([
      "A level 4 heading comes first. Make it level 2.",
      "Describe the picture /media/1/a.webp in “Body”.",
      "The link to /gone doesn't open a page. Correct it, or publish that page first.",
      "The title has 80 letters. Shorten it, or add a shorter one for search results.",
      "Write a summary of one or two sentences.",
    ]);
    broker.setPublishRules(owner, { post: ["links"] });
    expect(fixes(id)).toHaveLength(1);
    broker.publish(owner, draft({ slug: "gone" }, "page").id);
    broker.publish(owner, id);
  });

  it("sees text that has only a picture as filled in, and blank lines as empty", () => {
    const { draft, fixes } = site({ post: ["filled:body"] });
    expect(fixes(draft({ body: markdownToDoc("![](/media/1/a.webp)") }).id)).toEqual([]);
    const blank = { type: "doc", content: [{ type: "paragraph" }] };
    expect(fixes(draft({ slug: "b", body: blank }).id)).toEqual(["Fill in “Body”."]);
  });

  it("keeps a scheduled post as a draft and says why", () => {
    const { broker, draft, at } = site({ post: ["summary"] });
    const { id } = draft({});
    broker.schedulePublish(owner, id, new Date("2026-12-15T13:00:00Z"));
    at("2026-12-15T13:01:00Z");
    expect(broker.publishDue()).toMatchObject([{ published: false }]);
    expect(broker.scheduleTroubles(owner)[0]?.why).toContain("Write a summary");
  });

  it("are chosen only by people who manage the site, and only where they make sense", () => {
    const { broker } = site();
    for (const p of [editor, claude])
      expect(() => broker.setPublishRules(p, { post: ["links"] })).toThrow(
        /not allowed to choose what has to be right|role doesn't open/,
      );
    broker.setPublishRules(owner, { post: ["filled:title", "filled:nope", "x"], site: ["links"] });
    expect(broker.publishRules()).toEqual({});
  });
});

describe("rules the owner puts together", () => {
  const product = type.collection({
    route: "/shop/:slug",
    fields: {
      title: f.text({ required: true }),
      slug: f.slug({ required: true, unique: true }),
      kind: f.choice(["book", "pen"]),
      price: f.number(),
      onSale: f.boolean(),
      body: f.richText(),
    },
  });
  const shop = (types: Record<string, TypeDef> = { product }, db = openDatabase(":memory:")) =>
    new Broker({ db, types, confirmChanges: false });
  const rule: OwnRule = {
    type: "product",
    when: [{ field: "kind", op: "oneOf", value: ["book"] }],
    must: [
      { field: "price", op: "between", value: [1, 50] },
      { field: "title", op: "shorter", value: 10 },
      { field: "body", op: "filled" },
    ],
  };

  it("work with the site's own types, and say what to put right", () => {
    const broker = shop();
    const id = broker.saveOwnRule(owner, rule);
    const add = (data: Record<string, unknown>) =>
      broker.createDraft(owner, "product", { title: "Seeds", slug: "seeds", ...data }).id;
    const bad = add({ kind: "book", price: 60, title: "A long title" });
    expect(() => broker.publish(claude, bad)).toThrow(
      "“A long title” can't be published yet. “Price” must be between 1 and 50, because “Kind” is “book”. " +
        "“Title” must be shorter than 10 letters, because “Kind” is “book”. “Body” must be filled in, because “Kind” is “book”.",
    );
    // It only counts when the condition is met.
    broker.publish(owner, add({ kind: "pen", slug: "pen" }));
    const good = { kind: "book", price: 5, body: markdownToDoc("Hi"), slug: "good" };
    broker.publish(owner, add(good));
    broker.setOwnRule(owner, id, "off");
    broker.publish(owner, bad);
    broker.setOwnRule(owner, id, "deleted");
    expect(broker.ownRules(owner)).toEqual([]);
  });

  it("count for nothing once their field is gone, instead of stopping everything", () => {
    const db = openDatabase(":memory:");
    shop({ product }, db).saveOwnRule(owner, { ...rule, when: [] });
    const { price: _, ...fields } = product.fields;
    const broker = shop({ product: { ...product, fields } }, db);
    expect(broker.ownRules(owner)[0]?.broken).toBe("product has no field called price");
    broker.publish(owner, broker.createDraft(owner, "product", { title: "A", slug: "a" }).id);
  });

  it("never name something that isn't live", () => {
    const { broker, draft } = site();
    const secret = broker.createDraft(owner, "category", { name: "Secret", slug: "secret" });
    broker.saveOwnRule(owner, {
      type: "post",
      when: [],
      must: [{ field: "categories", op: "oneOf", value: [secret.id] }],
    });
    const { id } = draft({});
    expect(broker.unmetRules(owner, id)[0]?.fix).toBe(
      "“Categories” must be something that isn't live.",
    );
    broker.publish(owner, secret.id);
    expect(broker.unmetRules(owner, id)[0]?.fix).toBe("“Categories” must be Secret.");
  });

  it.each([
    ["nothing to ask for", { must: [] }, /choose what has to be right/],
    ["a field it doesn't have", { must: [{ field: "x", op: "filled" }] }, /no field called x/],
    ["the wrong comparison", { must: [{ field: "onSale", op: "filled" }] }, /can't be compared/],
    ["no value", { must: [{ field: "price", op: "more", value: "" }] }, /needs a value/],
    ["a choice that's not there", { when: [{ field: "kind", op: "is", value: "car" }] }, /fits/],
    ["half a letter", { must: [{ field: "title", op: "shorter", value: 1.5 }] }, /whole number/],
    ["a type that isn't content", { type: "site" }, /no content called site/],
  ])("can't have %s", (_, change, why) => {
    expect(() => shop().saveOwnRule(owner, { ...rule, ...change } as OwnRule)).toThrow(why);
  });

  it("are only for people who manage the site", () => {
    for (const p of [editor, claude]) {
      expect(() => shop().saveOwnRule(p, rule)).toThrow(
        /not allowed to choose what has to be right|role doesn't open/,
      );
      expect(() => shop().ownRules(p)).toThrow(
        /not allowed to choose what has to be right|role doesn't open/,
      );
    }
  });

  it("can be suggested by Claude, and count for nothing until they're turned on", () => {
    const broker = shop();
    const blank: OwnRule = { ...rule, when: [], must: [{ field: "price", op: "more" } as never] };
    const first = broker.suggestOwnRule(claude, blank);
    expect(first).toMatchObject({ says: "“Price” must be more than …", state: "waiting" });
    expect(broker.suggestOwnRule(claude, blank).id).toBe(first.id);
    broker.publish(owner, broker.createDraft(owner, "product", { title: "A", slug: "a" }).id);

    expect(broker.ownRules(owner)).toMatchObject([{ waiting: true, on: false, from: "agent" }]);
    expect(() => broker.setOwnRule(owner, first.id, "on")).toThrow(/“Price” needs a value/);
    const full: OwnRule = { ...blank, must: [{ field: "price", op: "more", value: 2 }] };
    expect(broker.saveOwnRule(owner, full, first.id)).toBe(first.id);
    expect(broker.ownRules(owner)).toMatchObject([{ waiting: false, on: true, from: "agent" }]);
    expect(broker.suggestOwnRule(claude, full).state).toBe("on");
    broker.setOwnRule(owner, first.id, "off");
    expect(broker.suggestOwnRule(claude, full).state).toBe("off");

    const paused: Principal = { ...claude, paused: true };
    expect(() => broker.suggestOwnRule(paused, blank)).toThrow();
    expect(() => broker.suggestOwnRule(claude, { ...blank, type: "site" })).toThrow(/no content/);
    for (let n = 0; n < 20; n++)
      broker.suggestOwnRule(claude, { ...full, must: [{ field: "price", op: "less", value: n }] });
    expect(() => broker.suggestOwnRule(claude, blank)).toThrow(/too many/);
  });
});

describe("richer rules", () => {
  const event = type.collection({
    route: "/events/:slug",
    fields: {
      title: f.text({ required: true }),
      slug: f.slug({ required: true, unique: true }),
      code: f.text(),
      from: f.datetime(),
      to: f.datetime(),
      low: f.number(),
      high: f.number(),
      tags: f.reference("tag", { many: true }),
      host: f.reference("person"),
      body: f.richText(),
    },
  });
  const tag = builtInTypes.tag as TypeDef;
  const person = builtInTypes.person as TypeDef;
  const setup = (must: unknown[], rest: Partial<OwnRule> = {}) => {
    const broker = new Broker({
      db: openDatabase(":memory:"),
      types: { event, tag, person },
      confirmChanges: false,
    });
    broker.saveOwnRule(owner, { type: "event", when: [], must: must as OwnRule["must"], ...rest });
    let n = 0;
    const fixes = (data: Record<string, unknown>) => {
      const slug = `e${n++}`;
      const { id } = broker.createDraft(owner, "event", { title: "Fair", slug, ...data });
      return broker.unmetRules(owner, id).map((u) => u.fix);
    };
    return { broker, fixes };
  };

  it.each([
    ["contains", "fair", "The FAIR", "Market", "“Code” must contain “fair”."],
    ["lacks", "todo", "Done", "A TODO here", "“Code” must not contain “todo”."],
    ["starts", "ab", "ABC", "cab", "“Code” must start with “ab”."],
    ["ends", "é", "cafe\u0301", "cafe", "“Code” must end with “é”."],
    ["looks", "ABC-###", "abc-123", "ABC-12", "“Code” must look like “ABC-###”."],
  ])("matches text: %s", (op, value, good, bad, fix) => {
    const { fixes } = setup([{ field: "code", op, value }]);
    expect(fixes({ code: good })).toEqual([]);
    expect(fixes({ code: bad })).toEqual([fix]);
  });

  it("compares two fields, and needs both", () => {
    const { fixes } = setup([
      { field: "to", op: "after", than: "from" },
      { field: "high", op: "more", than: "low" },
    ]);
    const from = "2026-12-15T10:00:00Z";
    expect(fixes({ from, to: "2026-12-15T12:00:00+01:00", low: 1, high: 2 })).toEqual([]);
    expect(fixes({ from, to: "2026-12-15T10:30:00+01:00", low: 2, high: 2 })).toEqual([
      "“To” must be after “From”.",
      "“High” must be more than “Low”.",
    ]);
    expect(fixes({ from, low: 0, high: 1 })).toEqual(["“To” must be after “From”."]);
  });

  it("counts what's chosen", () => {
    const { broker, fixes } = setup([{ field: "tags", op: "atLeast", value: 2 }]);
    const tags = ["a", "b"].map((t) => broker.createDraft(owner, "tag", { name: t, slug: t }).id);
    expect(fixes({ tags })).toEqual([]);
    expect(fixes({ tags: tags.slice(1) })).toEqual(["“Tags” must have at least 2."]);
    expect(fixes({})).toHaveLength(1);
  });

  it("is happy with one of several", () => {
    const { fixes } = setup(
      [
        { field: "code", op: "filled" },
        { field: "body", op: "filled" },
      ],
      { any: true, when: [{ field: "title", op: "is", value: "Fair" }] },
    );
    expect(fixes({ code: "x" })).toEqual([]);
    expect(fixes({})).toEqual([
      "“Code” must be filled in or “Body” must be filled in, because “Title” is “Fair”.",
    ]);
  });

  it("looks at what's live of an item it points to", () => {
    const { broker, fixes } = setup([{ field: "host.bio", op: "filled" }]);
    const fix = ["“Host”'s “Bio” must be filled in."];
    const { id, versionId } = broker.createDraft(owner, "person", { name: "Ada", bio: "Hi" });
    expect(fixes({ host: id })).toEqual(fix);
    broker.publish(owner, id);
    expect(fixes({ host: id })).toEqual([]);
    expect(fixes({})).toEqual(fix);
    broker.updateDraft(owner, id, { bio: "" }, { baseVersionId: versionId });
    expect(fixes({ host: id })).toEqual([]);
  });

  it.each([
    ["two steps", { field: "host.slug.x", op: "filled" }],
    ["through several items", { field: "tags.name", op: "filled" }],
    ["another kind of field", { field: "high", op: "more", than: "from" }],
    ["itself", { field: "high", op: "more", than: "high" }],
    ["no text", { field: "code", op: "contains", value: " " }],
    ["part of one", { field: "tags", op: "atLeast", value: 0.5 }],
    ["a name every object has", { field: "constructor", op: "filled" }],
  ])("can't go by %s", (_, must) => {
    expect(() => setup([must])).toThrow(expect.objectContaining({ code: "CF-DOC013" }));
  });

  it("matches patterns at once, however they're written", () => {
    expect(looksLike("@@-#*", "xy-1 and more")).toBe(true);
    expect(looksLike("*.pdf", "a.pdf.doc")).toBe(false);
    expect(looksLike("*a*b", "xxaxxbxb")).toBe(true);
    expect(looksLike("", "")).toBe(true);
    const start = performance.now();
    expect(looksLike(`${"*a".repeat(90)}*b`, "a".repeat(20_000))).toBe(false);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
