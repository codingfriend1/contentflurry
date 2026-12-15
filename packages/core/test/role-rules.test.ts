import { builtInTypes, f, type } from "@contentflurry/schema";
import { beforeEach, describe, expect, it } from "vitest";
import {
  Broker,
  type Condition,
  type Doc,
  meets,
  openDatabase,
  type Principal,
  type Role,
  type RoleRule,
} from "../src/index.ts";

const types = {
  ...builtInTypes,
  book: type.collection({
    title: "title",
    fields: {
      title: f.text({ required: true }),
      slug: f.slug(),
      notes: f.text(),
      price: f.number(),
      out: f.datetime({ indexed: true }),
      stage: f.enum(["idea", "ready"], { indexed: true }),
      tags: f.reference("tag", { many: true }),
      signed: f.boolean(),
    },
  }),
};
const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
let broker: Broker;
let n = 0;

beforeEach(() => {
  broker = new Broker({ db: openDatabase(":memory:"), types });
  broker.principal(owner);
  n = 0;
});

const rule = (r: Partial<RoleRule>): RoleRule => ({
  type: "book",
  reach: "all",
  where: [],
  read: [],
  edit: [],
  publish: false,
  delete: false,
  ...r,
});
const holder = (rules: RoleRule[], permissions: string[] = []): Principal => {
  const role = broker.saveRole(owner, { name: `Role ${++n}`, permissions, rules });
  const token = broker.createInvite(owner, { name: `P${n}`, role });
  return broker.principal(broker.acceptInvite(token, { name: `P${n}` }).principal);
};
const book = (data: Record<string, unknown> = {}, p: Principal = owner): Doc =>
  broker.createDraft(p, "book", {
    title: "Book",
    notes: "secret",
    price: 5,
    stage: "idea",
    ...data,
  });
const edit = (p: Principal, doc: Doc, patch: Record<string, unknown>) =>
  broker.updateDraft(p, doc.id, patch, { baseVersionId: doc.versionId });
const limited = expect.objectContaining({ code: "CF-AUTH007" });
const denied = expect.objectContaining({ code: "CF-AUTH001" });

describe("conditions", () => {
  const ok = (c: unknown, data: Record<string, unknown>) =>
    meets([c as Condition], data, types.book);

  it("compares each kind of field", () => {
    expect(ok({ field: "price", op: "between", value: [5, 10] }, { price: 5 })).toBe(true);
    expect(ok({ field: "price", op: "between", value: [5, 10] }, { price: 10.5 })).toBe(false);
    expect(ok({ field: "price", op: "more", value: 5 }, { price: 5 })).toBe(false);
    expect(ok({ field: "price", op: "less", value: 5 }, { price: 4 })).toBe(true);
    expect(ok({ field: "stage", op: "oneOf", value: ["idea", "ready"] }, { stage: "ready" })).toBe(
      true,
    );
    expect(ok({ field: "tags", op: "is", value: "b" }, { tags: ["a", "b"] })).toBe(true);
    expect(ok({ field: "tags", op: "empty" }, { tags: [] })).toBe(true);
    expect(ok({ field: "signed", op: "is", value: false }, {})).toBe(true);
    // The same moment in two time zones.
    const at = { field: "out", op: "before", value: "2026-01-01T12:00:00Z" };
    expect(ok(at, { out: "2026-01-01T13:30:00+02:00" })).toBe(true);
    expect(ok(at, { out: "2026-01-01T13:30:00Z" })).toBe(false);
  });

  it("says no to an empty field, an unknown field and an unknown comparison", () => {
    expect(ok({ field: "price", op: "less", value: 5 }, {})).toBe(false);
    expect(ok({ field: "gone", op: "empty" }, {})).toBe(false);
    expect(ok({ field: "price", op: "unlike", value: 1 }, { price: 5 })).toBe(false);
    expect(ok({ field: "notes", op: "more", value: "a" }, { notes: "b" })).toBe(false);
  });
});

