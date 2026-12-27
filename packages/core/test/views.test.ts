import { beforeEach, describe, expect, it } from "vitest";
import type { ViewsSort } from "../src/data/views.ts";
import {
  Broker,
  isRobot,
  openDatabase,
  type Principal,
  type View,
  visitDevice,
  visitFrom,
} from "../src/index.ts";

const owner: Principal = { id: "user:o", kind: "user", name: "Owner", roles: ["owner"] };
const render: Principal = { id: "system:render", kind: "system", name: "Visitor" };

let broker: Broker;
let db: ReturnType<typeof openDatabase>;
let now: Date;
let tags: string[];
let n = 0;

const words = (count: number) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "word ".repeat(count) }] }],
});
const post = (slug: string, day: number, count = 100) =>
  broker.publish(
    owner,
    broker.createDraft(owner, "posts", {
      title: slug,
      slug,
      body: words(count),
      publishedAt: `2026-01-0${day}T00:00:00.000Z`,
    }).id,
  ).id;
const view = (documentId: string | null, more: Partial<View> = {}): View => ({
  id: `view-${++n}`,
  path: "/x",
  documentId,
  seconds: 60,
  depth: 100,
  source: "direct",
  site: "",
  campaign: "",
  cameFrom: "",
  device: "phone",
  ...more,
});
const order = (options: object) =>
  broker.find(render, "posts", options).map((d) => d.data.slug as string);

beforeEach(() => {
  now = new Date("2026-03-01T12:00:00Z");
  tags = [];
  db = openDatabase(":memory:");
  broker = new Broker({ db, clock: () => now });
  broker.onPublicChange((t) => tags.push(...t));
});

