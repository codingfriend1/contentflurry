import { expect, it } from "vitest";
import {
  Conflict,
  type DraftStore,
  Drafts,
  type Pointers,
  type Version,
} from "../src/drafts/drafts.ts";

type Data = Record<string, unknown>;

function setUp() {
  let clock = Date.parse("2027-01-01T10:00:00Z");
  let n = 0;
  const pointers = new Map<string, Pointers>();
  const trashed = new Map<string, string | null>();
  const versions = new Map<string, Version<Data> & { parent: string | null; record: string }>();
  const store: DraftStore<Data> = {
    pointers: (id) => pointers.get(id) ?? null,
    point: (id, to) => void pointers.set(id, to),
    version: (id) => versions.get(id) ?? null,
    add: (record, version) => void versions.set(version.id, { ...version, record }),
    versions: (record) =>
      [...versions.values()]
        .filter((v) => v.record === record)
        .reverse()
        .map(({ id, by, at, message }) => ({ id, by, at, message })),
    trash: (id, at) => void trashed.set(id, at),
    rewrite: (id, data) => {
      const v = versions.get(id);
      if (v) versions.set(id, { ...v, data });
    },
  };
  const drafts = new Drafts(store, {
    now: () => new Date(clock).toISOString(),
    newId: () => `v${++n}`,
    same: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  const wait = (minutes: number) => {
    clock += minutes * 60_000;
  };
  return { drafts, pointers, versions, trashed, wait };
}

it("keeps what's live apart from the draft, and every save as a version", () => {
  const { drafts, pointers, versions } = setUp();
  const first = drafts.start("a", { title: "One" }, "ann");
  expect(drafts.publish("a")).toBe(first);
  const saved = drafts.save("a", { title: "Two" }, { base: first, by: "ann" });
  expect(saved).toEqual({ kind: "new", version: "v2" });
  expect(pointers.get("a")).toEqual({ live: "v1", draft: "v2" });
  expect(versions.get("v2")).toMatchObject({ parent: "v1", by: "ann" });
});

it("refuses a save from a version someone saved over since", () => {
  const { drafts } = setUp();
  const first = drafts.start("a", { title: "One" }, "ann");
  drafts.save("a", { title: "Two" }, { base: first, by: "ann" });
  expect(() => drafts.save("a", { title: "Three" }, { base: first, by: "bob" })).toThrow(Conflict);
});

it("makes no version for the same, and drops the draft when it says what's live again", () => {
  const { drafts, pointers } = setUp();
  const first = drafts.start("a", { title: "One" }, "ann");
  drafts.publish("a");
  expect(drafts.save("a", { title: "One" }, { base: first, by: "ann" })).toEqual({ kind: "same" });
  const { version } = drafts.save("a", { title: "Two" }, { base: first, by: "ann" }) as {
    version: string;
  };
  expect(drafts.save("a", { title: "One" }, { base: version, by: "ann" })).toEqual({
    kind: "live",
  });
  expect(pointers.get("a")).toEqual({ live: first, draft: null });
  // Unless the draft has to stay, such as when it's scheduled.
  const again = drafts.save("a", { title: "Two" }, { base: first, by: "ann" }) as {
    version: string;
  };
  expect(
    drafts.save("a", { title: "One" }, { base: again.version, by: "ann", keep: true }),
  ).toMatchObject({
    kind: "new",
  });
});

it("adds an autosave to the one before while it's fresh and the same person's", () => {
  const { drafts, versions, wait } = setUp();
  const first = drafts.start("a", { title: "One" }, "ann");
  const auto = { by: "ann", autosave: "Autosaved" };
  const a = drafts.save("a", { title: "Tw" }, { base: first, ...auto }) as { version: string };
  expect(drafts.save("a", { title: "Two" }, { base: a.version, ...auto })).toEqual({
    kind: "merged",
    version: a.version,
  });
  expect(versions.get(a.version)?.data).toEqual({ title: "Two" });
  wait(31);
  expect(drafts.save("a", { title: "Two!" }, { base: a.version, ...auto }).kind).toBe("new");
});

it("takes a record off the site with what was live as its draft, and discards a draft", () => {
  const { drafts, pointers } = setUp();
  const first = drafts.start("a", { title: "One" }, "ann");
  drafts.publish("a");
  drafts.save("a", { title: "Two" }, { base: first, by: "ann" });
  drafts.discard("a");
  expect(pointers.get("a")).toEqual({ live: first, draft: null });
  drafts.unpublish("a");
  expect(pointers.get("a")).toEqual({ live: null, draft: first });
  expect(() => drafts.discard("a")).toThrow();
});

it("lists a record's versions, newest first, with which is live and which it's at", () => {
  const { drafts } = setUp();
  const first = drafts.start("a", { title: "One" }, "ann");
  drafts.publish("a");
  drafts.save("a", { title: "Two" }, { base: first, by: "bob", message: "Better" });
  expect(drafts.history("a").map(({ id, by, live, current }) => [id, by, live, current])).toEqual([
    ["v2", "bob", false, true],
    ["v1", "ann", true, false],
  ]);
});

it("brings a record back from the trash as a draft, with a new version when it changed", () => {
  const { drafts, pointers, versions, trashed } = setUp();
  const first = drafts.start("a", { title: "One" }, "ann");
  drafts.publish("a");
  drafts.trash("a");
  expect(trashed.get("a")).toBeTruthy();
  const back = drafts.untrash("a", {
    data: { title: "One", slug: "one-2" },
    by: "bob",
    message: "Moved",
  });
  expect(trashed.get("a")).toBeNull();
  expect(pointers.get("a")).toEqual({ live: null, draft: back });
  expect(versions.get(back)).toMatchObject({ parent: first, by: "bob" });
  drafts.trash("a");
  expect(drafts.untrash("a")).toBe(back);
});
