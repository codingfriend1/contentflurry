import { describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const start = new Date("2026-12-14T10:00:00Z");

function site() {
  let now = start.getTime();
  const broker = new Broker({ db: openDatabase(":memory:"), clock: () => new Date(now) });
  return { broker, tick: (ms: number) => (now += ms) };
}

describe("scheduled publishing", () => {
  it("publishes a draft when it's due, not before", () => {
    const { broker, tick } = site();
    const d = broker.createDraft(owner, "posts", { title: "Soon", slug: "soon" });
    broker.schedule.publishAt(owner, d.id, new Date(start.getTime() + 60_000));
    expect(broker.schedule.of(owner, d.id)?.publishAt).toBe("2026-12-14T10:01:00.000Z");
    tick(59_000);
    expect(broker.schedule.publishDue()).toEqual([]);
    expect(broker.get(owner, d.id, { drafts: true }).status).toBe("draft");
    tick(1_000);
    expect(broker.schedule.publishDue()).toEqual([{ id: d.id, published: true }]);
    expect(broker.get(owner, d.id).status).toBe("published");
    expect(broker.schedule.of(owner, d.id)).toBeNull();
    expect(broker.schedule.publishDue()).toEqual([]);
  });

  it("publishes the owner's later edits, but an agent's edit cancels the schedule", () => {
    const { broker, tick } = site();
    const agent: Principal = {
      id: "agent:claude",
      kind: "agent",
      name: "Claude",
      roles: ["claude"],
    };
    const d = broker.createDraft(owner, "posts", { title: "Soon", slug: "soon" });
    broker.schedule.publishAt(owner, d.id, new Date(start.getTime() + 60_000));
    const edited = broker.updateDraft(
      owner,
      d.id,
      { title: "Better" },
      { baseVersionId: d.versionId },
    );
    expect(broker.schedule.of(owner, d.id)?.versionId).toBe(edited.versionId);
    broker.updateDraft(agent, d.id, { title: "Sneaky" }, { baseVersionId: edited.versionId });
    expect(broker.schedule.of(owner, d.id)).toBeNull();
    tick(60_000);
    expect(broker.schedule.publishDue()).toEqual([]);
    expect(broker.get(owner, d.id, { drafts: true }).status).toBe("draft");
  });

  it("skips a due publish whose draft no longer matches", () => {
    const db = openDatabase(":memory:");
    let now = start.getTime();
    const broker = new Broker({ db, clock: () => new Date(now) });
    const d = broker.createDraft(owner, "posts", { title: "Soon", slug: "soon" });
    broker.schedule.publishAt(owner, d.id, new Date(start.getTime() + 60_000));
    db.prepare("UPDATE schedules SET version_id = 'other'").run();
    now += 60_000;
    expect(broker.schedule.publishDue()).toEqual([
      { id: d.id, published: false, reason: "the draft changed after it was scheduled" },
    ]);
  });

  it("needs publish rights and a future time", () => {
    const { broker } = site();
    const agent: Principal = {
      id: "agent:claude",
      kind: "agent",
      name: "Claude",
      roles: ["claude"],
    };
    const d = broker.createDraft(owner, "posts", { title: "Soon", slug: "soon" });
    const later = new Date(start.getTime() + 60_000);
    expect(() => broker.schedule.publishAt(agent, d.id, later)).toThrow(/can't/);
    expect(() => broker.schedule.publishAt(owner, d.id, start)).toThrow(/CF-DOC008|future/);
    expect(() => broker.schedule.publishAt(owner, d.id, new Date("nope"))).toThrow(
      /CF-DOC008|future/,
    );

    broker.schedule.publishAt(owner, d.id, later);
    broker.schedule.cancel(owner, d.id);
    expect(broker.schedule.of(owner, d.id)).toBeNull();
  });

  it("leaves what Claude scheduled a draft when its role no longer lets it publish", () => {
    const { broker, tick } = site();
    broker.principal(owner);
    const claude = () => broker.principal({ id: "agent:claude", kind: "agent", name: "Claude" });
    claude();
    const role = {
      name: "Claude's posts",
      permissions: [
        { can: ["write"], tables: ["posts"], fields: ["published"], whose: "any", if: true },
      ],
    } as const;
    const id = broker.roles.create(owner, role).id;
    broker.agents.update(owner, "agent:claude", { roles: ["claude", id] });
    const draft = (slug: string) => broker.createDraft(owner, "posts", { title: slug, slug });
    const [a, b] = [draft("a"), draft("b")];
    broker.schedule.publishAt(claude(), a.id, new Date(start.getTime() + 60_000));
    broker.schedule.publishAt(claude(), b.id, new Date(start.getTime() + 120_000));
    tick(60_000);
    expect(broker.schedule.publishDue()).toMatchObject([{ id: a.id, published: true }]);
    broker.roles.update(owner, id, {
      ...role,
      permissions: [{ can: ["see"], tables: ["posts"], fields: ["all"], whose: "any", if: true }],
    });
    tick(60_000);
    expect(broker.schedule.publishDue()).toMatchObject([
      { id: b.id, published: false, reason: "Claude can't publish it any more" },
    ]);
  });
});