describe("views", () => {
  it("counts nothing until the owner wants it, and stops when they don't", () => {
    const a = post("a", 1);
    broker.views.add(view(a));
    broker.views.leaveOut("/x", "robot");
    expect(broker.views.summary(owner)).toEqual({ views: 0, reads: 0, leftOut: 0, pages: [] });
    tags = [];
    broker.views.turn(owner, true);
    // Every page gets the script that counts.
    expect(tags).toEqual(["*"]);
    broker.views.add(view(a));
    broker.views.turn(owner, false);
    broker.views.add(view(a));
    expect(broker.views.summary(owner).views).toBe(1);
    const agent: Principal = { id: "agent:c", kind: "agent", name: "Claude", roles: ["owner"] };
    expect(() => broker.views.turn(agent, true)).toThrow();
    expect(() => broker.views.clear(agent)).toThrow();
  });

  it("tells a view from a read, and a later report changes the same row", () => {
    broker.views.turn(owner, true);
    const long = post("long", 1, 2300);
    const { views } = broker;
    views.add(view(long, { seconds: 29 }));
    expect(views.summary(owner).views).toBe(0);
    const one = view(long, { id: "one", seconds: 30, depth: 90 });
    views.add(one);
    // 2300 words take ten minutes, and a third of that is enough.
    views.add({ ...one, seconds: 199 });
    expect(views.summary(owner)).toMatchObject({ views: 1, reads: 0 });
    views.add({ ...one, seconds: 200, depth: 10 });
    expect(views.summary(owner)).toMatchObject({ views: 1, reads: 1 });
    views.add({ ...one, seconds: 40, depth: 10 });
    expect(db.views.all()).toMatchObject([{ seconds: 200, depth: 90, read: true }]);
    // Skimmed, and a page without a text of its own.
    views.add(view(long, { seconds: 900, depth: 74 }));
    views.add(view(null, { path: "/", seconds: 900 }));
    expect(views.summary(owner)).toMatchObject({ views: 3, reads: 1 });
    // Taken down while someone was still reading.
    const gone = post("gone", 2);
    views.add(view(gone, { id: "two", seconds: 30, depth: 10 }));
    broker.unpublish(owner, gone);
    views.add(view(gone, { id: "two", seconds: 90 }));
    expect(views.summary(owner)).toMatchObject({ views: 4, reads: 1 });
    // One number can't be used for two pages.
    views.add({ ...one, path: "/other", seconds: 999 });
    expect(db.views.find({ id: "one" }).first()?.seconds).toBe(200);
  });

  it("keeps nothing about who it was, or when", () => {
    broker.views.turn(owner, true);
    broker.views.add(view(post("a", 1)));
    expect(Object.keys(db.views.all()[0] ?? {}).sort()).toEqual([
      "cameFrom",
      "campaign",
      "day",
      "depth",
      "device",
      "documentId",
      "id",
      "path",
      "read",
      "seconds",
      "site",
      "source",
    ]);
  });

  it("puts lists in order of what's read and liked most, now and then", () => {
    broker.views.turn(owner, true);
    const [a, b, c] = [post("a", 1), post("b", 2), post("c", 3)] as [string, string, string];
    // Without any, the newest first.
    expect(order({ most: "reads" })).toEqual(["c", "b", "a"]);
    for (const id of [a, a, b]) broker.views.add(view(id));
    expect(order({ most: "reads" })).toEqual(["c", "b", "a"]);
    tags = [];
    broker.insights.rank();
    expect(tags.sort()).toEqual(
      [
        `insights:${a}`,
        `insights:${b}`,
        "insights:by:views",
        "insights:by:visits",
        "insights:by:reads",
      ].sort(),
    );
    expect(order({ most: "reads" })).toEqual(["a", "b", "c"]);
    expect(order({ most: "reads", limit: 1, query: { slug: "b" } })).toEqual(["b"]);
    tags = [];
    broker.insights.rank();
    expect(tags).toEqual([]);

    const stars: Principal = { id: "plugin:stars", kind: "plugin", name: "stars" };
    const give = (documentId: string, choice: string, browser: string) =>
      broker.insights.record(
        stars,
        "given",
        { documentId, choice, value: 1, details: {} },
        { browser },
      );
    give(b, "5", "one");
    give(c, "1", "one");
    give(c, "1", "two");
    broker.insights.rank();
    expect(order({ most: "likes" })).toEqual(["c", "b", "a"]);
    let on = true;
    broker.insights.counted = () =>
      on
        ? [
            {
              plugin: "stars",
              events: {
                given: {
                  label: "Given",
                  choices: ["1", "4", "5"],
                  likes: ["4", "5"],
                  onePer: ["browser"],
                },
              },
            },
          ]
        : [];
    tags = [];
    broker.insights.rank();
    expect(tags.sort()).toEqual(
      [
        `insights:${b}`,
        `insights:${c}`,
        "insights:counted",
        "insights:by:likes",
        "insights:by:stars:given",
      ].sort(),
    );
    const shown = () => broker.insights.shown([c]).get(c)?.events;
    expect(shown()).toEqual({ "stars:given": { 1: 2 } });
    // Pages say the same until it's worked out again.
    give(c, "1", "three");
    expect(shown()).toEqual({ "stars:given": { 1: 2 } });
    expect(order({ most: "likes" })).toEqual(["b", "c", "a"]);
    expect(order({ most: "stars:given" })).toEqual(["c", "b", "a"]);
    // Off, its likes don't count.
    on = false;
    broker.insights.rank();
    expect(shown()).toEqual({});
    expect(order({ most: "likes" })).toEqual(["c", "b", "a"]);
    expect(() => order({ most: "reads; DROP TABLE views" })).toThrow(/can't be in order of/);
  });

  it("forgets old views but not the totals, and everything when asked", () => {
    broker.views.turn(owner, true);
    const a = post("a", 1);
    post("b", 2);
    broker.views.add(view(a));
    broker.views.leaveOut("/x", "many");
    now = new Date("2027-04-04T12:00:00Z");
    expect(broker.views.prune()).toBe(0);
    now = new Date("2027-04-07T12:00:00Z");
    expect(broker.views.prune()).toBe(1);
    expect(db.viewsLeftOut.all()).toEqual([]);
    broker.insights.rank();
    expect(order({ most: "reads" })).toEqual(["a", "b"]);
    broker.views.clear(owner);
    expect(order({ most: "reads" })).toEqual(["b", "a"]);
  });

  it("goes with the page when that's deleted for good", () => {
    broker.views.turn(owner, true);
    const a = post("a", 1);
    broker.views.add(view(a));
    broker.trash.put(owner, a);
    broker.trash.purge(owner, [a]);
    expect(db.views.all()).toEqual([]);
    expect(db.popularity.all()).toEqual([]);
  });
});

describe("where a visit came from", () => {
  const from = (referrer: string, search = "") => visitFrom(referrer, search, "blog.example");
  it("becomes a word or two", () => {
    for (const [referrer, source, site] of [
      ["", "direct", ""],
      ["nonsense", "direct", ""],
      ["https://www.google.co.uk/", "search", "Google"],
      ["https://www.google.com/", "search", "Google"],
      ["https://gemini.google.com/app", "ai", "Gemini"],
      ["https://mail.google.com/mail/u/0", "email", "Gmail"],
      ["android-app://com.google.android.gm/", "email", "Gmail"],
      ["https://l.facebook.com/l.php?u=secret", "social", "Facebook"],
      ["https://t.co/abc", "social", "X"],
      ["https://netflix.com/", "referral", "netflix.com"],
      ["https://www.friend.example/post?me=1", "referral", "friend.example"],
      ["https://notgoogle.com.evil.example/", "referral", "notgoogle.com.evil.example"],
    ] as const)
      expect(from(referrer), referrer).toMatchObject({ source, site, cameFrom: "" });
    expect(from("https://blog.example/a?q=me#x")).toEqual({
      source: "internal",
      site: "",
      campaign: "",
      cameFrom: "/a",
    });
  });

  it("believes the link first, and keeps nothing that could stand for a person", () => {
    expect(from("", "?utm_source=Facebook&utm_campaign=Spring sale")).toMatchObject({
      source: "social",
      site: "Facebook",
      campaign: "Spring sale",
    });
    expect(from("", "?utm_source=weekly&utm_medium=email")).toMatchObject({
      source: "email",
      site: "weekly",
    });
    expect(from("https://t.co/x", "?utm_source=partner")).toMatchObject({
      source: "referral",
      site: "partner",
    });
    for (const mark of ["sam@example.com", "user-1234567", "0123456789abcdef", "a".repeat(61)])
      expect(from("", `?utm_campaign=${mark}&utm_source=${mark}`)).toMatchObject({
        source: "direct",
        site: "",
        campaign: "",
      });
  });
});

it("tells a phone, a tablet and a computer apart, and a robot from a browser", () => {
  const mac =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605 Version/18 Safari/605";
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604";
  expect(visitDevice(mac, false)).toBe("computer");
  expect(visitDevice(mac, true)).toBe("tablet");
  expect(visitDevice(iphone, true)).toBe("phone");
  expect(visitDevice("Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari", true)).toBe("phone");
  expect(visitDevice("Mozilla/5.0 (Linux; Android 15; SM-X910) Safari", true)).toBe("tablet");
  expect(visitDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140", true)).toBe(
    "computer",
  );
  expect([mac, iphone].some(isRobot)).toBe(false);
  for (const robot of ["", "curl/8", "Mozilla/5.0 (compatible; Googlebot/2.1)", "HeadlessChrome/1"])
    expect(isRobot(robot), robot).toBe(true);
});

describe("views in groups", () => {
  it("groups views by day, page, source and how far, for whoever may see readers", () => {
    broker.views.turn(owner, true);
    const a = post("a", 1, 100);
    const b = post("b", 2, 100);
    broker.views.add(view(a, { source: "search", site: "Google" }));
    broker.views.add(view(a, { seconds: 40, depth: 30 }));
    broker.views.add(view(b, { source: "internal", cameFrom: "/a", path: "/b" }));
    now = new Date("2026-03-02T12:00:00Z");
    broker.views.add(view(null, { path: "/tags/x", depth: 50, seconds: 700 }));
    broker.views.leaveOut("/x", "robot");
    const range = { from: "2026-03-01", to: "2026-03-02" };

    expect(broker.views.group(owner, range)).toEqual([
      { key: "all", views: 4, visits: 3, reads: 2, seconds: 215, depth: 70 },
    ]);
    expect(broker.views.group(owner, { ...range, by: "day" }).map((r) => [r.key, r.views])).toEqual(
      [
        ["2026-03-01", 3],
        ["2026-03-02", 1],
      ],
    );
    const pages = broker.views.group(owner, { ...range, by: "page" });
    expect(pages.map((r) => [r.title, r.views, r.reads])).toEqual([
      ["a", 2, 1],
      ["/tags/x", 1, 0],
      ["b", 1, 1],
    ]);
    expect(pages[0]).toMatchObject({ id: a, url: "/blog/a" });
    expect(broker.views.group(owner, { ...range, by: "depthRange" }).map((r) => r.key)).toEqual([
      "100",
      "25-49",
      "50-74",
    ]);
    expect(broker.views.group(owner, { ...range, by: "timeRange" }).map((r) => r.key)).toEqual([
      "0-1",
      "1-3",
      "10+",
    ]);
    const sorted = (sort: ViewsSort) =>
      broker.views.group(owner, { ...range, by: "page", sort }).map((r) => r.title);
    expect(sorted("seconds")[0]).toBe("/tags/x");
    // Of all pages, not only of the ones with the most views, and the most viewed first where it's the same.
    expect(
      broker.views.group(owner, { ...range, by: "page", sort: "readRate", limit: 1 })[0]?.title,
    ).toBe("b");
    expect(sorted("reads")).toEqual(["a", "b", "/tags/x"]);
    expect(() => sorted("path; DROP TABLE views" as never)).toThrow(/can't be sorted by/);
    // What people read after a page.
    expect(
      broker.views.group(owner, { ...range, by: "page", cameFrom: "/a" }).map((r) => r.title),
    ).toEqual(["b"]);
    expect(broker.views.group(owner, { ...range, by: "site", source: "search" })).toEqual([
      { key: "Google", views: 1, visits: 1, reads: 1, seconds: 60, depth: 100 },
    ]);
    expect(broker.views.group(owner, { ...range, by: "leftOut" })).toEqual([
      { key: "robot", views: 1, visits: 0, reads: 0, seconds: 0, depth: 0 },
    ]);
    expect(broker.views.group(owner, { from: "2026-04-01", to: "2026-04-02" })).toEqual([
      { key: "all", views: 0, visits: 0, reads: 0, seconds: 0, depth: 0 },
    ]);

    expect(() => broker.views.group(owner, { from: "March", to: "2026-03-02" })).toThrow(
      /days like/,
    );
    expect(() => broker.views.group(owner, { ...range, by: "person" as "day" })).toThrow(
      /by: "person"/,
    );
    const writer: Principal = { id: "user:w", kind: "user", name: "W", roles: ["writer"] };
    expect(() => broker.views.group(writer, range)).toThrow(/see how often pages are read/);
  });

  it("has every day of a year, and doesn't name pages that aren't open to everyone", () => {
    broker.views.turn(owner, true);
    for (let i = 0; i < 90; i++) {
      now = new Date(Date.UTC(2026, 2, 1 + i, 12));
      broker.views.add(view(null));
    }
    const range = { from: "2026-03-01", to: "2026-12-01" };
    expect(broker.views.group(owner, { ...range, by: "day" })).toHaveLength(90);
    const a = post("a", 1);
    const b = post("b", 2);
    broker.views.add(view(a, { path: "/blog/a" }));
    broker.views.add(view(b, { path: "/blog/b" }));
    broker.sharing.setAudience(owner, a, "team");
    broker.unpublish(owner, b);
    broker.updateDraft(
      owner,
      b,
      { title: "Secret draft" },
      { baseVersionId: broker.get(owner, b, { drafts: true }).versionId },
    );
    const plugin: Principal = {
      id: "plugin:x",
      kind: "plugin",
      name: "x",
      permissions: [{ can: ["see"], tables: ["readers"], fields: ["all"], whose: "any", if: true }],
    };
    const pages = broker.views.group(plugin, { ...range, by: "page" });
    expect(pages.map((row) => [row.title, row.id])).toEqual([
      ["/x", undefined],
      ["/blog/a", undefined],
      ["/blog/b", undefined],
    ]);
    expect(pages.map((row) => row.key)).not.toContain("Secret draft");
    expect(() => broker.views.group(owner, { from: "2026-99-99", to: "2026-99-99" })).toThrow(
      /400 days/,
    );
    expect(
      () =>
        broker.roles.create(owner, {
          name: "Stats",
          description: "",
          permissions: plugin.permissions ?? [],
        }).id,
    ).toThrow(/Owner and Manager/);
  });
});
