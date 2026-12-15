import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
let broker: Broker;
beforeEach(() => {
  const db = openDatabase(join(mkdtempSync(join(tmpdir(), "cf-summary-")), "site.db"));
  broker = new Broker({ db });
  broker.principal(owner);
});
const of = (type: string, ...choice: Parameters<Broker["accessSummary"]>) =>
  broker.accessSummary(...choice).types.find((t) => t.type === type);

describe("a summary of what roles add up to", () => {
  it("adds roles and groups together, each as far as it reaches", () => {
    const pages = broker.saveRole(owner, { name: "Pages", permissions: ["content:write:page"] });
    const group = broker.saveGroup(owner, { name: "News", roles: ["author"], members: [] });
    expect(of("page", owner, { roles: [pages] })).toMatchObject({ write: "all", publish: "none" });
    const both = broker.accessSummary(owner, { roles: [pages], groups: [group] });
    expect(both.roles).toEqual([pages, "author"]);
    expect(both.everything).toBe(false);
    expect(both.also).toEqual(["media:write"]);
    expect(of("page", owner, { roles: [pages], groups: [group] })).toMatchObject({
      write: "all",
      publish: "shared",
      delete: "own",
    });
    expect(broker.accessSummary(owner, { roles: ["admin"] }).everything).toBe(true);
    expect(of("post", owner, { roles: [] })).toMatchObject({ readDrafts: "none", write: "none" });
  });

  it("leaves out kinds of content that only chosen roles work with", () => {
    expect(of("post", owner, { roles: ["editor"] })).toMatchObject({ write: "all" });
    broker.setTypeAccess(owner, "post", "chosen", false);
    expect(of("post", owner, { roles: ["editor"] })).toMatchObject({ write: "none" });
    expect(of("page", owner, { roles: ["editor"] })).toMatchObject({ write: "all" });
  });

  it("is only for people who manage people", () => {
    const { principal } = broker.acceptInvite(
      broker.createInvite(owner, { name: "Sam", role: "editor" }),
    );
    expect(() => broker.accessSummary(broker.principal(principal), { roles: [] })).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
  });
});
