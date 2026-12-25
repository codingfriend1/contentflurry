import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
      stage: f.choice(["idea", "ready"]),
    },
  }),
};
const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const refused = expect.objectContaining({ code: "CF-AUTH001" });
const badRole = expect.objectContaining({ code: "CF-AUTH004" });
let broker: Broker;

beforeEach(() => {
  const mediaDir = mkdtempSync(join(tmpdir(), "cf-permissions-"));
  broker = new Broker({ db: openDatabase(":memory:"), types, mediaDir });
  broker.principal(owner);
});

const person = (name: string, ...permissions: Permission[]): Principal => {
  const role = broker.roles.create(owner, { name: `Role of ${name}`, permissions }).id;
  const token = broker.invites.create(owner, { name, roles: [role] });
  return broker.principal(broker.invites.accept(token, { name }).principal);
};
const writes: Permission = {
  can: ["create", "write"],
  tables: ["book"],
  fields: ["all"],
  whose: "own",
  if: true,
};
const book = (p: Principal, title: string, more = {}): Doc =>
  broker.createDraft(p, "book", { title, slug: title.toLowerCase(), ...more });
/** What a list shows, after checking that opening each book by itself gives the same answer. */
const seen = (p: Principal, all: readonly Doc[]) => {
  const list = broker.find(p, "book", { drafts: true }).map((d) => d.data.title as string);
  const single = all
    .filter((d) => broker.may(p, "see", { id: d.id }))
    .map((d) => d.data.title as string);
  expect(list.sort()).toEqual(single.sort());
  expect(
    broker
      .find(p, "book", { drafts: true })
      .map((d) => d.data.title)
      .sort(),
  ).toEqual(list);
  return list.join();
};

describe("whose: a team", () => {
  const read = (whose: Permission["whose"]): Permission => ({
    can: ["see"],
    tables: ["book"],
    fields: ["all"],
    whose,
    if: true,
  });
  let ann: Principal;
  let ben: Principal;
  let cleo: Principal;
  let teamA: string;
  let books: Doc[];
  beforeEach(() => {
    [ann, ben, cleo] = [person("Ann", writes), person("Ben", writes), person("Cleo", writes)];
    const team = (kind: string, name: string, members: Principal[]) =>
      broker.teams.create(owner, { kind, name, roles: [], members: members.map((m) => m.id) }).id;
    teamA = team("team", "Team A", [ann, ben]);
    team("team", "Team B", [cleo]);
    team("region", "South", [ben, cleo]);
    books = [book(ann, "A"), book(ben, "B"), book(cleo, "C"), book(owner, "O")];
  });

  it("opens what its people made, in lists and one by one", () => {
    expect(seen(person("1", read({ team: "Team A" })), books)).toBe("A,B");
    expect(seen(person("2", read({ region: "South" })), books)).toBe("B,C");
    expect(seen(person("3", read({ team: { $in: ["Team A", "Team B"] } })), books)).toBe("A,B,C");
    expect(seen(person("4", read({ team: "Team A", region: "South" })), books)).toBe("B");
    expect(seen(person("5", read("any")), books)).toBe("A,B,C,O");
  });

  it("follows who is in it, and a new name", () => {
    const dee = person("Dee", read({ team: "Team A" }));
    broker.teams.update(owner, teamA, { name: "Team Z", roles: [], members: [ben.id] });
    expect(seen(broker.principal(dee), books)).toBe("B");
    const role = broker.roles.find(owner).find((r) => r.name === "Role of Dee");
    expect(role?.permissions).toEqual([read({ team: "Team Z" })]);
  });

  it("opens nothing once the team is gone, not even to a new one with its name", () => {
    const dee = person("Dee", read({ team: "Team A" }), read("own"));
    broker.teams.remove(owner, teamA);
    broker.teams.create(owner, { name: "Team A", roles: [], members: [ann.id] });
    expect(seen(broker.principal(dee), books)).toBe("");
    const role = broker.roles.find(owner).find((r) => r.name === "Role of Dee");
    expect(role?.permissions).toEqual([read("own")]);
  });

  it("has to exist, and keeps its kind while a role names it", () => {
    for (const whose of [{ team: "Team C" }, { region: "Team A" }, { team: "" }])
      expect(
        () => broker.roles.create(owner, { name: "X", permissions: [read(whose)] }).id,
      ).toThrow(badRole);
    person("Dee", read({ team: "Team A" }));
    expect(() =>
      broker.teams.update(owner, teamA, { kind: "region", name: "Team A", roles: [], members: [] }),
    ).toThrow();
  });
});

