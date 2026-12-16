import { f, type } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
const agent: Principal = { id: "agent:claude", kind: "agent", name: "Claude" };
const plugin: Principal = {
  id: "plugin:newsletter",
  kind: "plugin",
  name: "newsletter",
  grants: ["content:write:newsletter_subscriber", "content:readDrafts:newsletter_subscriber"],
};

function site() {
  return new Broker({
    db: openDatabase(":memory:"),
    types: { newsletter_subscriber: type.collection({ fields: { email: { kind: "text" } } }) },
    privateTypes: ["newsletter_subscriber"],
  });
}

const note = type.collection({
  title: "title",
  fields: { title: f.text({ required: true }), slug: f.slug() },
});
const paged = { ...note, route: "/notes/:slug" };

describe("a plugin's types with pages", () => {
  const add = (broker: Broker, p = owner) =>
    broker.createDraft(p, "note", { title: "One", slug: "one" });

  it("are content like any other, at an address the owner can change", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    expect(broker.setPluginTypes({ note: paged })).toEqual([]);
    expect(broker.isPrivateType("note")).toBe(false);
    const doc = broker.publish(owner, add(broker).id);
    expect(broker.query(agent, "note")).toHaveLength(1);
    expect(broker.resolvePath(owner, "/notes/one")).toMatchObject({ kind: "document" });
    broker.setAddresses(owner, { note: "essays" });
    expect(broker.resolvePath(owner, "/essays/one")).toMatchObject({ doc: { id: doc.id } });
    // Loading the plugin again, as at the next start, changes nothing.
    expect(broker.setPluginTypes({ note: paged })).toEqual([]);
    expect(broker.types.note?.route).toBe("/essays/:slug");
  });

  it("never open what was stored in private", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    broker.setPluginTypes({ note });
    broker.publish(owner, add(broker).id);
    expect(broker.setPluginTypes({ note: paged })).toEqual(["note"]);
    expect(broker.isPrivateType("note")).toBe(true);
    expect(broker.types.note?.route).toBeUndefined();
    expect(broker.resolvePath(owner, "/notes/one").kind).toBe("none");
    expect(() => broker.query(agent, "note", { drafts: true })).toThrow(/allowed/);
  });

  it("leave nothing reachable when the plugin makes them private", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    broker.setPluginTypes({ note: paged });
    broker.publish(owner, add(broker).id);
    broker.setPluginTypes({ note });
    expect(broker.resolvePath(owner, "/notes/one").kind).toBe("none");
    expect(broker.isPrivateType("note")).toBe(true);
    // And it can't go back and forth: what's there now may be private.
    expect(broker.setPluginTypes({ note: paged })).toEqual(["note"]);
  });

  it("can't replace the site's own", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    expect(() => broker.setPluginTypes({ post: paged })).toThrow(/can't redefine/);
  });
});

describe("private types", () => {
  it("keep personal data away from AI agents' default access", () => {
    const broker = site();
    const sub = broker.createDraft(plugin, "newsletter_subscriber", { email: "a@b.example" });
    expect(broker.query(owner, "newsletter_subscriber", { drafts: true })).toHaveLength(1);
    expect(() => broker.query(agent, "newsletter_subscriber", { drafts: true })).toThrow(
      /CF-AUTH001|allowed/,
    );
    expect(() => broker.get(agent, sub.id, { draft: true })).toThrow(/CF-AUTH001|allowed/);
    expect(() =>
      broker.createDraft(agent, "newsletter_subscriber", { email: "x@y.example" }),
    ).toThrow();
    expect(broker.agentMaySee(agent, "newsletter_subscriber")).toBe(false);
    expect(broker.agentMaySee(agent, "post")).toBe(true);
  });

  it("open to an agent only with a grant that names the type", () => {
    const broker = site();
    broker.createDraft(plugin, "newsletter_subscriber", { email: "a@b.example" });
    const allowed = { ...agent, grants: ["content:readDrafts:newsletter_subscriber"] };
    expect(broker.query(allowed, "newsletter_subscriber", { drafts: true })).toHaveLength(1);
    expect(() =>
      broker.createDraft(allowed, "newsletter_subscriber", { email: "x@y.example" }),
    ).toThrow();
    expect(broker.agentMaySee(allowed, "newsletter_subscriber")).toBe(true);
  });
});
