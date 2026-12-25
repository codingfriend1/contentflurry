import { describe, expect, it, vi } from "vitest";
import { slips } from "../src/content/search.ts";
import {
  Broker,
  ftsQuery,
  matchEnd,
  matchStart,
  openDatabase,
  type Principal,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const body = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

function site() {
  const broker = new Broker({ db: openDatabase(":memory:") });
  const add = (title: string, text: string, publish = true) => {
    const d = broker.createDraft(owner, "posts", {
      title,
      slug: title.toLowerCase().replace(/\W+/g, "-"),
      body: body(text),
    });
    if (publish) broker.publish(owner, d.id);
    return d;
  };
  return { broker, add };
}

describe("search", () => {
  it("finds published posts by title or body, with stems, prefixes and accents, best first", () => {
    const { broker, add } = site();
    add("Walking in grace", "A long walk through the meaning of freedom.");
    add("Freedom", "Grace gives freedom.");
    add("Café notes", "Notes from a café.");
    add("Secret draft", "Grace, unpublished.", false);

    expect(broker.search.find(owner, "grace").map((r) => r.doc.data.title)).toEqual([
      "Walking in grace",
      "Freedom",
    ]);
    expect(broker.search.find(owner, "walked").map((r) => r.doc.data.title)).toEqual([
      "Walking in grace",
    ]);
    expect(broker.search.find(owner, "free").length).toBe(2);
    expect(broker.search.find(owner, "cafe").map((r) => r.doc.data.title)).toEqual(["Café notes"]);
    const [hit] = broker.search.find(owner, "meaning");
    expect(hit?.snippet).toContain(`${matchStart}meaning${matchEnd}`);
  });

  it("follows unpublishing and deletion, and treats search syntax as plain words", () => {
    const { broker, add } = site();
    const d = add("Hope", "Hope does not disappoint.");
    expect(broker.search.find(owner, "hope")).toHaveLength(1);
    broker.unpublish(owner, d.id);
    expect(broker.search.find(owner, "hope")).toHaveLength(0);
    expect(broker.search.find(owner, 'hope OR "x" NEAR(*')).toHaveLength(0);
    expect(ftsQuery("  ")).toBeNull();
    expect(ftsQuery('a "b" c*')).toBe('"a" "b" "c"*');
  });

  it("indexes existing content the first time a database is opened with search", () => {
    const db = openDatabase(":memory:");
    const first = new Broker({ db });
    const d = first.createDraft(owner, "posts", {
      title: "Peace",
      slug: "peace",
      body: body("Peace."),
    });
    first.publish(owner, d.id);
    db.exec("DELETE FROM search");
    expect(new Broker({ db }).search.find(owner, "peace")).toHaveLength(1);
  });

  const titles = (found: { doc: { data: Record<string, unknown> } }[]) =>
    found.map((r) => r.doc.data.title);

  it("forgives typos, and says the results are only close", () => {
    const { broker, add } = site();
    add("Freedom", "Grace gives freedom and happiness to everyone.");
    add("Walking", "A long walk by the river.");
    for (const typo of ["fredom", "freedmo", "grase", "hapiness", "walknig river"]) {
      const found = broker.search.find(owner, typo);
      expect(found.length, typo).toBe(1);
      expect(found[0]?.close, typo).toBe(true);
    }
    expect(broker.search.find(owner, "fredom")[0]?.snippet).toMatch(/freedom/i);
    expect(broker.search.find(owner, "freedom")[0]?.close).toBe(false);
    // Short words and unlike words aren't guessed at.
    for (const other of ["rvr", "zebra", "xx"])
      expect(broker.search.find(owner, other), other).toEqual([]);
  });

  it("offers pages with some of the words when none has them all", () => {
    const { broker, add } = site();
    add("Sourdough", "How to bake bread at home.");
    add("Gardening", "How to grow roses.");
    const found = broker.search.find(owner, "how to bake rye bread");
    expect(titles(found)).toEqual(["Sourdough"]);
    expect(found[0]?.close).toBe(true);
  });

  it("finds posts by their category's name, also after it's renamed or unpublished", () => {
    const { broker } = site();
    const category = broker.createDraft(owner, "categories", { name: "Recipes", slug: "recipes" });
    broker.publish(owner, category.id);
    const post = broker.createDraft(owner, "posts", {
      title: "Rye loaf",
      slug: "rye-loaf",
      body: body("Flour and water."),
      categories: [category.id],
    });
    broker.publish(owner, post.id);
    expect(titles(broker.search.find(owner, "recipes loaf"))).toEqual(["Rye loaf"]);

    const edited = broker.updateDraft(
      owner,
      category.id,
      { name: "Baking", slug: "recipes" },
      { baseVersionId: category.versionId },
    );
    broker.publish(owner, edited.id);
    expect(titles(broker.search.find(owner, "baking loaf"))).toEqual(["Rye loaf"]);
    broker.unpublish(owner, category.id);
    expect(broker.search.find(owner, "baking").map((r) => r.doc.id)).toEqual([]);
  });

  it("doesn't give away words from pages the searcher can't read", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    const d = broker.createDraft(owner, "posts", {
      title: "Plan",
      slug: "plan",
      body: body("The zeppelin launch."),
    });
    broker.publish(owner, d.id);
    // A plugin reads only what its own approval opens.
    const plugin: Principal = {
      id: "plugin:a",
      kind: "plugin",
      name: "A",
      permissions: [
        { can: ["see"], tables: ["pages"], fields: ["all"], whose: "any", if: { published: true } },
      ],
    };
    expect(broker.search.find(plugin, "zeppelin")).toEqual([]);
    expect(broker.search.find(plugin, "zepelin")).toEqual([]);
  });
});

describe("slips", () => {
  it("counts added, missed, changed and swapped letters, and stops at the limit", () => {
    expect(slips("grace", "grace", 2)).toBe(0);
    expect(slips("grace", "grac", 2)).toBe(1);
    expect(slips("grace", "garce", 2)).toBe(1);
    expect(slips("grace", "brake", 2)).toBe(2);
    expect(slips("grace", "freedom", 2)).toBe(3);
  });
});

describe("search for members with groups (D-212)", () => {
  it("puts a typo right only with words on pages they can open", () => {
    const { broker } = site();
    const d = broker.createDraft(owner, "posts", {
      title: "Letters",
      slug: "letters",
      body: body("The quokka letter"),
    });
    broker.sharing.setAudience(owner, d.id, "members", "donations:supporters");
    broker.publish(owner, d.id);
    const member = (groups: string[]): Principal => ({
      id: "system:render-member",
      kind: "system",
      name: "Member",
      permissions: [
        { can: ["see"], tables: ["*"], fields: ["all"], whose: "any", if: { published: true } },
      ],
      member: true,
      groups,
    });
    const fixed = vi.spyOn(broker.search as unknown as { corrected: () => string[] }, "corrected");
    expect(broker.search.find(member([]), "quokkka")).toEqual([]);
    expect(fixed.mock.results.at(-1)?.value).toEqual(["quokkka"]);
    expect(broker.search.find(member(["donations:supporters"]), "quokkka")).toHaveLength(1);
    expect(fixed.mock.results.at(-1)?.value).toEqual(["quokka"]);
  });
});
