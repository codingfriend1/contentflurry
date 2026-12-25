import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ContentType, f, type } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] } as const;

const event = (fields: ContentType["fields"]) => ({
  event: type.collection({
    route: "/events/:slug",
    titleField: "title",
    fields: { title: f.text({ required: true }), slug: f.slug(), ...fields },
  }),
});

/** A site whose settings file is changed: each `open` is a start with other types. */
function site(db = openDatabase(":memory:")) {
  const dir = mkdtempSync(join(tmpdir(), "cf-fit-"));
  let tick = 0;
  return (types: Record<string, ContentType>) => {
    const broker = new Broker({
      db,
      types,
      backupDir: dir,
      confirmChanges: false,
      clock: () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)),
    });
    broker.principal(owner);
    return broker;
  };
}
const save = (broker: Broker, data: Record<string, unknown>) =>
  broker.publish(
    owner,
    broker.createDraft(owner, "event", { title: "Fair", slug: "fair", ...data }).id,
  );

describe("when a content type changes", () => {
  it("knows comments, which are items without being a type of the site", () => {
    const db = openDatabase(":memory:");
    const at = "2026-01-01T00:00:00.000Z";
    db.exec(`INSERT INTO documents (id, type, locale, status, created_by, created_at, updated_at)
      VALUES ('c1', 'comments', 'en', 'published', 'system:comments', '${at}', '${at}')`);
    expect(site(db)(event({})).fitting.misfits(owner)).toEqual([]);
  });

  it("also moves what's in the trash, so the site starts", () => {
    const open = site();
    const before = open(event({ place: f.text() }));
    const { id } = save(before, { place: "Barn" });
    before.trash.put(owner, id);
    const after = open(event({ venue: f.text({ renamedFrom: "place" }) }));
    expect(after.fitting.apply()).toBe(1);
    after.trash.takeOut(owner, id);
    expect(after.get(owner, id, { drafts: true }).data.venue).toBe("Barn");
  });

  it("moves a renamed field along, live, in drafts and in history, after a backup", () => {
    const open = site();
    const before = open(event({ place: f.text({ indexed: true }), note: f.text() }));
    const { id, versionId } = save(before, { place: "Barn" });
    before.updateDraft(owner, id, { place: "Hall" }, { baseVersionId: versionId });
    expect(before.fitting.apply()).toBe(0);
    expect(before.backups.find(owner)).toEqual([]);

    const after = open(
      event({ venue: f.text({ indexed: true, renamedFrom: "place" }), note: f.text() }),
    );
    expect(after.fitting.apply()).toBe(1);
    expect(after.get(owner, id, { drafts: true })?.data.venue).toBe("Hall");
    expect(after.find(owner, "event", { query: { venue: "Barn" } })).toHaveLength(1);
    expect(after.backups.find(owner).map((b) => b.reason)).toEqual(["before-change"]);
    expect(after.fitting.misfits(owner)).toEqual([]);
    // Once is enough.
    expect(after.fitting.apply()).toBe(0);
    expect(open(event({ venue: f.text({ indexed: true }) })).get(owner, id)?.data.venue).toBe(
      "Barn",
    );
  });

  it("never writes over what the new field already has", () => {
    const open = site();
    const both = open(event({ place: f.text(), venue: f.text() }));
    const { id } = save(both, { place: "Old", venue: "New" });
    const after = open(event({ venue: f.text({ renamedFrom: "place" }) }));
    expect(after.fitting.apply()).toBe(0);
    expect(after.get(owner, id)?.data).toMatchObject({ place: "Old", venue: "New" });
    expect(after.fitting.misfits(owner)).toMatchObject([
      { field: "place", problem: "no field", items: 1 },
    ]);
  });

  it("reshapes values that lose nothing by it", () => {
    const open = site();
    const before = open(
      event({
        topic: f.reference("categories"),
        area: f.reference("categories", { many: true }),
        about: f.text({ multiline: true }),
        size: f.number(),
      }),
    );
    const category = before.createDraft(owner, "categories", { name: "A", slug: "a" });
    before.publish(owner, category.id);
    const { id } = save(before, {
      topic: category.id,
      area: [category.id],
      about: "One\n\nTwo",
      size: 4,
    });
    const after = open(
      event({
        topic: f.reference("categories", { many: true, indexed: true }),
        area: f.reference("categories"),
        about: f.richText(),
        size: f.text(),
      }),
    );
    after.fitting.apply();
    expect(after.get(owner, id)?.data).toMatchObject({
      topic: [category.id],
      area: category.id,
      about: { type: "doc", content: [{ type: "paragraph" }, { type: "paragraph" }] },
      size: "4",
    });
    expect(after.fitting.misfits(owner)).toEqual([]);
  });

  it("keeps what has no place any more, says so, and still lets people edit and publish", () => {
    const open = site();
    const before = open(event({ place: f.text(), size: f.text(), kind: f.text() }));
    const { id, versionId } = save(before, { place: "Barn", size: "big" });
    const after = open(event({ size: f.number(), kind: f.text() }));
    expect(after.fitting.apply()).toBe(0);
    expect(after.fitting.misfits(owner)).toEqual([
      { type: "event", field: "place", problem: "no field", items: 1, example: id },
      { type: "event", field: "size", problem: "doesn't fit", items: 1, example: id },
    ]);
    const edited = after.updateDraft(
      owner,
      id,
      { size: 3, kind: "x" },
      { baseVersionId: versionId },
    );
    after.publish(owner, id);
    expect(after.get(owner, id)?.data).toMatchObject({ size: 3, place: "Barn" });
    expect(() =>
      after.updateDraft(owner, id, { place: "x" }, { baseVersionId: edited.versionId }),
    ).toThrow(/nothing called “place”/);
    // It's back once the field is.
    expect(open(event({ place: f.text() })).get(owner, id)?.data.place).toBe("Barn");
    expect(open({}).fitting.misfits(owner)).toEqual([
      { type: "event", field: null, problem: "no type", items: 1, example: id },
    ]);
  });

  it("renames it in roles, rules and saved views, so nobody sees more or less than before", () => {
    const open = site();
    const before = open(event({ price: f.number(), secret: f.text() }));
    const { id } = save(before, { price: 5, secret: "shh" });
    const role = before.roles.create(owner, {
      name: "Helper",
      permissions: [
        {
          can: ["see"],
          tables: ["event"],
          fields: ["price"],
          whose: "any",
          if: { price: { $gt: 1 } },
        },
      ],
    }).id;
    const { principal } = before.invites.accept(
      before.invites.create(owner, { name: "Sam", roles: [role] }),
      {
        name: "Sam",
      },
    );
    before.savedViews.save(owner, "event", {
      name: "Cheap",
      query: "in_price=1&sort=title",
      shared: true,
    });

    const after = open(
      event({
        cost: f.number({ renamedFrom: "price" }),
        hidden: f.text({ renamedFrom: "secret" }),
      }),
    );
    after.fitting.apply();
    const seen = after.get(after.principal(principal as Principal), id, { drafts: true })?.data;
    expect(seen?.cost).toBe(5);
    expect(JSON.stringify(seen)).not.toContain("shh");
    expect(after.savedViews.find(owner, "event")[0]?.query).toBe("in_cost=1&sort=title");
  });

  it("brings an older backup in line too", async () => {
    const open = site();
    const before = open(event({ place: f.text() }));
    const { id } = save(before, { place: "Barn" });
    const { name } = before.backups.create(owner);
    const after = open(event({ venue: f.text({ renamedFrom: "place" }) }));
    after.fitting.apply();
    await after.backups.restore(owner, name);
    expect(after.get(owner, id)?.data.venue).toBe("Barn");
  });
});
