import { describe, expect, it } from "vitest";
import {
  Broker,
  ftsQuery,
  matchEnd,
  matchStart,
  openDatabase,
  type Principal,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
const body = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

function site() {
  const broker = new Broker({ db: openDatabase(":memory:") });
  const add = (title: string, text: string, publish = true) => {
    const d = broker.createDraft(owner, "post", {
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

    expect(broker.search(owner, "grace").map((r) => r.doc.data.title)).toEqual([
      "Walking in grace",
      "Freedom",
    ]);
    expect(broker.search(owner, "walked").map((r) => r.doc.data.title)).toEqual([
      "Walking in grace",
    ]);
    expect(broker.search(owner, "free").length).toBe(2);
    expect(broker.search(owner, "cafe").map((r) => r.doc.data.title)).toEqual(["Café notes"]);
    const [hit] = broker.search(owner, "meaning");
    expect(hit?.snippet).toContain(`${matchStart}meaning${matchEnd}`);
  });

  it("follows unpublishing and deletion, and treats search syntax as plain words", () => {
    const { broker, add } = site();
    const d = add("Hope", "Hope does not disappoint.");
    expect(broker.search(owner, "hope")).toHaveLength(1);
    broker.unpublish(owner, d.id);
    expect(broker.search(owner, "hope")).toHaveLength(0);
    expect(broker.search(owner, 'hope OR "x" NEAR(*')).toHaveLength(0);
    expect(ftsQuery("  ")).toBeNull();
    expect(ftsQuery('a "b" c*')).toBe('"a" "b" "c"*');
  });

  it("indexes existing content the first time a database is opened with search", () => {
    const db = openDatabase(":memory:");
    const first = new Broker({ db });
    const d = first.createDraft(owner, "post", {
      title: "Peace",
      slug: "peace",
      body: body("Peace."),
    });
    first.publish(owner, d.id);
    db.exec("DELETE FROM search");
    expect(new Broker({ db }).search(owner, "peace")).toHaveLength(1);
  });
});
