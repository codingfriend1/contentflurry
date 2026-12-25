import { f, type } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import { Broker, InsightsService, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const agent: Principal = { id: "agent:claude", kind: "agent", name: "Claude", roles: ["claude"] };
const plugin: Principal = {
  id: "plugin:newsletter",
  kind: "plugin",
  name: "newsletter",
  permissions: [
    {
      can: ["create", "write"],
      tables: ["newsletter_subscriber"],
      fields: ["all"],
      whose: "any",
      if: true,
    },
    { can: ["see"], tables: ["newsletter_subscriber"], fields: ["all"], whose: "any", if: true },
  ],
};

function site() {
  return new Broker({
    db: openDatabase(":memory:"),
    types: { newsletter_subscriber: type.collection({ fields: { email: { kind: "text" } } }) },
  });
}

const note = type.collection({
  titleField: "title",
  fields: { title: f.text({ required: true }), slug: f.slug() },
});
const paged = { ...note, route: "/notes/:slug" };

describe("a plugin's types with pages", () => {
  const add = (broker: Broker, p = owner) =>
    broker.createDraft(p, "note", { title: "One", slug: "one" });

  it("are content like any other, at an address the owner can change", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    expect(broker.pluginKinds.set({ note: paged })).toEqual([]);
    expect(broker.isCollected("note")).toBe(false);
    const doc = broker.publish(owner, add(broker).id);
    expect(broker.find(agent, "note")).toHaveLength(1);
    expect(broker.paths.resolve(owner, "/notes/one")).toMatchObject({ kind: "document" });
    broker.addresses.update(owner, { note: "essays" });
    expect(broker.paths.resolve(owner, "/essays/one")).toMatchObject({ doc: { id: doc.id } });
    // Loading the plugin again, as at the next start, changes nothing.
    expect(broker.pluginKinds.set({ note: paged })).toEqual([]);
    expect(broker.types.note?.route).toBe("/essays/:slug");
  });

  it("never open what was stored in private", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    broker.pluginKinds.set({ note });
    add(broker);
    expect(broker.pluginKinds.set({ note: paged })).toEqual(["note"]);
    expect(broker.isCollected("note")).toBe(true);
    expect(broker.types.note?.route).toBeUndefined();
    expect(broker.paths.resolve(owner, "/notes/one").kind).toBe("none");
    expect(() => broker.find(agent, "note", { drafts: true })).toThrow();
  });

  it("leave nothing reachable when the plugin makes them private", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    broker.pluginKinds.set({ note: paged });
    const { id } = broker.publish(owner, add(broker).id);
    broker.pluginKinds.set({ note });
    expect(broker.paths.resolve(owner, "/notes/one").kind).toBe("none");
    expect(broker.isCollected("note")).toBe(true);
    // Kept in the kind's own table now, as it says, without its versions.
    expect(broker.get(owner, id, { drafts: true }).data.title).toBe("One");
    expect(() => broker.history.find(owner, id)).toThrow(/never published/);
    // And it can't go back and forth: what's there now may be private.
    expect(broker.pluginKinds.set({ note: paged })).toEqual(["note"]);
  });
});

describe("private types", () => {
  it("keep personal data away from everyone but the owner and managers", () => {
    const broker = site();
    const sub = broker.createDraft(plugin, "newsletter_subscriber", { email: "a@b.example" });
    expect(broker.find(owner, "newsletter_subscriber", { drafts: true })).toHaveLength(1);
    expect(() => broker.find(agent, "newsletter_subscriber", { drafts: true })).toThrow();
    expect(() => broker.get(agent, sub.id, { drafts: true })).toThrow();
    expect(() =>
      broker.createDraft(agent, "newsletter_subscriber", { email: "x@y.example" }),
    ).toThrow();
    expect(broker.may(agent, "read", "newsletter_subscriber")).toBe(false);
    expect(broker.may(agent, "read", "posts")).toBe(true);
  });

  it("open to an agent only when its role names them", () => {
    const broker = site();
    broker.createDraft(plugin, "newsletter_subscriber", { email: "a@b.example" });
    const allowed: Principal = {
      ...agent,
      permissions: [
        {
          can: ["see"],
          tables: ["newsletter_subscriber"],
          fields: ["all"],
          whose: "any",
          if: true,
        },
      ],
    };
    expect(broker.find(allowed, "newsletter_subscriber", { drafts: true })).toHaveLength(1);
    expect(() =>
      broker.createDraft(allowed, "newsletter_subscriber", { email: "x@y.example" }),
    ).toThrow();
    expect(broker.may(allowed, "read", "newsletter_subscriber")).toBe(true);
  });
});

describe("a plugin's types shown without pages", () => {
  const visitor: Principal = { id: "system:public", kind: "system", name: "Visitor", roles: [] };
  const shown = { ...note, drafts: true };

  it("are content anyone can read once live, with no address", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    expect(broker.pluginKinds.set({ note: shown })).toEqual([]);
    expect(broker.isCollected("note")).toBe(false);
    const draft = broker.createDraft(owner, "note", { title: "One", slug: "one" });
    expect(broker.find(visitor, "note")).toEqual([]);
    broker.publish(owner, draft.id);
    expect(broker.find(visitor, "note").map((d) => d.data.title)).toEqual(["One"]);
    expect(() => broker.find(visitor, "note", { drafts: true })).toThrow();
    expect(broker.paths.resolve(visitor, "/note/one")).toMatchObject({ kind: "none" });
  });

  it("are in the lists of what has the most, without an address, and private ones aren't", async () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    broker.pluginKinds.set({ note: shown, secret: note });
    const events = { hearts: { label: "Hearts" } };
    broker.insights.counted = () => [{ plugin: "hearts", events }];
    const hearts: Principal = { id: "plugin:hearts", kind: "plugin", name: "hearts" };
    const add = (type: string) => {
      const { id } = broker.createDraft(owner, type, { title: type, slug: "one" });
      if (type === "note") broker.publish(owner, id);
      const said = { documentId: id, choice: "", value: 1, details: {} };
      broker.insights.record(hearts, "hearts", said);
      return id;
    };
    const id = add("note");
    add("secret");
    const insights = new InsightsService(broker, owner, { all: true }).client();
    expect(await insights.find({ sort: { "hearts:hearts": -1 } })).toMatchObject([
      { id, title: "note", url: null, "hearts:hearts": 1 },
    ]);
  });

  it("never open what was stored in private", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    broker.pluginKinds.set({ note });
    broker.createDraft(owner, "note", { title: "One", slug: "one" });
    expect(broker.pluginKinds.set({ note: shown })).toEqual(["note"]);
    expect(broker.isCollected("note")).toBe(true);
    expect(broker.find(visitor, "note")).toEqual([]);
    expect(() => broker.find(visitor, "note", { drafts: true })).toThrow();
  });
});
