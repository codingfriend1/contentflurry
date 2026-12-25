import { describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "u-owner", kind: "user", name: "Owner", roles: ["owner"] };
const editor: Principal = { id: "u-editor", kind: "user", name: "Editor", roles: ["editor"] };

function setup() {
  let now = Date.UTC(2026, 11, 14, 9, 0, 0);
  const broker = new Broker({ db: openDatabase(":memory:"), clock: () => new Date(now) });
  const advance = (seconds: number) => {
    now += seconds * 1000;
  };
  return { broker, advance };
}

describe("autosave", () => {
  it("keeps one version per writing session", () => {
    const { broker, advance } = setup();
    const draft = broker.createDraft(owner, "posts", { title: "A", slug: "a" });
    let doc = broker.updateDraft(
      owner,
      draft.id,
      { title: "Ab" },
      { baseVersionId: draft.versionId, autosave: true },
    );
    const session = doc.versionId;
    for (const title of ["Abc", "Abcd", "Abcde"]) {
      advance(5);
      doc = broker.updateDraft(
        owner,
        draft.id,
        { title },
        { baseVersionId: doc.versionId, autosave: true },
      );
    }
    expect(doc.versionId).toBe(session);
    expect(doc.data.title).toBe("Abcde");
    expect(broker.history.find(owner, draft.id)).toHaveLength(2);

    // A manual save, someone else's edit or a long session starts a new version.
    doc = broker.updateDraft(owner, draft.id, { title: "Saved" }, { baseVersionId: doc.versionId });
    doc = broker.updateDraft(
      owner,
      draft.id,
      { title: "Auto 2" },
      { baseVersionId: doc.versionId, autosave: true },
    );
    doc = broker.updateDraft(
      editor,
      draft.id,
      { title: "Theirs" },
      { baseVersionId: doc.versionId, autosave: true },
    );
    advance(31 * 60);
    doc = broker.updateDraft(
      editor,
      draft.id,
      { title: "Later" },
      { baseVersionId: doc.versionId, autosave: true },
    );
    expect(broker.history.find(owner, draft.id)).toHaveLength(6);
  });

  it("never rewrites the live version or a scheduled one", () => {
    const { broker, advance } = setup();
    const draft = broker.createDraft(owner, "posts", { title: "A", slug: "a" });
    let doc = broker.updateDraft(
      owner,
      draft.id,
      { title: "B" },
      { baseVersionId: draft.versionId, autosave: true },
    );
    const live = broker.publish(owner, draft.id);
    advance(5);
    doc = broker.updateDraft(
      owner,
      draft.id,
      { title: "C" },
      { baseVersionId: live.versionId, autosave: true },
    );
    expect(doc.versionId).not.toBe(live.versionId);
    expect(broker.get(owner, draft.id).data.title).toBe("B");

    broker.schedule.publishAt(owner, draft.id, new Date(Date.UTC(2026, 11, 15)));
    advance(5);
    const next = broker.updateDraft(
      owner,
      draft.id,
      { title: "D" },
      { baseVersionId: doc.versionId, autosave: true },
    );
    expect(next.versionId).not.toBe(doc.versionId);
  });
});
