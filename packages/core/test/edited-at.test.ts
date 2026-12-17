import { expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const writer: Principal = { id: "user:writer", kind: "user", name: "Writer", roles: ["writer"] };

it("says when what something says last changed, which publishing alone doesn't change", async () => {
  let clock = Date.parse("2026-03-01T10:00:00.000Z");
  const broker = new Broker({
    db: openDatabase(":memory:"),
    clock: () => new Date(clock),
  });
  const draft = broker.createDraft(owner, "post", { title: "Soup", slug: "soup" });
  expect(draft.editedAt).toBe("2026-03-01T10:00:00.000Z");
  clock += 86_400_000;
  broker.publish(owner, draft.id);
  expect(broker.get(owner, draft.id).editedAt).toBe("2026-03-01T10:00:00.000Z");
  expect(broker.query(owner, "post")[0]?.editedAt).toBe("2026-03-01T10:00:00.000Z");

  clock += 86_400_000;
  const live = broker.get(owner, draft.id);
  broker.updateDraft(owner, draft.id, { title: "Better soup" }, { baseVersionId: live.versionId });
  broker.publish(owner, draft.id);
  expect(broker.get(owner, draft.id).editedAt).toBe("2026-03-03T10:00:00.000Z");
});

it("takes an earlier time for an import, from who manages people only", () => {
  const broker = new Broker({ db: openDatabase(":memory:") });
  const old = broker.createDraft(
    owner,
    "post",
    { title: "Old", slug: "old" },
    {
      editedAt: "2020-05-06T12:00:00Z",
    },
  );
  expect(old.editedAt).toBe("2020-05-06T12:00:00.000Z");
  const later = broker.createDraft(
    owner,
    "post",
    { title: "Later", slug: "later" },
    {
      editedAt: "2999-01-01T00:00:00Z",
    },
  );
  expect(later.editedAt < "2999").toBe(true);
  expect(() =>
    broker.createDraft(
      writer,
      "post",
      { title: "Mine", slug: "mine" },
      {
        editedAt: "2020-05-06T12:00:00Z",
      },
    ),
  ).toThrow();
});
