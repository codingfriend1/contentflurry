import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
let broker: Broker;
beforeEach(() => {
  const db = openDatabase(join(mkdtempSync(join(tmpdir(), "cf-summary-")), "site.db"));
  broker = new Broker({ db });
  broker.principal(owner);
});

describe("a summary of what roles add up to", () => {
  it("lists every line of every role, also from groups, and says which role it's from", () => {
    const pages = broker.saveRole(owner, {
      name: "Pages",
      sentences: [{ can: "write", on: "page" }],
    });
    const group = broker.saveGroup(owner, { name: "News", roles: ["writer"], members: [] });
    const both = broker.accessSummary(owner, { roles: [pages], groups: [group] });
    expect(both.roles).toEqual([pages, "writer"]);
    expect(both.everything).toBe(false);
    expect(both.sentences[0]).toEqual({ role: pages, sentence: { can: "write", on: "page" } });
    expect(both.sentences.slice(1).every((s) => s.role === "writer")).toBe(true);
    expect(broker.accessSummary(owner, { roles: ["manager"] }).everything).toBe(true);
    expect(broker.accessSummary(owner, { roles: [] }).sentences).toEqual([]);
  });

  it("is only for people who manage people", () => {
    const { principal } = broker.acceptInvite(
      broker.createInvite(owner, { name: "Sam", roles: ["editor"] }),
    );
    expect(() => broker.accessSummary(broker.principal(principal), { roles: [] })).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
  });
});
