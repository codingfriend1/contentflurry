import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pruneBackups } from "../src/data/backups.ts";
import { Broker, ContentFlurryError, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
const agent: Principal = { id: "agent:claude", kind: "agent", name: "Claude", grants: ["*"] };

function site(clock = () => new Date("2026-12-14T12:00:00Z")) {
  const dir = mkdtempSync(join(tmpdir(), "cf-backup-"));
  const broker = new Broker({
    db: openDatabase(join(dir, "site.db")),
    mediaDir: join(dir, "media"),
    backupDir: join(dir, "backups"),
    keepVersions: 3,
    clock,
  });
  return { dir, broker };
}

describe("backups", () => {
  it("restores the site exactly as it was, after keeping a copy of the state before", async () => {
    const { dir, broker } = site();
    const a = broker.createDraft(owner, "post", { title: "Kept", slug: "kept" });
    broker.publish(owner, a.id);
    mkdirSync(join(dir, "media", "m1"), { recursive: true });
    writeFileSync(join(dir, "media", "m1", "a.txt"), "hello");
    const backup = broker.backup(owner);
    expect(backup.documents).toBe(1);
    expect(backup.mediaFiles).toBe(1);

    // Change everything after the backup: edit, delete a file, add a post.
    broker.updateDraft(
      owner,
      a.id,
      { title: "Changed" },
      { baseVersionId: broker.get(owner, a.id).versionId },
    );
    broker.publish(owner, a.id);
    broker.createDraft(owner, "post", { title: "Later", slug: "later" });
    writeFileSync(join(dir, "media", "m1", "a.txt"), "changed");

    const safety = await broker.restore(owner, backup.name);
    expect(safety.reason).toBe("before-restore");
    expect(broker.get(owner, a.id).data.title).toBe("Kept");
    expect(broker.query(owner, "post", { drafts: true }).map((d) => d.data.title)).toEqual([
      "Kept",
    ]);
    expect(broker.search(owner, "kept")[0]?.doc.id).toBe(a.id);
    expect(broker.search(owner, "changed")).toHaveLength(0);
    // Media files present are left alone; missing ones come back.
    expect(readFileSync(join(dir, "media", "m1", "a.txt"), "utf8")).toBe("changed");

    // The restore can be undone with the safety copy.
    await broker.restore(owner, safety.name);
    expect(broker.get(owner, a.id).data.title).toBe("Changed");
  });

  it("is never available to AI agents, and refuses names that aren't backups", async () => {
    const { broker } = site();
    await expect(broker.restore(agent, "x")).rejects.toThrow(ContentFlurryError);
    await expect(broker.restore(owner, "../../etc")).rejects.toThrow(ContentFlurryError);
  });

  it("takes the daily backup once a day and prunes old automatic ones", () => {
    let now = new Date("2026-12-01T00:00:00Z");
    const { dir, broker } = site(() => now);
    expect(broker.backupIfDue()?.reason).toBe("daily");
    expect(broker.backupIfDue()).toBeNull();
    broker.backup(owner);
    for (let day = 1; day <= 40; day++) {
      now = new Date(Date.UTC(2026, 11, 1 + day));
      broker.backupIfDue();
    }
    const all = broker.backups(owner);
    expect(all.filter((b) => b.reason === "manual")).toHaveLength(1);
    const daily = all.filter((b) => b.reason === "daily");
    expect(daily.length).toBeLessThanOrEqual(11);
    expect(daily.length).toBeGreaterThanOrEqual(10);
    expect(pruneBackups(join(dir, "backups"))).toEqual([]);
  });
});

describe("version retention", () => {
  it("keeps the newest versions plus the live one and the draft", () => {
    const { broker } = site();
    const d = broker.createDraft(owner, "post", { title: "v1", slug: "s" });
    broker.publish(owner, d.id);
    const liveVersion = broker.get(owner, d.id).versionId;
    let v = liveVersion;
    for (let i = 2; i <= 8; i++)
      v = broker.updateDraft(owner, d.id, { title: `v${i}` }, { baseVersionId: v }).versionId;
    const history = broker.history(owner, d.id);
    expect(history.length).toBe(4);
    expect(history.map((h) => h.id)).toContain(liveVersion);
    expect(history[0]?.id).toBe(v);
    expect(broker.get(owner, d.id).data.title).toBe("v1");
    expect(broker.get(owner, d.id, { draft: true }).data.title).toBe("v8");
  });
});

it("leaves no partial backup behind", () => {
  const { dir, broker } = site();
  broker.backup(owner);
  expect(existsSync(join(dir, "backups"))).toBe(true);
  expect(broker.backups(owner).every((b) => !b.name.endsWith(".partial"))).toBe(true);
});
