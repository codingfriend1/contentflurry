import { describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
const reader: Principal = { id: "user:r", kind: "user", name: "Reader" };

describe("browse", () => {
  it("searches drafts by title or address, filters by status, sorts and pages", () => {
    let t = 0;
    const broker = new Broker({
      db: openDatabase(":memory:"),
      clock: () => new Date(Date.UTC(2026, 0, 1, 0, 0, t++)),
    });
    const make = (title: string, slug: string) =>
      broker.createDraft(owner, "post", { title, slug });
    const live = make("Grace alone", "grace-alone");
    broker.publish(owner, live.id);
    const changed = make("Faith and works", "faith");
    broker.publish(owner, changed.id);
    broker.updateDraft(
      owner,
      changed.id,
      { title: "Faith and works (new)" },
      { baseVersionId: broker.get(owner, changed.id).versionId },
    );
    const draft = make("100% grace_notes", "notes");
    const later = make("Later", "later");
    broker.schedulePublish(owner, later.id, new Date(Date.UTC(2030, 0, 1)));

    expect(broker.browse(owner, "post").total).toBe(4);
    expect(
      broker
        .browse(owner, "post", { search: "grace" })
        .docs.map((d) => d.id)
        .sort(),
    ).toEqual([live.id, draft.id].sort());
    // % and _ are matched literally, not as wildcards.
    expect(broker.browse(owner, "post", { search: "100%" }).docs.map((d) => d.id)).toEqual([
      draft.id,
    ]);
    expect(broker.browse(owner, "post", { search: "gr_ce" }).total).toBe(0);
    expect(broker.browse(owner, "post", { search: "faith" }).docs[0]?.data.title).toBe(
      "Faith and works (new)",
    );
    expect(broker.browse(owner, "post", { status: "draft" }).docs.map((d) => d.id)).toEqual([
      draft.id,
    ]);
    expect(broker.browse(owner, "post", { status: "live" }).docs.map((d) => d.id)).toEqual([
      live.id,
    ]);
    expect(broker.browse(owner, "post", { status: "changes" }).docs.map((d) => d.id)).toEqual([
      changed.id,
    ]);
    const sched = broker.browse(owner, "post", { status: "scheduled" });
    expect(sched.docs.map((d) => d.id)).toEqual([later.id]);
    expect(sched.scheduled.has(later.id)).toBe(true);
    expect(broker.browse(owner, "post", { sort: "title" }).docs.map((d) => d.data.title)).toEqual([
      "100% grace_notes",
      "Faith and works (new)",
      "Grace alone",
      "Later",
    ]);
    const p2 = broker.browse(owner, "post", { sort: "title", pageSize: 3, page: 2 });
    expect(p2.total).toBe(4);
    expect(p2.docs.map((d) => d.data.title)).toEqual(["Later"]);
    expect(() => broker.browse(reader, "post")).toThrow();
  });
});
