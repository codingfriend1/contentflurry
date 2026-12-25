import { beforeEach, describe, expect, it } from "vitest";
import { Broker, type CountedEvent, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:o", kind: "user", name: "Owner", roles: ["owner"] };
const plugin = (name: string): Principal => ({ id: `plugin:${name}`, kind: "plugin", name });
const hearts = plugin("hearts");
const once = { onePer: ["browser"] } as const;
const events: Record<string, CountedEvent> = {
  heart: { label: "Hearts", likes: true, ...once },
  stars: { label: "Stars", choices: ["1", "4", "5"], likes: ["5"], ...once },
  why: { label: "Why", choices: ["clear"], ...once },
  shares: { label: "Shares" },
  downloads: { label: "Downloads", details: { file: ["a.pdf", "b.pdf"], plan: ["free"] } },
};

let broker: Broker;
let db: ReturnType<typeof openDatabase>;
let a: string;
let b: string;
let now: Date;
const post = (slug: string) =>
  broker.publish(owner, broker.createDraft(owner, "posts", { title: slug, slug }).id).id;
/** Press something on a page, in a browser when that's known. */
const press = (
  name: string,
  documentId: string,
  browser?: string,
  said: { choice?: string; value?: number; details?: Record<string, string> } = {},
) =>
  broker.insights.record(
    hearts,
    name,
    { documentId, choice: "", value: 1, details: {}, ...said },
    browser ? { browser } : undefined,
  );
const all = (id: string) => broker.insights.now([id], "hearts").get(id);
const mine = (name: string, id: string, browser: string) =>
  broker.insights.recorded(hearts, name, id, { browser });

beforeEach(() => {
  db = openDatabase(":memory:");
  now = new Date("2026-12-01T12:00:00Z");
  broker = new Broker({ db, clock: () => now });
  broker.insights.counted = () => [{ plugin: "hearts", events }];
  a = post("a");
  b = post("b");
});

describe("events", () => {
  it("count each visitor once on each page, and let them change or take it back", () => {
    for (const who of ["one", "two", "one"]) press("stars", a, who, { choice: "4" });
    press("stars", a, "two", { choice: "5" });
    expect(all(a)).toMatchObject({ likes: 1, events: { "hearts:stars": { 4: 1, 5: 1 } } });
    expect(mine("stars", a, "two")).toBe("5");
    broker.insights.undo(hearts, "stars", a, { browser: "two" });
    // Twice changes nothing.
    broker.insights.undo(hearts, "stars", a, { browser: "two" });
    expect(all(a)).toMatchObject({ likes: 0, events: { "hearts:stars": { 4: 1 } } });
    expect(mine("stars", a, "two")).toBeNull();
    // Another plugin's are its own.
    expect(broker.insights.recorded(plugin("other"), "stars", a, { browser: "one" })).toBeNull();
  });

  it("add up by day, and never go below 0", () => {
    press("shares", a, undefined, { value: 5 });
    now = new Date("2026-12-02T12:00:00Z");
    press("shares", a, undefined, { value: -2 });
    const days = () => broker.insights.group({ plugin: "hearts", name: "shares" }, "day");
    expect(days()).toEqual([
      { key: "2026-12-01", n: 5 },
      { key: "2026-12-02", n: -2 },
    ]);
    press("shares", a, undefined, { value: -9 });
    expect(all(a)?.events["hearts:shares"]).toBeUndefined();
    expect(days()[1]).toEqual({ key: "2026-12-02", n: -5 });
  });

  it("keep details apart, so nothing says which happened together", () => {
    const file = (name: string) => ({ details: { file: name, plan: "free" } });
    press("downloads", "", undefined, file("a.pdf"));
    press("downloads", "", undefined, file("b.pdf"));
    press("downloads", a, undefined, file("b.pdf"));
    const by = (what: string) =>
      broker.insights.group({ plugin: "hearts", name: "downloads" }, what);
    expect(by("details.file")).toEqual([
      { key: "b.pdf", n: 2 },
      { key: "a.pdf", n: 1 },
    ]);
    expect(by("details.plan")).toEqual([{ key: "free", n: 3 }]);
    // What's about the whole site isn't about a page.
    expect(by("page")).toEqual([{ key: a, n: 1 }]);
    broker.insights.rank();
    expect(db.popularity.find({ documentId: "" }).any()).toBe(false);
  });

  it("can't tell that two are from the same visitor, and keep no time beside who", () => {
    press("heart", a, "a-browsers-own-number");
    press("heart", b, "a-browsers-own-number");
    press("why", a, "a-browsers-own-number", { choice: "clear" });
    const rows = db.prepare("SELECT * FROM event_marks").all() as Record<string, string>[];
    expect(new Set(rows.map((r) => r.mark)).size).toBe(3);
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual([
      "choice",
      "details",
      "document_id",
      "mark",
      "name",
      "plugin",
      "value",
    ]);
    expect(JSON.stringify(rows)).not.toContain("a-browsers-own-number");
  });

  it("forget what a member did with their account, but not how often it happened", () => {
    const sam = { member: "9d0c6c8e-3a80-4a6b-8a50-111111111111" };
    const said = { documentId: a, choice: "", value: 1, details: {} };
    broker.insights.record(hearts, "heart", said, sam);
    broker.insights.record(hearts, "heart", said, sam);
    expect(broker.insights.ofMember(sam.member)).toEqual([
      { plugin: "hearts", event: "heart", page: "a", choice: "" },
    ]);
    broker.insights.forgetMember(sam.member);
    expect(broker.insights.recorded(hearts, "heart", a, sam)).toBeNull();
    expect(all(a)?.events).toEqual({ "hearts:heart": 1 });
  });

  it("count once a day without a cookie when the owner turns that on, and forget the next day", () => {
    const said = { documentId: a, choice: "", value: 1, details: {} };
    const ann = { day: "203.0.113.7\nFirefox" };
    broker.insights.turnDays(owner, true);
    broker.insights.record(hearts, "shares", said, ann);
    broker.insights.record(hearts, "shares", said, ann);
    broker.insights.record(hearts, "shares", said, { day: "203.0.113.8\nFirefox" });
    expect(all(a)?.events["hearts:shares"]).toBe(2);
    const marks = () => db.eventMarks.all().map(({ mark }) => mark);
    expect(marks()).toHaveLength(2);
    expect(marks().join()).not.toContain("203");
    press("heart", a, "browser");
    now = new Date("2026-12-02T12:00:00Z");
    broker.insights.rank();
    // Only the browser's own is left.
    expect(marks()).toHaveLength(1);
    broker.insights.record(hearts, "shares", said, ann);
    expect(all(a)?.events["hearts:shares"]).toBe(3);
    broker.insights.turnDays(owner, false);
    expect(marks()).toHaveLength(1);
  });

  it("are only for what's live, and go when the page is deleted for good", () => {
    const draft = broker.createDraft(owner, "posts", { title: "c", slug: "c" }).id;
    expect(press("heart", draft, "one")).toBe(false);
    for (const who of ["one", "two"]) press("heart", b, who);
    press("heart", a, "one");
    const top = () =>
      broker.insights
        .forOwner(owner, { plugin: "hearts", name: "heart" }, 5)
        .map((x) => [x.id, x.total]);
    expect(top()).toEqual([
      [b, 2],
      [a, 1],
    ]);
    broker.trash.put(owner, b);
    expect(top()).toHaveLength(1);
    broker.trash.purge(owner, [b]);
    expect(broker.insights.now([b]).size).toBe(0);
    expect(db.eventMarks.find({ documentId: b }).any()).toBe(false);
  });

  it("are the plugin's, so nobody else can press, count or clear", () => {
    const said = { documentId: a, choice: "", value: 1, details: {} };
    const heart = { plugin: "hearts", name: "heart" };
    expect(() => broker.insights.record(owner, "heart", said)).toThrow();
    const claude: Principal = { id: "agent:c", kind: "agent", name: "Claude", roles: ["claude"] };
    expect(() => broker.insights.forOwner(claude, heart)).toThrow();
    press("heart", a, "one");
    expect(() => broker.insights.clear(claude, heart)).toThrow();
    expect(() => broker.insights.clear(hearts, heart)).toThrow();
    broker.insights.clear(owner, heart);
    expect(broker.insights.forOwner(owner, heart)).toEqual([]);
    expect(mine("heart", a, "one")).toBeNull();
  });
});