describe("fields a role opens", () => {
  it("hides every other field, wherever an item shows up", () => {
    const doc = broker.publish(owner, book({ slug: "book" }).id);
    const p = holder([rule({ read: ["price"], edit: ["stage"] })]);
    const seen = { title: "Book", slug: "book", price: 5, stage: "idea" };
    expect(broker.get(p, doc.id, { draft: true }).data).toEqual(seen);
    expect(broker.get(p, doc.id).data).toEqual(seen);
    expect(broker.browse(p, "book").docs[0]?.data).toEqual(seen);
    expect(broker.query(p, "book")[0]?.data).toEqual(seen);
    expect(broker.query(p, "book", { drafts: true })[0]?.data).toEqual(seen);
    const version = broker.history(p, doc.id)[0]?.id as string;
    expect(broker.versionContent(p, doc.id, version)).toEqual(seen);
    const changed = edit(p, doc, { stage: "ready" });
    expect(changed.data).toEqual({ ...seen, stage: "ready" });
    // The hidden field is untouched.
    expect(broker.get(owner, doc.id, { draft: true }).data.notes).toBe("secret");
  });

  it("refuses a hidden or read-only field, even one sent unchanged", () => {
    const doc = book();
    const p = holder([rule({ read: ["price"], edit: ["stage"] })]);
    expect(() => edit(p, doc, { price: 6 })).toThrow(limited);
    expect(() => edit(p, doc, { title: "New" })).toThrow(limited);
    // Answering differently for a right guess would give the field away.
    expect(() => edit(p, doc, { notes: "secret" })).toThrow(limited);
    expect(() => edit(p, doc, { notes: "wrong" })).toThrow(limited);
    expect(edit(p, doc, { price: 5, stage: "ready" }).data.stage).toBe("ready");
  });

  it("gives nothing away through filters or sorting", () => {
    const tag = broker.createDraft(owner, "tag", { name: "T", slug: "t" });
    book({ stage: "ready", out: "2026-01-01T00:00:00Z", tags: [tag.id] });
    book({ stage: "idea", out: "2027-01-01T00:00:00Z" });
    const p = holder([rule({ read: ["price"] })]);
    expect(broker.sees(p, "book", "stage")).toBe(false);
    expect(broker.sees(p, "book", "price")).toBe(true);
    expect(broker.query(p, "book", { drafts: true, where: { stage: "ready" } })).toEqual([]);
    for (const linked of [tag.id, "none"])
      expect(broker.browse(p, "book", { linked: { tags: linked } }).total).toBe(0);
    const order = (dir: "asc" | "desc") =>
      broker.query(p, "book", { drafts: true, orderBy: ["out", dir] }).map((d) => d.id);
    expect(order("asc")).toEqual(order("desc"));
  });

  it("finds a page by its title only, with no text from hidden fields", () => {
    const post = broker.createDraft(owner, "post", {
      title: "Lighthouse",
      slug: "l",
      excerpt: "Hidden keeper",
    });
    broker.publish(owner, post.id);
    const p = holder([rule({ type: "post", edit: ["tags"] })]);
    expect(broker.search(owner, "keeper")).toHaveLength(1);
    expect(broker.search(p, "keeper")).toEqual([]);
    expect(broker.search(p, "lighthouse")[0]).toMatchObject({
      snippet: "",
      doc: { data: { title: "Lighthouse" } },
    });
  });

  it("leaves hidden fields out of someone's own data download", () => {
    const p = holder([rule({ reach: "own", edit: ["title"] })]);
    const mine = broker.createDraft(p, "book", { title: "Mine" });
    edit(owner, mine, { notes: "about them" });
    expect(broker.exportPerson(p, p.id).documents[0]?.data).toEqual({ title: "Mine" });
  });

  it("opens a field added to the type later only when the role opens all", () => {
    const some = holder([rule({ read: ["price"] })]);
    const all = holder([rule({ read: "all" })]);
    const fields = types.book.fields as Record<string, unknown>;
    fields.later = f.text();
    const doc = book();
    edit(owner, doc, { later: "new" });
    expect(broker.get(some, doc.id, { draft: true }).data).not.toHaveProperty("later");
    expect(broker.get(all, doc.id, { draft: true }).data.later).toBe("new");
    delete fields.later;
  });
});

