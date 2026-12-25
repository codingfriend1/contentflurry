import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Broker,
  openDatabase,
  type Principal,
  PublishStopped,
  toProblem,
} from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import {
  describePermission,
  loadPlugin,
  PluginHost,
  pluginTypes,
  testPlugin,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };

function folder(name: string, body: string): string {
  const dir = mkdtempSync(join(tmpdir(), "cf-plugin-"));
  writeFileSync(
    join(dir, "plugin.ts"),
    `import { definePlugin, f } from "@contentflurry/plugin-sdk";
export default definePlugin({ name: "${name}", version: "1.0.0", description: "Tests jobs.",
  content: { note: { fields: { text: f.text() } } }, ${body} });`,
  );
  return dir;
}
const load = (name: string, body: string) => loadPlugin(folder(name, body));
const noteTaker = (on: string, name = "notes") =>
  load(
    name,
    `permissions: [{ can: ["see"], tables: ["posts"] }],
     events: { "${on}": async ({ event, path, content }) => { await content.plugins.${name}.note.create({ text: event.name + " " + (path ?? "") }); } }`,
  );

async function site(...plugins: Awaited<ReturnType<typeof load>>[]) {
  let time = Date.parse("2026-12-15T12:00:00Z");
  const clock = () => new Date(time);
  const broker = new Broker({ db: openDatabase(":memory:"), clock });
  broker.pluginKinds.set(pluginTypes(plugins));
  broker.principal(owner);
  const host = new PluginHost({ broker, plugins, clock, limits: { timeoutMs: 1000 } });
  for (const { info } of plugins) broker.plugins.approve(owner, info.name, info.permissions);
  const work = async () => {
    broker.pluginJobs.runSchedules(
      host.active().flatMap(({ info }) =>
        Object.entries(info.schedules).map(([name, { run: _, ...schedule }]) => ({
          plugin: info.name,
          name,
          schedule,
        })),
      ),
    );
    let ran = 0;
    for (;;) {
      const job = broker.pluginJobs.take(host.active().map((x) => x.info.name));
      if (!job) return ran;
      broker.pluginJobs.finish(job.id, await host.jobs.run(job));
      if (++ran > 50) throw new Error("It never ends");
    }
  };
  const later = (minutes: number) => {
    time += minutes * 60_000;
  };
  const notes = (name = "notes") =>
    broker
      .find(owner, `plugins.${name}.note`, { drafts: true, limit: 100 })
      .map((d) => d.data.text);
  const post = (slug: string) => broker.createDraft(owner, "posts", { title: slug, slug });
  return { broker, host, work, later, notes, post };
}

describe("what a plugin may ask for", () => {
  it("shows what it reacts to and how often it runs, in plain words", async () => {
    const { info } = await load(
      "probe",
      `events: { "posts.published": () => {}, "media.added": () => {} },
       schedules: { a: { every: "day", at: "08:00", run: () => {} }, b: { every: "day", at: "20:00", run: () => {} } }`,
    );
    expect(info.permissions.map((p) => describePermission(p))).toEqual([
      "Do something when your posts go live",
      "Do something when an image is added",
      "Run by itself every day",
    ]);
  });

  it.each([
    ["an unknown event", `events: { "posts.saved": () => {} }`, /no event called "posts.saved"/],
    [
      "the old way to say it",
      `events: { "content.published:posts": () => {} }`,
      /Use "posts.published"/,
    ],
    ["a type where there's none", `events: { "media.added:post": () => {} }`, /no event called/],
    ["a handler by name", `events: { "media.added": "nope" }`, /has to be a function/],
    ["its own data", `events: { "plugins.probe.note.published": () => {} }`, /own data/],
    ["a bad time", `schedules: { a: { every: "day", at: "8am", run: () => {} } }`, /24-hour time/],
    [
      "asking by hand",
      `permissions: ["event:media.added"]`,
      /permissions\.0: it has to be an object/,
    ],
  ])("refuses %s", async (_, body, reason) => {
    await expect(load("probe", body)).rejects.toThrow(reason);
  });
});

