import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:o", kind: "user", name: "Owner", roles: ["owner"] };
const plugin = (name: string): Principal => ({ id: `plugin:${name}`, kind: "plugin", name });
const hearts = plugin("hearts");

let broker: Broker;
let db: ReturnType<typeof openDatabase>;
let a: string;
let b: string;
const post = (slug: string) =>
  broker.publish(owner, broker.createDraft(owner, "posts", { title: slug, slug }).id).id;

beforeEach(() => {
  db = openDatabase(":memory:");
  broker = new Broker({ db });
  broker.insights.counted = () => [
    { plugin: "hearts", votes: ["heart"], polls: { stars: ["5"], why: [] }, tallies: ["shares"] },
  ];
  a = post("a");
  b = post("b");
});

describe("votes", () => {
  it("counts each visitor once on each page, and lets them change or take it back", () => {
    const { votes } = broker;
    for (const who of ["one", "two", "one"]) votes.cast(hearts, "stars", a, "4", who);
    votes.cast(hearts, "stars", a, "5", "two");
    const all = () => broker.insights.now([a], "hearts").get(a);
    expect(all()).toMatchObject({ likes: 1, polls: { "hearts:stars": { 4: 1, 5: 1 } } });
    expect(votes.mine(hearts, "stars", a, "two")).toBe("5");
    votes.cast(hearts, "stars", a, null, "two");
    expect(all()).toMatchObject({ likes: 0, polls: { "hearts:stars": { 4: 1 } } });
    expect(votes.mine(hearts, "stars", a, "two")).toBeNull();
    // Another plugin's are its own.
    expect(votes.mine(plugin("other"), "stars", a, "one")).toBeNull();
  });

  it("can't tell that two are from the same visitor, and keeps nothing else about them", () => {
    broker.votes.cast(hearts, "heart", a, "yes", "one");
    broker.votes.cast(hearts, "heart", b, "yes", "one");
    broker.votes.cast(hearts, "why", a, "clear", "one");
    const rows = db.prepare("SELECT * FROM votes").all() as Record<string, string>[];
    expect(new Set(rows.map((r) => r.voter)).size).toBe(3);
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual([
      "document_id",
      "name",
      "plugin",
      "value",
      "voter",
    ]);
    expect(JSON.stringify(rows)).not.toContain("one");
  });

  it("is only for what's live, and goes when the page is deleted for good", () => {
    const draft = broker.createDraft(owner, "posts", { title: "c", slug: "c" }).id;
    expect(broker.votes.cast(hearts, "heart", draft, "yes", "one")).toBe(false);
    for (const who of ["one", "two"]) broker.votes.cast(hearts, "heart", b, "yes", who);
    broker.votes.cast(hearts, "heart", a, "yes", "one");
    expect(broker.votes.forOwner(owner, "hearts", "heart", 5).map((x) => [x.id, x.total])).toEqual([
      [b, 2],
      [a, 1],
    ]);
    broker.trash(owner, b);
    expect(broker.votes.forOwner(owner, "hearts", "heart", 5)).toHaveLength(1);
    broker.purge(owner, [b]);
    expect(broker.insights.now([b]).size).toBe(0);
  });

  it("is the plugin's, so nobody else can press or count", () => {
    expect(() => broker.votes.cast(owner, "heart", a, "yes", "one")).toThrow();
    const claude: Principal = { id: "agent:c", kind: "agent", name: "Claude", roles: ["claude"] };
    expect(() => broker.votes.forOwner(claude, "hearts", "heart")).toThrow();
    broker.votes.cast(hearts, "heart", a, "yes", "one");
    expect(() => broker.votes.clear(claude, "hearts", "heart")).toThrow();
    expect(() => broker.votes.clear(hearts, "hearts", "heart")).toThrow();
    broker.votes.clear(owner, "hearts", "heart");
    expect(broker.votes.forOwner(owner, "hearts", "heart")).toEqual([]);
  });
});
