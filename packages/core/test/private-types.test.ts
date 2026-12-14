import { type } from "@contentflurry/schema";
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
