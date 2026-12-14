import { describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
const start = new Date("2026-12-14T10:00:00Z");

function site() {
  let now = start.getTime();
  const broker = new Broker({ db: openDatabase(":memory:"), clock: () => new Date(now) });
  return { broker, tick: (ms: number) => (now += ms) };
}

describe("scheduled publishing", () => {
  it("publishes a draft when it's due, not before", () => {
    const { broker, tick } = site();
    const d = broker.createDraft(owner, "post", { title: "Soon", slug: "soon" });
    broker.schedulePublish(owner, d.id, new Date(start.getTime() + 60_000));
    expect(broker.scheduleOf(owner, d.id)?.publishAt).toBe("2026-12-14T10:01:00.000Z");
    tick(59_000);
    expect(broker.publishDue()).toEqual([]);
    expect(broker.get(owner, d.id, { draft: true }).status).toBe("draft");
    tick(1_000);
    expect(broker.publishDue()).toEqual([{ id: d.id, published: true }]);
    expect(broker.get(owner, d.id).status).toBe("published");
    expect(broker.scheduleOf(owner, d.id)).toBeNull();
    expect(broker.publishDue()).toEqual([]);
  });

  it("publishes the owner's later edits, but an agent's edit cancels the schedule", () => {
    const { broker, tick } = site();
    const agent: Principal = { id: "agent:claude", kind: "agent", name: "Claude" };
    const d = broker.createDraft(owner, "post", { title: "Soon", slug: "soon" });
    broker.schedulePublish(owner, d.id, new Date(start.getTime() + 60_000));
    const edited = broker.updateDraft(
      owner,
      d.id,
      { title: "Better" },
      { baseVersionId: d.versionId },
    );
    expect(broker.scheduleOf(owner, d.id)?.versionId).toBe(edited.versionId);
    broker.updateDraft(agent, d.id, { title: "Sneaky" }, { baseVersionId: edited.versionId });
    expect(broker.scheduleOf(owner, d.id)).toBeNull();
    tick(60_000);
    expect(broker.publishDue()).toEqual([]);
    expect(broker.get(owner, d.id, { draft: true }).status).toBe("draft");
  });

  it("skips a due publish whose draft no longer matches", () => {
    const db = openDatabase(":memory:");
    let now = start.getTime();
    const broker = new Broker({ db, clock: () => new Date(now) });
    const d = broker.createDraft(owner, "post", { title: "Soon", slug: "soon" });
    broker.schedulePublish(owner, d.id, new Date(start.getTime() + 60_000));
    db.prepare("UPDATE schedules SET version_id = 'other'").run();
    now += 60_000;
    expect(broker.publishDue()).toEqual([
      { id: d.id, published: false, reason: "the draft changed after it was scheduled" },
    ]);
  });

  it("needs publish rights, a draft and a future time; agents lose schedules when their rights change", () => {
    const { broker } = site();
    const agent: Principal = { id: "agent:claude", kind: "agent", name: "Claude" };
    const d = broker.createDraft(owner, "post", { title: "Soon", slug: "soon" });
    const later = new Date(start.getTime() + 60_000);
    expect(() => broker.schedulePublish(agent, d.id, later)).toThrow(/allowed/);
    expect(() => broker.schedulePublish(owner, d.id, start)).toThrow(/CF-DOC008|future/);
    expect(() => broker.schedulePublish(owner, d.id, new Date("nope"))).toThrow(/CF-DOC008|future/);

    const granted: Principal = { ...agent, grants: ["content:publish:post"] };
    broker.schedulePublish(granted, d.id, later);
    broker.setGrants(owner, agent.id, []);
    expect(broker.scheduleOf(owner, d.id)).toBeNull();

    broker.schedulePublish(owner, d.id, later);
    broker.cancelSchedule(owner, d.id);
    expect(broker.scheduleOf(owner, d.id)).toBeNull();
  });
});
