import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { builtInTypes } from "../src/content/built-in-types.ts";
import {
  type AbilityPermission,
  Broker,
  openDatabase,
  type Permission,
  type Principal,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
let broker: Broker;

beforeEach(() => {
  const mediaDir = mkdtempSync(join(tmpdir(), "cf-abilities-"));
  const backupDir = mkdtempSync(join(tmpdir(), "cf-abilities-backups-"));
  broker = new Broker({ db: openDatabase(":memory:"), types: builtInTypes, mediaDir, backupDir });
  broker.principal(owner);
});

const person = (name: string, ...permissions: Permission[]): Principal => {
  const role = broker.roles.create(owner, { name: `Role of ${name}`, permissions }).id;
  const token = broker.invites.create(owner, { name, roles: [role] });
  return broker.principal(broker.invites.accept(token, { name }).principal);
};
const backsUp = (most: AbilityPermission["limits"]["most"]): AbilityPermission => ({
  can: ["do"],
  abilities: ["backups.make"],
  limits: { ...(most ? { most } : {}), confirm: "none", tell: [] },
});

describe("abilities", () => {
  it("lets a role back up the site, as often as it says", () => {
    const helper = person("Helper", backsUp([{ count: 1, per: "day", each: "person" }]));
    expect(broker.backups.create(helper).name).toBeTruthy();
    expect(() => broker.backups.create(helper)).toThrow(
      expect.objectContaining({
        code: "CF-AUTH017",
        message: "Not allowed to back up the site: it's limited to 1 a day for each person.",
      }),
    );
    // The Owner has no limits.
    broker.backups.create(owner);
    broker.backups.create(owner);
  });

  it("refuses someone whose role doesn't open it, and says so in the activity log", () => {
    const writer = person("Writer", backsUp("any"));
    const other = person("Other", {
      can: ["see"],
      tables: ["posts"],
      fields: ["all"],
      whose: "any",
      if: true,
    });
    broker.backups.create(writer);
    expect(() => broker.backups.create(other)).toThrow(
      expect.objectContaining({ code: "CF-AUTH017" }),
    );
    expect(
      broker.activity
        .find(owner, {})
        .entries.some((e) => e.summary === "Not allowed to back up the site"),
    ).toBe(true);
  });

  it("keeps restoring a backup to the Owner and Managers", () => {
    expect(() =>
      person("Restorer", {
        can: ["do"],
        abilities: ["backups.restore"],
        limits: { confirm: "none", tell: [] },
      }),
    ).toThrow(expect.objectContaining({ code: "CF-AUTH004" }));
  });

  it("refuses a role that leaves out a limit its ability takes", () => {
    expect(() =>
      person("Unlimited", {
        can: ["do"],
        abilities: ["backups.make"],
        limits: { confirm: "none", tell: [] },
      }),
    ).toThrow(expect.objectContaining({ code: "CF-AUTH004" }));
  });
});
