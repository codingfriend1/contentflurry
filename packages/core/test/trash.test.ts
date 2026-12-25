import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal, trashDays } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const author: Principal = {
  id: "user:sam",
  kind: "user",
  name: "Sam",
  permissions: [
    {
      can: ["create", "write", "delete"],
      tables: ["posts"],
      fields: ["all"],
      whose: "own",
      if: true,
    },
  ],
};
const agent: Principal = {
  id: "agent:x",
  kind: "agent",
  name: "X",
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
const site: Principal = {
  id: "system:r",
  kind: "system",
  name: "S",
  permissions: [
    {
      can: ["see"],
      tables: ["all"],
      fields: ["all"],
      whose: "any",
      if: { published: true },
    },
  ],
};

let now: Date;
let broker: Broker;
beforeEach(() => {
  now = new Date("2026-12-15T10:00:00Z");
  broker = new Broker({
    db: openDatabase(join(mkdtempSync(join(tmpdir(), "cf-trash-")), "site.db")),
    clock: () => now,
  });
});

const post = (title: string, slug: string, by = owner) =>
  broker.createDraft(by, "posts", { title, slug });

describe("the trash", () => {
  it("brings a live page back as a draft, with its history and no old schedule", () => {
    const doc = post("Hello", "hello");
    broker.publish(owner, doc.id);
    const edited = broker.updateDraft(
      owner,
      doc.id,
      { title: "Hello again" },
      { baseVersionId: doc.versionId },
    );
    broker.schedule.publishAt(owner, doc.id, new Date("2026-12-16T10:00:00Z"));
    broker.trash.put(owner, doc.id);
    expect(broker.trash.find(owner)).toEqual([
      {
        id: doc.id,
        type: "posts",
        title: "Hello again",
        wasLive: true,
        deletedAt: "2026-12-15T10:00:00.000Z",
        goesAt: "2027-01-14T10:00:00.000Z",
      },
    ]);
    expect(broker.trash.takeOut(owner, doc.id)).toEqual({
      type: "posts",
      slug: "hello",
      moved: false,
    });
    const back = broker.get(owner, doc.id, { drafts: true });
    expect(back).toMatchObject({
      status: "draft",
      versionId: edited.versionId,
      publishedVersionId: null,
    });
    expect(broker.schedule.of(owner, doc.id)).toBeNull();
    expect(broker.find(site, "posts")).toHaveLength(0);
    expect(broker.search.find(site, "hello")).toHaveLength(0);
    broker.publish(owner, doc.id);
    expect(broker.find(site, "posts")).toHaveLength(1);
    expect(() => broker.trash.takeOut(owner, doc.id)).toThrow(
      expect.objectContaining({ code: "CF-DOC010" }),
    );
  });

  it("gives an item the next free address when its own was taken", () => {
    const first = post("One", "same");
    broker.trash.put(owner, first.id);
    post("Two", "same");
    post("Three", "same-2");
    expect(broker.trash.takeOut(owner, first.id)).toMatchObject({ slug: "same-3", moved: true });
    const back = broker.get(owner, first.id, { drafts: true });
    expect(back.slug).toBe("same-3");
    expect(back.data).toMatchObject({ title: "One", slug: "same-3" });
  });

  it("shows people only what they may delete, and lets only people delete forever", () => {
    const theirs = post("Owner's", "owners");
    const own = post("Sam's", "sams", author);
    broker.trash.put(owner, theirs.id);
    broker.trash.put(owner, own.id);
    expect(broker.trash.find(author).map((t) => t.id)).toEqual([own.id]);
    expect(() => broker.trash.takeOut(author, theirs.id)).toThrow();
    expect(() => broker.trash.purge(author, [own.id, theirs.id])).toThrow();
    expect(() => broker.trash.purge(agent, [own.id])).toThrow();
    expect(() => broker.trash.purge({ ...owner, confirmed: false }, [own.id])).toThrow(
      expect.objectContaining({ code: "CF-AUTH008" }),
    );
    expect(broker.trash.find(owner)).toHaveLength(2);
    broker.trash.purge(owner, [theirs.id]);
    expect(broker.trash.find(owner).map((t) => t.id)).toEqual([own.id]);
    // Something that isn't in the trash can't be deleted this way.
    const live = post("Live", "live");
    expect(() => broker.trash.purge(owner, [live.id])).toThrow();
  });

  it(`deletes what has been there for ${trashDays} days, and nothing else`, () => {
    const old = post("Old", "old");
    const kept = post("Kept", "kept");
    const newer = post("Newer", "newer");
    broker.trash.put(owner, old.id);
    now = new Date("2027-01-10T10:00:00Z");
    broker.trash.put(owner, newer.id);
    expect(broker.trash.prune()).toBe(0);
    now = new Date("2027-01-14T10:00:01Z");
    expect(broker.trash.prune()).toBe(1);
    expect(broker.trash.find(owner).map((t) => t.id)).toEqual([newer.id]);
    expect(broker.get(owner, kept.id, { drafts: true }).data.title).toBe("Kept");
    expect(broker.activity.find(owner).entries[0]).toMatchObject({
      action: "content.purge",
      target: old.id,
    });
  });
});