describe("reacting to what happens", () => {
  it("hears about its own kind of content, once it's saved, and only while it's on", async () => {
    const { broker, work, notes, post } = await site(await noteTaker("posts.published"));
    const first = post("one");
    broker.publish(owner, broker.createDraft(owner, "pages", { title: "P", slug: "p" }).id);
    expect(await work()).toBe(0);
    broker.publish(owner, first.id);
    expect(notes()).toEqual([]);
    expect(await work()).toBe(1);
    expect(notes()).toEqual(["posts.published /blog/one"]);

    broker.publish(owner, post("two").id);
    const asks = broker.plugins.state("notes").approved;
    broker.plugins.turnOff(owner, "notes");
    broker.publish(owner, post("three").id);
    broker.plugins.approve(owner, "notes", asks);
    expect(await work()).toBe(0);
  });

  it("isn't told before the owner approves it", async () => {
    const { broker, work, post } = await site(await noteTaker("posts.published"));
    broker.plugins.approve(owner, "notes", []);
    broker.publish(owner, post("one").id);
    expect(await work()).toBe(0);
  });

  it("isn't told about members' pages or another plugin's own data", async () => {
    const { broker, work } = await site(
      await noteTaker("*.published"),
      await noteTaker("media.added", "other"),
    );
    const doc = broker.createDraft(owner, "pages", { title: "Club", slug: "club" });
    broker.sharing.setAudience(owner, doc.id, "members");
    broker.publish(owner, doc.id);
    expect(await work()).toBe(0);
  });

  it("stops plugins that keep setting each other off, and never tells one of its own changes", async () => {
    const copier = (name: string) =>
      load(
        name,
        `permissions: [{ can: ["see"], tables: ["posts"] }, { can: ["create", "write"], tables: ["posts"] }, { can: ["write"], tables: ["posts"], fields: ["published"] }],
         events: { "posts.published": async ({ event, content: { posts } }) => {
           await posts.publish((await posts.create({ title: "C", slug: "c-" + event.id })).id); } }`,
      );
    const alone = await site(await copier("one"));
    alone.broker.publish(owner, alone.post("start").id);
    expect(await alone.work()).toBe(1);

    const both = await site(await copier("one"), await copier("two"));
    both.broker.publish(owner, both.post("start").id);
    expect(await both.work()).toBeLessThan(20);
    expect(both.broker.pluginJobs.problems(owner)[0]?.problem).toMatch(/setting each other off/);
  });

  it("tries a failure again, then tells the owner, without turning the plugin off", async () => {
    const { broker, work, later, post } = await site(
      await load("bad", `events: { "posts.published": () => { throw new Error("no luck"); } }`),
    );
    broker.publish(owner, post("one").id);
    expect(await work()).toBe(1);
    expect(await work()).toBe(0);
    for (const minutes of [1, 5, 30]) {
      expect(broker.pluginJobs.problems(owner)).toEqual([]);
      // Tries come back up to a tenth later.
      later(minutes * 1.1);
      expect(await work()).toBe(1);
    }
    expect(broker.pluginJobs.problems(owner)).toMatchObject([
      { plugin: "bad", count: 1, problem: expect.stringContaining("no luck") },
    ]);
    expect(broker.plugins.state("bad")).toMatchObject({ status: "active", failures: 0 });
    broker.pluginJobs.retry(owner, "bad");
    expect(await work()).toBe(1);
    later(31);
    await work();
    broker.plugins.turnOff(owner, "bad");
    broker.pluginJobs.dismiss(owner, "bad");
    expect(broker.pluginJobs.problems(owner)).toEqual([]);
  });

  it("gives up on a job that takes the site down each time", async () => {
    const { broker, later, post } = await site(await noteTaker("posts.published"));
    broker.publish(owner, post("one").id);
    for (let i = 0; i < 4; i++) {
      expect(broker.pluginJobs.take(["notes"])).not.toBeNull();
      expect(broker.pluginJobs.take(["notes"])).toBeNull();
      later(2);
    }
    expect(broker.pluginJobs.take(["notes"])).toBeNull();
    expect(broker.pluginJobs.problems(owner)).toHaveLength(1);
  });
});

