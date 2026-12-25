import { f, type } from "@contentflurry/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { builtInTypes } from "../src/content/built-in-types.ts";
import {
  Broker,
  type Doc,
  openDatabase,
  type DataPermission as Permission,
  type Principal,
} from "../src/index.ts";

const types = {
  ...builtInTypes,
  book: type.collection({
    drafts: true,
    titleField: "title",
    fields: {
      title: f.text({ required: true }),
      slug: f.slug(),
      notes: f.text(),
      price: f.number(),
      out: f.datetime({ indexed: true }),
      stage: f.choice(["idea", "ready"], { indexed: true }),
      days: f.choice({ mon: "Monday", tue: "Tuesday" }, { many: true, indexed: true }),
      format: f.choice({ paper: "Paper", ebook: "E-book" }, { default: "paper" }),
      tags: f.reference("tags", { many: true }),
      signed: f.boolean(),
    },
  }),
};
const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
let broker: Broker;
let n = 0;

beforeEach(() => {
  broker = new Broker({ db: openDatabase(":memory:"), types });
  broker.principal(owner);
  // Books are published, and only for who a role opens them to.
  broker.roles.setVisitors(owner, ["posts", "pages"]);
  n = 0;
});

/** Permissions about books: fields to see, fields to write, and what else can be done with them. */
const rule = ({
  see,
  write,
  also = [],
  table = "book",
  ...rest
}: {
  see?: "all" | string[];
  write?: "all" | string[];
  also?: ("publish" | "delete")[];
  table?: string;
} & Partial<Pick<Permission, "whose" | "if">>): Permission[] => {
  const about = { tables: [table], whose: "any", if: true, ...rest } as const;
  return [
    ...(see ? [{ can: ["see"] as const, fields: [see].flat(), ...about }] : []),
    ...(write ? [{ can: ["create", "write"] as const, fields: [write].flat(), ...about }] : []),
    ...(also.includes("publish")
      ? [{ can: ["write"] as const, fields: ["published"], ...about }]
      : []),
    ...(also.includes("delete") ? [{ can: ["delete"] as const, ...about }] : []),
  ];
};
const holder = (...lines: Permission[][]): Principal => {
  const role = broker.roles.create(owner, { name: `Role ${++n}`, permissions: lines.flat() }).id;
  const token = broker.invites.create(owner, { name: `P${n}`, roles: [role] });
  return broker.principal(broker.invites.accept(token, { name: `P${n}` }).principal);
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

describe("fields a role opens", () => {
  it("hides every other field, wherever an item shows up", () => {
    const doc = broker.publish(owner, book({ slug: "book" }).id);
    const p = holder(rule({ see: ["price"], write: ["stage"] }));
    const seen = { title: "Book", slug: "book", price: 5, stage: "idea" };
    expect(broker.get(p, doc.id, { drafts: true }).data).toEqual(seen);
    expect(broker.get(p, doc.id).data).toEqual(seen);
    expect(broker.find(p, "book", { drafts: true })[0]?.data).toEqual(seen);
    expect(broker.find(p, "book")[0]?.data).toEqual(seen);
    expect(broker.find(p, "book", { drafts: true })[0]?.data).toEqual(seen);
    const version = broker.history.find(p, doc.id)[0]?.id as string;
    expect(broker.history.get(p, doc.id, version)).toEqual(seen);
    const changed = edit(p, doc, { stage: "ready" });
    expect(changed.data).toEqual({ ...seen, stage: "ready" });
    // The hidden field is untouched.
    expect(broker.get(owner, doc.id, { drafts: true }).data.notes).toBe("secret");
  });

  it("refuses a hidden or read-only field, even one sent unchanged", () => {
    const doc = book();
    const p = holder(rule({ see: ["price"], write: ["stage"] }));
    expect(() => edit(p, doc, { price: 6 })).toThrow(limited);
    expect(() => edit(p, doc, { title: "New" })).toThrow(limited);
    // Answering differently for a right guess would give the field away.
    expect(() => edit(p, doc, { notes: "secret" })).toThrow(limited);
    expect(() => edit(p, doc, { notes: "wrong" })).toThrow(limited);
    expect(edit(p, doc, { price: 5, stage: "ready" }).data.stage).toBe("ready");
  });

  it("gives nothing away through filters or sorting", () => {
    const tag = broker.createDraft(owner, "tags", { name: "T", slug: "t" });
    book({ stage: "ready", out: "2026-01-01T00:00:00Z", tags: [tag.id] });
    book({ stage: "idea", out: "2027-01-01T00:00:00Z" });
    const p = holder(rule({ see: ["price"] }));
    expect(broker.sees(p, "book", "stage")).toBe(false);
    expect(broker.sees(p, "book", "price")).toBe(true);
    expect(broker.find(p, "book", { drafts: true, query: { stage: "ready" } })).toEqual([]);
    for (const linked of [tag.id, { $exists: false }])
      expect(broker.count(p, "book", { drafts: true, query: { tags: linked } })).toBe(0);
    const order = (dir: 1 | -1) =>
      broker.find(p, "book", { drafts: true, sort: { out: dir } }).map((d) => d.id);
    expect(order(1)).toEqual(order(-1));
  });

  it("finds a page by its title only, with no text from hidden fields", () => {
    const post = broker.createDraft(owner, "posts", {
      title: "Lighthouse",
      slug: "l",
      excerpt: "Hidden keeper",
    });
    broker.publish(owner, post.id);
    const p = holder(rule({ table: "posts", write: ["tags"] }));
    expect(broker.search.find(owner, "keeper")).toHaveLength(1);
    expect(broker.search.find(p, "keeper")).toEqual([]);
    expect(broker.search.find(p, "lighthouse")[0]).toMatchObject({
      snippet: "",
      doc: { data: { title: "Lighthouse" } },
    });
  });

  it("leaves hidden fields out of someone's own data download", () => {
    const p = holder(rule({ whose: "own", write: ["title"] }));
    const mine = broker.createDraft(p, "book", { title: "Mine" });
    edit(owner, mine, { notes: "about them" });
    expect(broker.staff.export(p, p.id).documents[0]?.data).toEqual({
      title: "Mine",
      slug: "mine",
    });
  });

  it("opens a field added to the type later only when the role opens all", () => {
    const some = holder(rule({ see: ["price"] }));
    const all = holder(rule({ see: "all" }));
    const fields = types.book.fields as Record<string, unknown>;
    fields.later = f.text();
    const doc = book();
    edit(owner, doc, { later: "new" });
    expect(broker.get(some, doc.id, { drafts: true }).data).not.toHaveProperty("later");
    expect(broker.get(all, doc.id, { drafts: true }).data.later).toBe("new");
    delete fields.later;
  });
});

describe("only when", () => {
  const ideas = rule({
    if: { stage: "idea" },
    write: ["title", "stage", "price"],
    also: ["delete"],
  });

  it("covers matching items only, in lists as well as one by one", () => {
    const idea = book();
    const ready = book({ stage: "ready" });
    const p = holder(ideas);
    expect(broker.find(p, "book", { drafts: true }).map((d) => d.id)).toEqual([idea.id]);
    expect(broker.count(p, "book", { drafts: true })).toBe(1);
    expect(() => broker.get(p, ready.id, { drafts: true })).toThrow(denied);
    expect(() => edit(p, ready, { stage: "idea" })).toThrow(denied);
    expect(() => broker.trash.put(p, ready.id)).toThrow(denied);
    broker.trash.put(p, idea.id);
  });

  it("has to hold after a change too, so nothing is moved out of reach", () => {
    const doc = book();
    const p = holder(ideas);
    expect(() => edit(p, doc, { stage: "ready" })).toThrow(limited);
    expect(() => edit(p, doc, { price: 7, stage: "ready" })).toThrow(limited);
    expect(edit(p, doc, { price: 7 }).data.price).toBe(7);
  });

  it("doesn't lend one permission's fields to another's items", () => {
    const p = holder(
      ideas,
      rule({
        if: { stage: "ready" },
        see: ["notes"],
        write: ["signed"],
      }),
    );
    const ready = book({ stage: "ready" });
    expect(broker.get(p, ready.id, { drafts: true }).data).toHaveProperty("notes");
    expect(() => edit(p, ready, { price: 1 })).toThrow(limited);
    expect(edit(p, ready, { signed: true }).data.signed).toBe(true);
    expect(broker.get(p, book().id, { drafts: true }).data).not.toHaveProperty("notes");
  });

  it("reads two permissions as or, so an item can move between them but not out of both", () => {
    const when = (stage: string, write: string[]) => rule({ if: { stage }, write });
    const p = holder(when("idea", ["stage", "price"]), when("ready", ["stage"]));
    const moved = edit(p, book(), { stage: "ready" });
    expect(moved.data.stage).toBe("ready");
    expect(() => edit(p, moved, { stage: null })).toThrow(limited);
    // The second rule doesn't open the price, so the two can't change together.
    expect(() => edit(p, book(), { stage: "ready", price: 9 })).toThrow(limited);
  });

  it("applies to new items", () => {
    const p = holder(ideas.map((s) => ({ ...s, whose: "own" as const })));
    expect(() => broker.createDraft(p, "book", { title: "A", stage: "ready" })).toThrow(limited);
    expect(() => broker.createDraft(p, "book", { title: "A", stage: "idea", notes: "x" })).toThrow(
      limited,
    );
    expect(broker.createDraft(p, "book", { title: "A", stage: "idea" }).data.title).toBe("A");
    const tagger = holder(rule({ write: ["tags"] }));
    expect(broker.mayCreate(tagger, "book")).toBe(false);
    expect(broker.mayCreate(p, "book")).toBe(true);
    expect(() => broker.createDraft(tagger, "book", {})).toThrow(limited);
  });
});

describe("publishing with some fields", () => {
  it("never puts someone else's change to another field live", () => {
    const doc = broker.publish(owner, book().id);
    const p = holder(rule({ write: ["price"], also: ["publish"] }));
    const mine = edit(p, doc, { price: 9 });
    broker.publish(p, mine.id);
    expect(broker.get(owner, doc.id).data.price).toBe(9);

    edit(owner, broker.get(owner, doc.id), { notes: "not ready" });
    expect(() => broker.publish(p, doc.id)).toThrow(limited);
    expect(() => broker.schedule.publishAt(p, doc.id, new Date(Date.now() + 60_000))).toThrow(
      limited,
    );
    expect(() => broker.discardDraft(p, doc.id)).toThrow(limited);
    expect(broker.may(p, "publish", { id: doc.id })).toBe(false);
    expect(broker.get(owner, doc.id).data.notes).toBe("secret");
    // The same when the role has publishing for everything but only some fields.
    const q = holder(rule({ write: ["price"] }), rule({ also: ["publish"] }));
    expect(() => broker.publish(q, doc.id)).toThrow(limited);
  });

  it("doesn't bring back another field's old value through the history", () => {
    const doc = book();
    const first = doc.versionId;
    const later = edit(owner, doc, { notes: "corrected" });
    const p = holder(rule({ write: ["price"] }));
    expect(() => broker.history.revert(p, doc.id, first as string)).toThrow(limited);
    const priced = edit(p, later, { price: 8 });
    expect(priced.data.price).toBe(8);
    expect(broker.history.revert(p, doc.id, later.versionId as string).data.price).toBe(5);
  });
});

describe("a role's rules", () => {
  it("are checked when saved", () => {
    const save = (...lines: Permission[]) =>
      broker.roles.create(owner, { name: "Good", permissions: lines }).id;
    const refused = expect.objectContaining({ code: "CF-AUTH004" });
    expect(() =>
      save({ can: ["see"], tables: ["branding"], fields: ["all"], whose: "any", if: true }),
    ).toThrow(refused);
    expect(() => save(...rule({ see: ["nope"] }))).toThrow(refused);
    expect(() => save(...rule({ if: { stage: "gone" }, see: "all" }))).toThrow(refused);
    save(...rule({ see: "all" }));
    expect(broker.roles.find(owner).find((r) => r.name === "Good")?.permissions).toEqual([
      { can: ["see"], tables: ["book"], fields: ["all"], whose: "any", if: true },
    ]);
  });

  it("can't be changed by someone who can't manage roles", () => {
    const p = holder(rule({ see: "all", write: "all" }));
    expect(
      () => broker.roles.create(p, { name: "Mine", permissions: rule({ see: "all" }) }).id,
    ).toThrow(denied);
  });

  it("reach shared items only while they're shared", () => {
    const doc = book();
    const p = holder(rule({ whose: "shared", write: ["price"] }));
    expect(() => broker.get(p, doc.id, { drafts: true })).toThrow(denied);
    expect(broker.sharing.find(owner, { id: doc.id })?.map((s) => s.id)).toContain(p.id);
    broker.sharing.set(owner, doc.id, [p.id]);
    expect(broker.count(p, "book", { drafts: true })).toBe(1);
    expect(edit(p, doc, { price: 6 }).data.price).toBe(6);
    expect(broker.sharing.find(p, { id: doc.id })).toBeNull();
    broker.sharing.set(owner, doc.id, []);
    expect(broker.count(p, "book", { drafts: true })).toBe(0);
  });
});

describe("checking access with rules", () => {
  it("gives the same answer as really trying it, for each action and field", () => {
    const when = { stage: "idea" };
    const makers = [
      [rule({ see: ["price"] })],
      [rule({ if: when, write: ["price", "title"], also: ["publish"] })],
      [rule({ whose: "own", see: "all", write: ["notes"], also: ["delete"] })],
      [rule({ if: when, write: "all", also: ["publish", "delete"] }), rule({ see: ["tags"] })],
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
          const p = holder(...rules);
          let doc = book({ stage });
          if (live) doc = edit(owner, broker.publish(owner, doc.id), { notes: "waiting" });
          const said = broker.access.check(owner, { id: p.id }, doc.id);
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
          const opens = works(() => broker.get(p, doc.id, { drafts: true }));
          expect(opens).toBe(can.see);
          const data = opens
            ? broker.get(p, doc.id, { drafts: true }).data
            : can.read
              ? broker.get(p, doc.id).data
              : {};
          for (const field of said.fields) {
            if (field.name in broker.get(owner, doc.id, { drafts: true }).data)
              expect(field.name in data, field.name).toBe(field.access !== "hidden");
            const value = field.name === "stage" ? stage : good[field.name];
            const now = broker.get(owner, doc.id, { drafts: true });
            const unchanged = JSON.stringify(now.data[field.name]) === JSON.stringify(value);
            if (!unchanged && field.name !== "tags" && field.name !== "stage")
              expect(
                works(() => edit(p, now, { [field.name]: value })),
                field.name,
              ).toBe(field.access === "edit");
          }
          const after = broker.access.check(owner, { id: p.id }, doc.id).can;
          const allowed = (verb: string) => after.find((c) => c.verb === verb)?.allowed;
          const publish = allowed("publish");
          const trash = allowed("delete");
          expect(works(() => broker.publish(p, doc.id))).toBe(publish);
          expect(works(() => broker.trash.put(p, doc.id))).toBe(trash);
        }
  });

  it("checks a role, and says which permission applies", () => {
    const when = { stage: "idea" };
    const id = broker.roles.create(owner, {
      name: "Ideas",
      permissions: rule({ if: when, write: ["price"] }),
    }).id;
    const check = (stage: string) => broker.access.check(owner, { role: id }, book({ stage }).id);
    const write = (stage: string) => check(stage).can.find((c) => c.verb === "write");
    expect(write("idea")).toMatchObject({ allowed: true, permissions: [{ applies: true }] });
    expect(write("ready")).toMatchObject({ allowed: false, permissions: [{ applies: false }] });
    expect(check("idea").fields).toContainEqual({ name: "price", access: "edit" });
    expect(check("idea").fields).toContainEqual({ name: "notes", access: "hidden" });
    expect(check("idea").fields).toContainEqual({ name: "title", access: "read" });
    expect(check("ready").fields.every((x) => x.access === "hidden")).toBe(true);
  });
});

describe("fields with choices", () => {
  const titles = (where: Record<string, string>) =>
    broker.find(owner, "book", { query: where, drafts: true }).map((d) => d.data.title);

  it("hold one, or several", () => {
    book({ title: "A", days: ["mon", "tue"] });
    book({ title: "B", days: ["tue"] });
    expect(titles({ days: "tue" }).sort()).toEqual(["A", "B"]);
    expect(titles({ days: "mon" })).toEqual(["A"]);
    for (const wrong of [{ days: "mon" }, { days: ["wed"] }, { stage: "later" }])
      expect(() => book(wrong)).toThrow(expect.objectContaining({ code: "CF-DOC002" }));
  });

  it("can start out chosen, also for someone who can't choose", () => {
    expect(book().data.format).toBe("paper");
    expect(book({ format: "ebook" }).data.format).toBe("ebook");
    expect(book({ format: null }).data.format).toBeNull();
    const p = holder(rule({ see: "all", write: ["title"] }));
    expect(broker.createDraft(p, "book", { title: "Mine" }).data.format).toBe("paper");
    expect(() => broker.createDraft(p, "book", { title: "Mine", format: "ebook" })).toThrow(
      limited,
    );
  });
});