describe("only when", () => {
  const ideas = rule({
    where: [{ field: "stage", op: "is", value: "idea" }],
    edit: ["title", "stage", "price"],
    delete: true,
  });

  it("covers matching items only, in lists as well as one by one", () => {
    const idea = book();
    const ready = book({ stage: "ready" });
    const p = holder([ideas]);
    expect(broker.browse(p, "book").docs.map((d) => d.id)).toEqual([idea.id]);
    expect(broker.browse(p, "book").total).toBe(1);
    expect(() => broker.get(p, ready.id, { draft: true })).toThrow(denied);
    expect(() => edit(p, ready, { stage: "idea" })).toThrow(denied);
    expect(() => broker.trash(p, ready.id)).toThrow(denied);
    broker.trash(p, idea.id);
  });

  it("has to hold after a change too, so nothing is moved out of reach", () => {
    const doc = book();
    const p = holder([ideas]);
    expect(() => edit(p, doc, { stage: "ready" })).toThrow(limited);
    expect(() => edit(p, doc, { price: 7, stage: "ready" })).toThrow(limited);
    expect(edit(p, doc, { price: 7 }).data.price).toBe(7);
  });

  it("doesn't lend one sentence's fields to another sentence's items", () => {
    const p = holder([
      ideas,
      rule({
        where: [{ field: "stage", op: "is", value: "ready" }],
        read: ["notes"],
        edit: ["signed"],
      }),
    ]);
    const ready = book({ stage: "ready" });
    expect(broker.get(p, ready.id, { draft: true }).data).toHaveProperty("notes");
    expect(() => edit(p, ready, { price: 1 })).toThrow(limited);
    expect(edit(p, ready, { signed: true }).data.signed).toBe(true);
    expect(broker.get(p, book().id, { draft: true }).data).not.toHaveProperty("notes");
  });

  it("reads two rules as or, so an item can move between them but not out of both", () => {
    const when = (stage: string, edit: string[]) =>
      rule({ where: [{ field: "stage", op: "is", value: stage }], edit });
    const p = holder([when("idea", ["stage", "price"]), when("ready", ["stage"])]);
    const moved = edit(p, book(), { stage: "ready" });
    expect(moved.data.stage).toBe("ready");
    expect(() => edit(p, moved, { stage: null })).toThrow(limited);
    // The second rule doesn't open the price, so the two can't change together.
    expect(() => edit(p, book(), { stage: "ready", price: 9 })).toThrow(limited);
  });

  it("applies to new items", () => {
    const p = holder([{ ...ideas, reach: "own" }]);
    expect(() => broker.createDraft(p, "book", { title: "A", stage: "ready" })).toThrow(limited);
    expect(() => broker.createDraft(p, "book", { title: "A", stage: "idea", notes: "x" })).toThrow(
      limited,
    );
    expect(broker.createDraft(p, "book", { title: "A", stage: "idea" }).data.title).toBe("A");
    const tagger = holder([rule({ edit: ["tags"] })]);
    expect(broker.may(tagger, "create", { type: "book" })).toBe(false);
    expect(broker.may(p, "create", { type: "book" })).toBe(true);
    expect(() => broker.createDraft(tagger, "book", {})).toThrow(limited);
  });
});

describe("publishing with some fields", () => {
  it("never puts someone else's change to another field live", () => {
    const doc = broker.publish(owner, book().id);
    const p = holder([rule({ edit: ["price"], publish: true })]);
    const mine = edit(p, doc, { price: 9 });
    broker.publish(p, mine.id);
    expect(broker.get(owner, doc.id).data.price).toBe(9);

    edit(owner, broker.get(owner, doc.id), { notes: "not ready" });
    expect(() => broker.publish(p, doc.id)).toThrow(limited);
    expect(() => broker.schedulePublish(p, doc.id, new Date(Date.now() + 60_000))).toThrow(limited);
    expect(() => broker.discardDraft(p, doc.id)).toThrow(limited);
    expect(broker.may(p, "publish", { id: doc.id })).toBe(false);
    expect(broker.get(owner, doc.id).data.notes).toBe("secret");
    // The same when the role has publishing for everything but only some fields.
    const q = holder([rule({ edit: ["price"] })], ["content:publish:book"]);
    expect(() => broker.publish(q, doc.id)).toThrow(limited);
  });

  it("doesn't bring back another field's old value through the history", () => {
    const doc = book();
    const first = doc.versionId;
    const later = edit(owner, doc, { notes: "corrected" });
    const p = holder([rule({ edit: ["price"] })]);
    expect(() => broker.restoreVersion(p, doc.id, first as string)).toThrow(limited);
    const priced = edit(p, later, { price: 8 });
    expect(priced.data.price).toBe(8);
    expect(broker.restoreVersion(p, doc.id, later.versionId as string).data.price).toBe(5);
  });
});

describe("a role's rules", () => {
  it("are checked when saved, and kept when the rest of the role changes", () => {
    const bad = (r: Partial<RoleRule>) => () =>
      broker.saveRole(owner, { name: "Bad", permissions: [], rules: [rule(r)] });
    const refused = expect.objectContaining({ code: "CF-AUTH004" });
    expect(bad({ type: "site" })).toThrow(refused);
    expect(bad({ read: ["nope"] })).toThrow(refused);
    expect(bad({ where: [{ field: "notes", op: "more", value: 1 }] })).toThrow(refused);
    expect(bad({ where: [{ field: "price", op: "between", value: [1] as never }] })).toThrow(
      refused,
    );
    expect(bad({ where: [{ field: "stage", op: "is", value: "gone" }] })).toThrow(refused);
    const id = broker.saveRole(owner, {
      name: "Good",
      permissions: [],
      rules: [rule({ read: "all" })],
    });
    broker.saveRole(owner, { id, name: "Better", permissions: [] });
    expect(broker.customRoles(owner)[0]).toMatchObject({
      name: "Better",
      rules: [rule({ read: "all" })],
    });
    broker.saveRole(owner, { id, name: "Better", permissions: [], rules: [] });
    expect(broker.customRoles(owner)[0]?.rules).toEqual([]);
  });

  it("can't be changed by someone who can't manage roles", () => {
    const p = holder([rule({ read: "all", edit: "all" })]);
    expect(() =>
      broker.saveRole(p, { name: "Mine", permissions: [], rules: [rule({ read: "all" })] }),
    ).toThrow(denied);
  });

  it("reach shared items only while they're shared", () => {
    const doc = book();
    const p = holder([rule({ reach: "shared", edit: ["price"] })]);
    expect(() => broker.get(p, doc.id, { draft: true })).toThrow(denied);
    expect(broker.sharing(owner, { id: doc.id })?.map((s) => s.id)).toContain(p.id);
    broker.share(owner, doc.id, [p.id]);
    expect(broker.browse(p, "book").total).toBe(1);
    expect(edit(p, doc, { price: 6 }).data.price).toBe(6);
    expect(broker.sharing(p, { id: doc.id })).toBeNull();
    broker.share(owner, doc.id, []);
    expect(broker.browse(p, "book").total).toBe(0);
  });
});