describe("telling other plugins", () => {
  const shop = (
    data = `{ email: "the buyer's email", total: "what they paid" }`,
    send = `"order-paid", { email: "a@b.example", total: 25 }`,
  ) =>
    load(
      "shop",
      `sends: { "order-paid": { when: "an order is paid", data: ${data} } },
       actions: { pay: ({ events }) => events.send(${send}) }`,
    );
  const receipts = (name = "receipts") =>
    load(
      name,
      `events: { "shop:order-paid": async ({ event: { name, data }, content }) => {
         await content.plugins.${name}.note.create({ text: name + " " + data.email + " " + data.total }); } }`,
    );

  it("reaches every plugin that listens, with what was declared, in words the owner read", async () => {
    const { host, work, notes } = await site(
      await shop(),
      await receipts(),
      await receipts("stock"),
    );
    expect(host.status("shop").asks.map((a) => a.words)).toEqual([
      "Tell your other plugins when an order is paid, with the buyer's email and what they paid",
    ]);
    expect(host.status("receipts").asks.map((a) => a.words)).toEqual([
      "Hear from the shop plugin when an order is paid, with the buyer's email and what they paid",
    ]);
    await host.call("shop", "actions/pay", {});
    expect(await work()).toBe(2);
    expect(notes("receipts")).toEqual(["shop:order-paid a@b.example 25"]);
    expect(notes("stock")).toHaveLength(1);
    host.remove("shop");
    expect(host.status("receipts").asks[0]?.words).toMatch(/isn't on your site/);
  });

  it("works when nobody listens, and refuses what wasn't declared", async () => {
    const quiet = await site(await shop());
    await quiet.host.call("shop", "actions/pay", {});
    expect(await quiet.work()).toBe(0);
    const more = await site(await shop(`{ total: "what they paid" }`));
    await expect(more.host.call("shop", "actions/pay", {})).rejects.toThrow(
      /"email" isn't in what/,
    );
    const other = await site(await shop("{}", `"order-lost"`));
    await expect(other.host.call("shop", "actions/pay", {})).rejects.toThrow(
      /"order-lost" isn't in/,
    );
  });

  it("asks again when a plugin starts to share more", async () => {
    const { broker, host } = await site(
      await shop(`{ total: "what they paid" }`, `"order-paid", { total: 1 }`),
    );
    expect(host.isActive("shop")).toBe(true);
    host.save(await shop());
    expect(host.isActive("shop")).toBe(false);
    broker.plugins.approve(owner, "shop", host.status("shop").plugin.info.permissions);
    expect(host.isActive("shop")).toBe(true);
  });

  it("can't send for another plugin, hear itself, or flood the site", async () => {
    const { broker, host } = await site(
      await load(
        "noisy",
        `sends: { hi: { when: "it says hi" } },
         actions: { run: async ({ events }) => { for (let i = 0; i < 30; i++) await events.send("hi"); } }`,
      ),
    );
    await expect(host.call("noisy", "actions/run", {})).rejects.toThrow(/20 events at most/);
    expect(() => broker.pluginJobs.say(owner, "order-paid", {})).toThrow();
    await expect(load("probe", `events: { "probe:hi": () => {} }`)).rejects.toThrow(
      /its own events/,
    );
  });

  it("isn't confused by data that looks like content, and stops a loop", async () => {
    const pong = (me: string, other: string) =>
      load(
        me,
        `sends: { hit: { when: "it hits", data: { type: "a word", id: "a number" } } }, 
         events: { "${other}:hit": ({ events }) => events.send("hit", { type: "posts", id: "1" }) }`,
      );
    const { broker, host, work } = await site(
      await pong("ping", "pong"),
      await pong("pong", "ping"),
    );
    await host.call("ping", "events/pong:hit", {});
    expect(await work()).toBe(5);
    expect(broker.pluginJobs.problems(owner)[0]?.problem).toMatch(/setting each other off/);
  });

  it("can be tested by the plugin's own tests", async () => {
    const dir = folder(
      "relay",
      `sends: { passed: { when: "it passes one on", data: { email: "the email" } } },
       events: { "shop:order-paid": ({ event, events }) => events.send("passed", { email: event.data.email }) }`,
    );
    const plugin = await testPlugin(dir);
    await plugin.happen("shop:order-paid", { email: "a@b.example" });
    expect(plugin.sent()).toEqual([{ event: "passed", data: { email: "a@b.example" } }]);
  });
});

describe("checking before something is published", () => {
  const rule = (body: string, on = "publish:posts") =>
    load(
      "rule",
      `permissions: [{ can: ["see"], tables: ["posts"] }],
       before: { "${on}": async ({ doc, content, people }) => { ${body} } }`,
    );
  const cover = `if (doc.title !== "Good") return "Call it Good.";`;
  const stopped = expect.objectContaining({ code: "CF-PLG014" });

  it("warns a person first, and never stops anyone", async () => {
    const { broker, host, post } = await site(await rule(cover));
    expect(
      host
        .status("rule")
        .asks.map((a) => a.words)
        .join(),
    ).toMatch(/Check your posts before publishing, and warn/);
    const doc = post("bad");
    expect(() => broker.publish(owner, doc.id, { heed: true })).toThrow(
      /“bad” isn't published yet, because there's a warning. The rule plugin says: Call it Good/,
    );
    expect(broker.get(owner, doc.id, { drafts: true }).publishedVersionId).toBeNull();
    // Not a fault of the server, to a tool that uses the API.
    expect(toProblem(new PublishStopped(doc.id, "bad", [])).status).toBe(409);
    expect(broker.publishing.warnings(owner, doc.id)).toMatchObject([
      { plugin: "rule", reasons: ["Call it Good."] },
    ]);
    const claude: Principal = {
      id: "agent:c",
      kind: "agent",
      name: "Claude",
      permissions: [
        {
          can: ["see", "create", "write", "delete", "share"],
          tables: ["all"],
          fields: ["all", "published"],
          whose: "any",
          if: true,
        },
      ],
    };
    const editor: Principal = { id: "user:e", kind: "user", name: "E", roles: ["editor"] };
    for (const [i, p] of [claude, editor, owner].entries())
      expect(broker.publish(p, post(`bad-${i}`).id).publishedVersionId).not.toBeNull();
    expect(JSON.stringify(broker.activity.find(owner))).toContain(
      "The rule plugin says: Call it Good",
    );

    const good = broker.createDraft(owner, "posts", { title: "Good", slug: "good" });
    const page = broker.createDraft(owner, "pages", { title: "bad", slug: "pages" });
    for (const { id } of [good, page]) broker.publish(owner, id, { heed: true });
    broker.plugins.turnOff(owner, "rule");
    broker.publish(owner, doc.id, { heed: true });
  });

  it.each([
    ["throws", `throw new Error("oops");`, /oops/],
    ["never ends", "for (;;) {}", /too long/],
    ["answers something else", "return { no: true };", /return its reasons as text/],
    [
      "tries to change something",
      `await content.plugins.rule.note.create({ text: "x" });`,
      /can only read/,
    ],
    [
      "tries to pass it on",
      `await people.staff.find({ query: { role: "owner" } }).email({ subject: "a", text: "b" });`,
      /can only read/,
    ],
  ])("lets it through when the check %s, and says so", async (_, body, why) => {
    const { broker, work, post } = await site(await rule(body));
    expect(broker.publish(owner, post("one").id).publishedVersionId).not.toBeNull();
    const [problem] = broker.pluginJobs.problems(owner);
    expect(problem?.problem).toMatch(why);
    expect(problem?.problem).toContain("“one”");
    expect(broker.plugins.state("rule").status).toBe("active");
    broker.pluginJobs.retry(owner, "rule");
    expect(await work()).toBe(0);
    expect(broker.pluginJobs.problems(owner)).toEqual([]);
  });

  it("can ask for another page to be live first", async () => {
    const { broker, post } = await site(
      await rule(
        `if (doc.slug === "two" && !(await content.posts.get({ query: { slug: "one" } }))) return ["Publish “one” first."];`,
      ),
    );
    const [one, two] = [post("one"), post("two")];
    expect(() => broker.publish(owner, two.id, { heed: true })).toThrow(/Publish “one” first/);
    broker.publish(owner, one.id);
    broker.publish(owner, two.id, { heed: true });
  });

  it("lets a scheduled post go live, and tells the owner until it's dealt with", async () => {
    const { broker, later, post } = await site(await rule(cover));
    const doc = post("late");
    broker.schedule.publishAt(owner, doc.id, new Date("2026-12-15T13:00:00Z"));
    later(61);
    expect(broker.schedule.publishDue()).toMatchObject([{ published: true }]);
    const why = expect.stringContaining("Call it Good");
    expect(broker.publishing.troubles(owner)).toMatchObject([{ id: doc.id, live: true, why }]);
    later(8 * 24 * 60);
    expect(broker.publishing.troubles(owner)).toEqual([]);
  });

  it("waits for approval, never covers settings, and can be tested", async () => {
    const { broker, post } = await site(await rule(`return "No.";`, "publish:*"));
    broker.publish(owner, broker.createDraft(owner, "branding", { title: "S" }).id);
    const doc = post("one");
    expect(() => broker.publish(owner, doc.id, { heed: true })).toThrow(stopped);
    broker.plugins.approve(owner, "rule", []);
    broker.publish(owner, doc.id, { heed: true });
    await expect(load("probe", `before: { "save:post": () => {} }`)).rejects.toThrow(
      /use "publish:posts"/,
    );
    const plugin = await testPlugin(
      folder(
        "probe",
        `before: { "publish:posts": ({ doc }) => doc.cover ? undefined : "Add a cover." }`,
      ),
    );
    expect(plugin.check("posts", {})).toEqual(["Add a cover."]);
    expect(plugin.check("posts", { cover: "x" })).toEqual([]);
  });
});

describe("suggesting rules for publishing", () => {
  it("offers them while it's on, and what the owner decided stays", async () => {
    const plugin = await load(
      "helper",
      `suggests: {
         titled: { type: "posts", must: [{ field: "title", op: "shorter", value: 5 }] },
         topic: { type: "posts", must: [{ field: "categories", op: "oneOf" }] },
         elsewhere: { type: "recipe", must: [{ field: "time", op: "filled" }] },
       }`,
    );
    const { broker, post } = await site(plugin);
    const rules = () => broker.rules.find(owner).filter((r) => !r.ready);
    expect(rules()).toMatchObject([
      { id: "plugin:helper:titled", level: "waiting", from: "helper", broken: null },
      { id: "plugin:helper:topic", level: "waiting", broken: "“Categories” needs a value" },
    ]);
    const long = post("long-title");
    broker.publish(owner, long.id);

    broker.rules.set(owner, { "plugin:helper:titled": "stop", "plugin:helper:topic": "off" });
    expect(rules()).toMatchObject([
      { level: "stop", from: "helper" },
      { level: "off", from: "helper" },
    ]);
    broker.plugins.turnOff(owner, "helper");
    expect(rules()).toHaveLength(2);
    expect(() => broker.publish(owner, post("another").id)).toThrow(/shorter than 5 letters/);
  });

  it("can't suggest one that isn't a rule", async () => {
    const one = (must: string) =>
      load("helper", `suggests: { a: { type: "posts", must: ${must} } }`);
    await expect(one("[]")).rejects.toThrow(/suggests.a.must/);
    await expect(one(`[{ field: "title", op: "matches", value: "x" }]`)).rejects.toThrow(
      /suggests/,
    );
    await expect(one(`[{ field: "title", op: "filled", text: "Hi" }]`)).rejects.toThrow(/suggests/);
  });
});

describe("running on a schedule", () => {
  const daily = () =>
    load(
      "daily",
      `schedules: { hello: { every: "day", at: "08:00", run: async ({ event, content }) => {
         await content.plugins.daily.note.create({ text: event.name + " " + event.at }); } } }`,
    );

  it("runs at that time on the site's clock, and catches up once after the site was off", async () => {
    const { broker, work, later, notes } = await site(await daily());
    const settings = broker.createDraft(owner, "branding", {
      title: "S",
      timezone: "America/New_York",
    });
    broker.publish(owner, settings.id);
    expect(await work()).toBe(0);
    // Noon UTC is 7 in New York.
    expect(broker.pluginJobs.nextRuns(owner, "daily")).toEqual([
      { name: "hello", at: "2026-12-15T13:00:00.000Z" },
    ]);
    later(59);
    expect(await work()).toBe(0);
    later(1);
    expect(await work()).toBe(1);
    expect(await work()).toBe(0);
    later(5 * 24 * 60);
    expect(await work()).toBe(1);
    expect(notes("daily")).toHaveLength(2);
  });

  it("doesn't catch up on what a plugin missed while it was off", async () => {
    const { broker, work, later } = await site(await daily());
    await work();
    broker.plugins.turnOff(owner, "daily");
    later(3 * 24 * 60);
    broker.plugins.approve(owner, "daily", ["schedule:day"]);
    expect(await work()).toBe(0);
    later(24 * 60);
    expect(await work()).toBe(1);
  });
});

it("a plugin's own tests can make things happen and run its schedules", async () => {
  const dir = folder(
    "probe",
    `permissions: [{ can: ["see"], tables: ["posts"] }],
     events: { "posts.published": async ({ doc, content }) => { await content.plugins.probe.note.create({ text: doc.title }); } },
     schedules: { tidy: { every: "hour", run: async ({ event, content }) => { await content.plugins.probe.note.create({ text: event.name }); } } }`,
  );
  const plugin = await testPlugin(dir);
  await plugin.happen("posts.published", plugin.add("posts", { title: "Hi" }));
  await plugin.run("tidy");
  expect(
    plugin
      .stored("plugins.probe.note")
      .map((n) => n.text)
      .sort(),
  ).toEqual(["Hi", "tidy"]);
  await expect(plugin.run("nope")).rejects.toThrow(/has no schedule called "nope"/);
});