describe("the field published", () => {
  it("is opened only by its name", () => {
    const ann = person("Ann", writes);
    const mine = book(ann, "A");
    expect(() => broker.publish(ann, mine.id)).toThrow(refused);
    const ben = person("Ben", writes, {
      can: ["write"],
      tables: ["book"],
      fields: ["published"],
      whose: "own",
      if: { stage: "ready" },
    });
    const ready = book(ben, "B", { stage: "ready" });
    expect(() => broker.publish(ben, book(ben, "C", { stage: "idea" }).id)).toThrow(refused);
    expect(broker.publish(ben, ready.id).status).toBe("published");
    expect(() => broker.publish(ben, mine.id)).toThrow(refused);
  });

  it("can keep what's live out of reach", () => {
    const draft = book(owner, "Draft");
    const live = book(owner, "Live");
    broker.publish(owner, live.id);
    const ann = person("Ann", { ...writes, whose: "any", if: { published: false } });
    expect(seen(ann, [draft, live])).toBe("Draft");
    expect(() =>
      broker.updateDraft(ann, live.id, { title: "X" }, { baseVersionId: live.versionId }),
    ).toThrow(refused);
  });

  it("never shows a waiting change to someone who may only see what's live", () => {
    const doc = broker.publish(owner, book(owner, "Live", { notes: "old" }).id);
    broker.updateDraft(owner, doc.id, { notes: "secret" }, { baseVersionId: doc.versionId });
    const ann = person("Ann", {
      can: ["see"],
      tables: ["book"],
      fields: ["notes"],
      whose: "any",
      if: { published: true },
    });
    expect(() => broker.find(ann, "book", { drafts: true })).toThrow(refused);
    expect(() => broker.get(ann, doc.id, { drafts: true })).toThrow(refused);
    expect(broker.get(ann, doc.id).data.notes).toBe("old");
    expect(JSON.stringify(broker.search.find(ann, "secret"))).not.toContain("secret");
  });
});

describe("permissions of their own", () => {
  it("creating one isn't the same as changing one", () => {
    const ann = person("Ann", { ...writes, can: ["write"], whose: "any" });
    expect(broker.mayCreate(ann, "book")).toBe(false);
    expect(() => book(ann, "A")).toThrow(refused);
    const theirs = book(owner, "O");
    broker.updateDraft(ann, theirs.id, { notes: "x" }, { baseVersionId: theirs.versionId });
  });

  it("sharing has to be opened, also for what they made", () => {
    const share: Permission = { can: ["share"], tables: ["book"], whose: "own", if: true };
    const [ann, ben] = [person("Ann", writes), person("Ben", writes, share)];
    const helper = person("Helper", { ...writes, whose: "shared" });
    expect(() => broker.sharing.set(ann, book(ann, "A").id, [helper.id])).toThrow(refused);
    const theirs = book(ben, "B");
    broker.sharing.set(ben, theirs.id, [helper.id]);
    expect(seen(helper, [theirs])).toBe("B");
    // Only sharing opens no fields, but writing opens them on the same books.
    expect(broker.sees(ben, "book", "notes")).toBe(true);
    expect(broker.sees(person("Cleo", { ...share, whose: "any" }, writes), "book", "notes")).toBe(
      false,
    );
  });

  it("deleting images can be about only the ones they added", () => {
    const add: Permission = {
      can: ["see", "create", "write"],
      tables: ["images"],
      fields: ["all"],
      whose: "any",
      if: true,
    };
    const own: Permission = { can: ["delete"], tables: ["images"], whose: "own", if: true };
    const [ann, ben] = [person("Ann", add), person("Ben", add, own)];
    // The same file twice is one image, so they differ.
    const image = (p: Principal, filename: string) =>
      broker.images.create(p, { filename, bytes: Buffer.concat([png, Buffer.from(filename)]) });
    const [a, b] = [image(ann, "a.png"), image(ben, "b.png")];
    expect(() => broker.images.trash(ann, a.id)).toThrow(refused);
    expect(() => broker.images.trash(ben, a.id)).toThrow(refused);
    broker.images.trash(ben, b.id);
  });

  it("a kind of content can't have a field that a permission uses as a word", () => {
    for (const name of ["all", "published"])
      expect(
        () =>
          new Broker({
            db: openDatabase(":memory:"),
            types: { odd: type.collection({ fields: { [name]: f.text() } }) },
          }),
      ).toThrow(/something else in a role/);
  });
});
