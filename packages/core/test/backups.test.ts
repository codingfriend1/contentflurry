import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { f, type } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import { pruneBackups } from "../src/data/backups/files.ts";
import { recoverSite } from "../src/data/backups/restore.ts";
import { Broker, ContentFlurryError, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const agent: Principal = {
  id: "agent:claude",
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
    const a = broker.createDraft(owner, "posts", { title: "Kept", slug: "kept" });
    broker.publish(owner, a.id);
    mkdirSync(join(dir, "media", "m1"), { recursive: true });
    writeFileSync(join(dir, "media", "m1", "a.txt"), "hello");
    const backup = broker.backups.create(owner);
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
    broker.createDraft(owner, "posts", { title: "Later", slug: "later" });
    writeFileSync(join(dir, "media", "m1", "a.txt"), "changed");

    const safety = await broker.backups.restore(owner, backup.name);
    expect(safety.reason).toBe("before-restore");
    expect(broker.get(owner, a.id).data.title).toBe("Kept");
    expect(broker.find(owner, "posts", { drafts: true }).map((d) => d.data.title)).toEqual([
      "Kept",
    ]);
    expect(broker.search.find(owner, "kept")[0]?.doc.id).toBe(a.id);
    expect(broker.search.find(owner, "changed")).toHaveLength(0);
    // Media files present are left alone; missing ones come back.
    expect(readFileSync(join(dir, "media", "m1", "a.txt"), "utf8")).toBe("changed");

    // The restore can be undone with the safety copy.
    await broker.backups.restore(owner, safety.name);
    expect(broker.get(owner, a.id).data.title).toBe("Changed");
  });

  it("brings back the parts of the settings that come back, and leaves the rest as they are now", async () => {
    const { dir, broker } = site();
    broker.records.save(owner, "us", 7);
    const db = openDatabase(join(dir, "site.db"));
    const mail = { host: "mail.example.com", password: "locked-before" };
    db.prepare("UPDATE settings SET mail = ?").run(JSON.stringify(mail));
    const backup = broker.backups.create(owner);
    broker.records.save(owner, "us", 10);
    db.prepare("UPDATE settings SET mail = ?").run(
      JSON.stringify({ ...mail, password: "locked-now" }),
    );
    await broker.backups.restore(owner, backup.name);
    expect(broker.records.get().years).toBe(7);
    const now = db.prepare("SELECT mail FROM settings").get() as { mail: string };
    expect(JSON.parse(now.mail).password).toBe("locked-now");
    db.close();
  });

  it("leaves the keys for backups off the server behind on a new server", async () => {
    const { dir, broker } = site();
    broker.records.save(owner, "us", 7);
    const db = openDatabase(join(dir, "site.db"));
    db.prepare("UPDATE settings SET offsite = ?").run(
      JSON.stringify({ bucket: "b", secretKey: "x" }),
    );
    db.close();
    const { name } = broker.backups.create(owner);
    const fresh = mkdtempSync(join(tmpdir(), "cf-recover-"));
    await recoverSite(fresh, join(dir, "backups", name), "a new secret");
    const back = openDatabase(join(fresh, "site.db"));
    const row = back.prepare("SELECT offsite, records FROM settings").get() as Record<
      string,
      string
    >;
    expect(row.offsite).toBeNull();
    expect(JSON.parse(row.records as string)).toEqual({ place: "us", years: 7 });
    back.close();
  });

  it("is never available to AI agents, and refuses names that aren't backups", async () => {
    const { broker } = site();
    await expect(broker.backups.restore(agent, "x")).rejects.toThrow(ContentFlurryError);
    await expect(broker.backups.restore(owner, "../../etc")).rejects.toThrow(ContentFlurryError);
  });

  it("takes the daily backup once a day and prunes old automatic ones", () => {
    let now = new Date("2026-12-01T00:00:00Z");
    const { dir, broker } = site(() => now);
    expect(broker.backups.createDue()?.reason).toBe("daily");
    expect(broker.backups.createDue()).toBeNull();
    broker.backups.create(owner);
    for (let day = 1; day <= 40; day++) {
      now = new Date(Date.UTC(2026, 11, 1 + day));
      broker.backups.createDue();
    }
    const all = broker.backups.find(owner);
    expect(all.filter((b) => b.reason === "manual")).toHaveLength(1);
    const daily = all.filter((b) => b.reason === "daily");
    expect(daily.length).toBeLessThanOrEqual(11);
    expect(daily.length).toBeGreaterThanOrEqual(10);
    expect(pruneBackups(join(dir, "backups"))).toEqual([]);
  });
});

