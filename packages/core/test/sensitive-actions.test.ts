import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal, siteTheme } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
// The same people in a session that hasn't confirmed lately.
const stale: Principal = { ...owner, confirmed: false };
const claude: Principal = {
  id: "agent:claude",
  kind: "agent",
  name: "Claude",
  permissions: [
    { can: ["write"], tables: ["pages"], fields: ["published"], whose: "any", if: true },
    { can: ["write"], tables: ["posts"], fields: ["published"], whose: "any", if: true },
  ],
};
const asks = expect.objectContaining({ code: "CF-AUTH008" });

let broker: Broker;
let time: number;
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "cf-sensitive-"));
  time = Date.parse("2026-12-15T12:00:00Z");
  broker = new Broker({
    db: openDatabase(join(dir, "site.db")),
    backupDir: join(dir, "backups"),
    clock: () => new Date(time),
  });
  broker.principal(owner);
});

const draft = (type: "pages" | "posts", slug: string) =>
  broker.createDraft(owner, type, { title: slug, slug });

describe("actions that ask for a passkey", () => {
  it("asks only before the chosen ones, however they're reached", async () => {
    const [a, b, post] = [draft("pages", "a"), draft("pages", "b"), draft("posts", "c")];
    broker.publish(stale, a.id);
    broker.sensitiveActions.set(owner, ["publish pages", "publish themes"]);
    expect(() => broker.publish(stale, b.id)).toThrow(asks);
    expect(() => broker.unpublish(stale, a.id)).toThrow(asks);
    expect(() => broker.schedule.publishAt(stale, b.id, new Date(time + 60_000))).toThrow(asks);
    await expect(broker.extensions.use(stale, "theme", siteTheme, null)).rejects.toThrow(asks);
    // Everything else goes on as before, and so do these once confirmed.
    broker.publish(stale, post.id);
    broker.updateDraft(stale, b.id, { title: "B" }, { baseVersionId: b.versionId });
    broker.publish(owner, b.id);
    broker.sensitiveActions.set(owner, []);
    broker.unpublish(stale, a.id);
  });

  it("leaves them to people, whatever Claude was granted", () => {
    const page = draft("pages", "a");
    broker.sensitiveActions.set(owner, ["publish pages"]);
    expect(() => broker.publish(claude, page.id)).toThrow(
      expect.objectContaining({ code: "CF-AUTH009" }),
    );
    expect(broker.may(claude, "publish", { id: page.id })).toBe(false);
    broker.publish(claude, draft("posts", "b").id);
  });

  it("doesn't let an unconfirmed edit ride along with a schedule, and a confirmed schedule still runs", () => {
    broker.sensitiveActions.set(owner, ["publish pages"]);
    const [a, b] = [draft("pages", "a"), draft("pages", "b")];
    for (const d of [a, b]) broker.schedule.publishAt(owner, d.id, new Date(time + 60_000));
    broker.updateDraft(stale, a.id, { title: "Changed" }, { baseVersionId: a.versionId });
    expect(broker.schedule.of(owner, a.id)).toBeNull();
    time += 120_000;
    expect(broker.schedule.publishDue()).toEqual([{ id: b.id, published: true }]);
  });

  it("can only be changed by someone confirmed who manages roles, and never turns off the fixed ones", () => {
    expect(() => broker.sensitiveActions.set(stale, [])).toThrow(asks);
    const editor: Principal = { id: "user:e", kind: "user", name: "E", roles: ["editor"] };
    expect(() => broker.sensitiveActions.set(editor, [])).toThrow();
    expect(() => broker.sensitiveActions.set(owner, ["manage people"])).toThrow();
    expect(broker.sensitiveActions.list(owner).map((a) => a.on)).not.toContain("people");
    expect(() => broker.invites.create(stale, { name: "S", roles: ["manager"] })).toThrow(asks);
  });

  it("keeps today's choices through a restore", async () => {
    const before = broker.backups.create(owner);
    broker.sensitiveActions.set(owner, ["delete pages"]);
    await broker.backups.restore(owner, before.name);
    expect(broker.sensitiveActions.list(owner).filter((a) => a.asks)).toEqual([
      { verb: "delete", on: "pages", asks: true },
    ]);
  });
});