describe("checking access with rules", () => {
  it("gives the same answer as really trying it, for each action and field", () => {
    const where: Condition[] = [{ field: "stage", op: "is", value: "idea" }];
    const makers = [
      [rule({ read: ["price"] })],
      [rule({ where, edit: ["price", "title"], publish: true })],
      [rule({ reach: "own", read: "all", edit: ["notes"], delete: true })],
      [rule({ where, edit: "all", publish: true, delete: true }), rule({ read: ["tags"] })],
    ];
    const good: Record<string, unknown> = {
      title: "New",
      slug: "new",
      notes: "new",
      price: 1,
      out: "2026-01-01T00:00:00Z",
      stage: "idea",
      tags: [],
      signed: true,
    };
    for (const rules of makers)
      for (const stage of ["idea", "ready"])
        for (const live of [false, true]) {
          const p = holder(rules);
          let doc = book({ stage });
          if (live) doc = edit(owner, broker.publish(owner, doc.id), { notes: "waiting" });
          const said = broker.checkAccess(owner, { id: p.id }, doc.id);
          const can = Object.fromEntries(said.can.map((c) => [c.verb, c.allowed]));
          const works = (act: () => unknown) => {
            try {
              act();
              return true;
            } catch (err) {
              expect((err as { code: string }).code).toMatch(/^CF-AUTH00[17]$/);
              return false;
            }
          };
          const opens = works(() => broker.get(p, doc.id, { draft: true }));
          expect(opens).toBe(can.readDrafts);
          const data = opens
            ? broker.get(p, doc.id, { draft: true }).data
            : live
              ? broker.get(p, doc.id).data
              : {};
          for (const field of said.fields) {
            if (field.name in broker.get(owner, doc.id, { draft: true }).data)
              expect(field.name in data, field.name).toBe(field.access !== "hidden");
            const value = field.name === "stage" ? stage : good[field.name];
            const now = broker.get(owner, doc.id, { draft: true });
            const unchanged = JSON.stringify(now.data[field.name]) === JSON.stringify(value);
            if (!unchanged && field.name !== "tags" && field.name !== "stage")
              expect(
                works(() => edit(p, now, { [field.name]: value })),
                field.name,
              ).toBe(field.access === "edit");
          }
          const after = broker.checkAccess(owner, { id: p.id }, doc.id).can;
          const allowed = (verb: string) => after.find((c) => c.verb === verb)?.allowed;
          const publish = allowed("publish");
          const trash = allowed("delete");
          expect(works(() => broker.publish(p, doc.id))).toBe(publish);
          expect(works(() => broker.trash(p, doc.id))).toBe(trash);
        }
  });

  it("checks a role, and says which sentence applies", () => {
    const where: Condition[] = [{ field: "stage", op: "is", value: "idea" }];
    const id = broker.saveRole(owner, {
      name: "Ideas",
      permissions: [],
      rules: [rule({ where, edit: ["price"] })],
    });
    const check = (stage: string) =>
      broker.checkAccess(owner, { role: id as Role }, book({ stage }).id);
    const write = (stage: string) => check(stage).can.find((c) => c.verb === "write");
    expect(write("idea")).toMatchObject({ allowed: true, rules: [{ applies: true }] });
    expect(write("ready")).toMatchObject({ allowed: false, rules: [{ applies: false }] });
    expect(check("idea").fields).toContainEqual({ name: "price", access: "edit" });
    expect(check("idea").fields).toContainEqual({ name: "notes", access: "hidden" });
    expect(check("idea").fields).toContainEqual({ name: "title", access: "read" });
    expect(check("ready").fields.every((x) => x.access === "hidden")).toBe(true);
  });
});