describe("the space backups take", () => {
  const packed = (dir: string, name: string) => join(dir, "backups", name, "site.db.zst");

  it("compresses the database, also one larger than a single piece", async () => {
    const { dir, broker } = site();
    // Random letters hardly compress, so this one takes more than one 16 MB piece.
    const text = randomBytes(15 * 1024 * 1024).toString("base64");
    const a = broker.createDraft(owner, "posts", { title: "Long", slug: "long", excerpt: text });
    const { name } = broker.backups.create(owner);
    expect(readdirSync(join(dir, "backups", name)).sort()).toEqual(["backup.json", "site.db.zst"]);

    const fresh = mkdtempSync(join(tmpdir(), "cf-recover-"));
    await recoverSite(fresh, join(dir, "backups", name), "a new secret");
    const size = statSync(join(fresh, "site.db")).size;
    expect(size).toBeGreaterThan(20 * 1024 * 1024);
    expect(statSync(packed(dir, name)).size).toBeLessThan(size * 0.8);
    const back = new Broker({
      db: openDatabase(join(fresh, "site.db")),
      secret: "a new secret",
    });
    // Nobody is told that something changed the activity log, only because the secret is another.
    expect(back.activity.check(owner)).toMatchObject({ broken: null });
    expect(back.get(owner, a.id, { drafts: true }).data.excerpt === text).toBe(true);

    // With its last piece gone, what's left is still valid Zstandard, but not a whole database.
    const whole = readFileSync(packed(dir, name));
    const lastPiece = whole.lastIndexOf(Buffer.from([0x28, 0xb5, 0x2f, 0xfd]));
    expect(lastPiece).toBeGreaterThan(0);
    truncateSync(packed(dir, name), lastPiece);
    await expect(broker.backups.restore(owner, name)).rejects.toMatchObject({ code: "CF-BAK005" });
  });

  it("counts an image once, however many backups have it", () => {
    let now = new Date("2026-12-14T12:00:00Z");
    const { dir, broker } = site(() => now);
    mkdirSync(join(dir, "media", "m1"), { recursive: true });
    const image = join(dir, "media", "m1", "a.bin");
    writeFileSync(image, Buffer.alloc(1_000_000));
    broker.backups.create(owner);
    now = new Date("2026-12-15T12:00:00Z");
    broker.backups.create(owner);
    expect(broker.backups.space(owner)).toBeLessThan(500_000);
    // Once the site no longer has it, only the backups keep it.
    rmSync(image);
    const space = broker.backups.space(owner);
    expect(space).toBeGreaterThan(1_000_000);
    expect(space).toBeLessThan(1_500_000);
  });

  it("refuses a damaged backup before it changes anything", async () => {
    const { dir, broker } = site();
    broker.createDraft(owner, "posts", { title: "Then", slug: "then" });
    const { name } = broker.backups.create(owner);
    broker.createDraft(owner, "posts", { title: "Now", slug: "now" });
    const whole = readFileSync(packed(dir, name));
    const changed = Buffer.from(whole);
    const middle = Math.floor(changed.length / 2);
    changed.writeUInt8(changed.readUInt8(middle) ^ 1, middle);
    for (const damaged of [changed, whole.subarray(0, -20), Buffer.from("not a backup")]) {
      writeFileSync(packed(dir, name), damaged);
      await expect(broker.backups.restore(owner, name)).rejects.toMatchObject({
        code: "CF-BAK005",
      });
    }
    expect(broker.find(owner, "posts", { drafts: true })).toHaveLength(2);
    expect(readdirSync(join(dir, "backups"))).toEqual([name]);
  });

  it("brings back the items of a kind that's never published, from their own table", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-backup-"));
    const broker = new Broker({
      db: openDatabase(join(dir, "site.db")),
      mediaDir: join(dir, "media"),
      backupDir: join(dir, "backups"),
      types: { message: type.collection({ fields: { text: f.text() } }) },
    });
    const kept = broker.createDraft(owner, "message", { text: "Kept" });
    const backup = broker.backups.create(owner);
    broker.updateDraft(owner, kept.id, { text: "Changed" }, { baseVersionId: "" });
    broker.createDraft(owner, "message", { text: "Later" });
    await broker.backups.restore(owner, backup.name);
    expect(broker.find(owner, "message", { drafts: true }).map((d) => d.data.text)).toEqual([
      "Kept",
    ]);
  });

  it("does two restores asked for at once after each other", async () => {
    const { broker } = site();
    broker.createDraft(owner, "posts", { title: "One", slug: "one" });
    const one = broker.backups.create(owner).name;
    broker.createDraft(owner, "posts", { title: "Two", slug: "two" });
    const two = broker.backups.create(owner).name;
    const [, second] = await Promise.all([
      broker.backups.restore(owner, one),
      broker.backups.restore(owner, two),
    ]);
    expect(broker.find(owner, "posts", { drafts: true })).toHaveLength(2);
    expect(second.documents).toBe(1);
  });

  it("keeps the backup being restored while it clears out old ones", async () => {
    let day = 1;
    const { broker } = site(() => new Date(Date.UTC(2026, 11, day)));
    const oldest = broker.backups.create(owner, "before-restore").name;
    for (day = 2; day <= 5; day++) broker.backups.create(owner, "before-restore");
    await broker.backups.restore(owner, oldest);
    expect(broker.backups.find(owner).map((b) => b.name)).toContain(oldest);
  });
});

describe("version retention", () => {
  it("keeps the newest versions plus the live one and the draft", () => {
    const { broker } = site();
    const d = broker.createDraft(owner, "posts", { title: "v1", slug: "s" });
    broker.publish(owner, d.id);
    const liveVersion = broker.get(owner, d.id).versionId;
    let v = liveVersion;
    for (let i = 2; i <= 8; i++)
      v = broker.updateDraft(owner, d.id, { title: `v${i}` }, { baseVersionId: v }).versionId;
    const history = broker.history.find(owner, d.id);
    expect(history.length).toBe(4);
    expect(history.map((h) => h.id)).toContain(liveVersion);
    expect(history[0]?.id).toBe(v);
    expect(broker.get(owner, d.id).data.title).toBe("v1");
    expect(broker.get(owner, d.id, { drafts: true }).data.title).toBe("v8");
  });
});

it("leaves no partial backup behind", () => {
  const { dir, broker } = site();
  broker.backups.create(owner);
  expect(existsSync(join(dir, "backups"))).toBe(true);
  expect(broker.backups.find(owner).every((b) => !b.name.endsWith(".partial"))).toBe(true);
});
