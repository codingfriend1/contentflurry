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
  it("lists every line of every role, also from teams, and says which role it's from", () => {
    const pages = broker.roles.create(owner, {
      name: "Pages",
      permissions: [
        { can: ["create", "write"], tables: ["pages"], fields: ["all"], whose: "any", if: true },
      ],
    }).id;
    const team = broker.teams.create(owner, { name: "News", roles: ["writer"], members: [] }).id;
    const both = broker.access.summary(owner, { roles: [pages], teams: [team] });
    expect(both.roles).toEqual([pages, "writer"]);
    expect(both.everything).toBe(false);
    expect(both.permissions[0]).toEqual({
      role: pages,
      permission: {
        can: ["create", "write"],
        tables: ["pages"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
    });
    expect(both.permissions.slice(1).every((s) => s.role === "writer")).toBe(true);
    expect(broker.access.summary(owner, { roles: ["manager"] }).everything).toBe(true);
    expect(broker.access.summary(owner, { roles: [] }).permissions).toEqual([]);
  });

  it("is only for people who manage people", () => {
    const { principal } = broker.invites.accept(
      broker.invites.create(owner, { name: "Sam", roles: ["editor"] }),
    );
    expect(() => broker.access.summary(broker.principal(principal), { roles: [] })).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
  });
});
