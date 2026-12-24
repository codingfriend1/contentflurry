import { f, settings, type } from "@contentflurry/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const orders = type.collection({
  titleField: "item",
  fields: {
    item: f.text(),
    email: f.email({ eraseOnRequest: true, autoEraseAfterDays: 30 }),
    name: f.text({ eraseOnRequest: true, autoEraseAfterDays: 30 }),
    address: f.text({ eraseOnRequest: true, requiredPreservationDays: 14, autoEraseAfterDays: 30 }),
    phone: f.text({ eraseOnRequest: true, autoEraseAfterDays: 7 }),
    company: f.text({
      eraseOnRequest: true,
      requiredPreservationDays: settings.taxRecordPreservationDays,
      autoEraseAfterDays: 30,
    }),
  },
});
// Orders are never published, so they're kept in a table of their own. A kind that is published keeps
// every version, and the details go from all of them.
describe.each([
  ["never published", false],
  ["published", true],
])("an item of a kind that's %s", (_, published) => {
  let clock: Date;
  let broker: Broker;
  const order = (email: string, item: string, more = {}) => {
    const d = broker.createDraft(owner, "order", { email, item, name: email.slice(0, 3), ...more });
    if (!published) {
      broker.updateDraft(owner, d.id, { name: `${email.slice(0, 3)} Lee` }, { baseVersionId: "" });
      return d.id;
    }
    const live = broker.publish(owner, d.id);
    // A second version, so the details are in an earlier one too.
    broker.updateDraft(
      owner,
      d.id,
      { name: `${email.slice(0, 3)} Lee` },
      { baseVersionId: live.versionId },
    );
    broker.publish(owner, d.id);
    return d.id;
  };
  const items = () => broker.find(owner, "order", { drafts: true }).map((d) => ({ ...d.data }));
  /** Every version's data, and every row of the kind's own table, as stored. */
  const stored = () => {
    // biome-ignore lint/complexity/useLiteralKeys: the database is protected, and only a test reads it.
    const db = broker["db"];
    const versions = db.ask<{ data: string }>("SELECT data FROM versions").map((v) => v.data);
    const table = db.ask("SELECT 1 FROM sqlite_master WHERE name = 'kind_order'").length
      ? db.ask("SELECT * FROM kind_order").map((row) => JSON.stringify(row))
      : [];
    return [...versions, ...table].join("\n");
  };

  beforeEach(() => {
    clock = new Date("2026-01-01T00:00:00Z");
    broker = new Broker({
      db: openDatabase(":memory:"),
      types: { order: published ? { ...orders, drafts: true } : orders },
      clock: () => clock,
    });
    broker.principal(owner);
    broker.mail.save(owner, "secret", {
      host: "smtp.example.com",
      port: 465,
      password: "pw",
      fromAddress: "site@example.com",
      topics: [],
    });
    broker.members.saveSettings(owner, { join: "anyone", helpAddress: "", waitDays: 3 });
  });

  it("puts what's kept about someone in their data, and takes it out when they're erased", () => {
    order("Ann@Example.com", "Mug");
    order("bob@example.com", "Cup");
    const ann = broker.members.create(owner, "ann@example.com");
    expect(broker.members.exportFor(owner, ann.id).kept).toEqual([
      expect.objectContaining({ type: "order", data: expect.objectContaining({ item: "Mug" }) }),
    ]);
    broker.members.remove(owner, ann.id);
    expect(items()).toEqual(
      expect.arrayContaining([
        { item: "Mug" },
        expect.objectContaining({ item: "Cup", name: "bob Lee" }),
      ]),
    );
    expect(stored()).not.toMatch(/Ann@Example|"Ann"|Ann Lee/);
  });

  it("keeps what the law needs until the record no longer has to be kept, as the owner sets it", () => {
    order("ann@example.com", "Mug", { company: "Quokka Ltd" });
    expect(broker.records.forget(owner, "ann@example.com")).toBe(1);
    expect(items()).toEqual([{ item: "Mug", company: "Quokka Ltd" }]);
    expect(broker.records.get()).toEqual({ place: "us", years: 7 });
    // From 2026: kept to the end of 2033.
    clock = new Date("2033-12-31T00:00:00Z");
    expect(broker.records.prune()).toBe(0);
    broker.records.save(owner, "de", 8);
    clock = new Date("2034-06-01T00:00:00Z");
    expect(broker.records.prune()).toBe(0);
    // The law changed: five years is enough now.
    broker.records.save(owner, "other", 5);
    expect(broker.records.prune()).toBe(1);
    expect(items()).toEqual([{ item: "Mug" }]);
    expect(stored()).not.toContain("Quokka");
    expect(() => broker.records.save(owner, "other", 0)).toThrow(/1 to 30/);
  });

  it("takes the details out once an item hasn't changed for as long as its type keeps them", () => {
    order("ann@example.com", "Mug");
    clock = new Date("2026-01-20T00:00:00Z");
    order("bob@example.com", "Cup");
    expect(broker.records.prune()).toBe(0);
    clock = new Date("2026-02-05T00:00:00Z");
    expect(broker.records.prune()).toBe(1);
    expect(broker.records.prune()).toBe(0);
    expect(items()).toEqual(
      expect.arrayContaining([
        { item: "Mug" },
        expect.objectContaining({ item: "Cup", email: "bob@example.com" }),
      ]),
    );
  });

  it("lets a field go sooner than the others, and still finds the rest by the address", () => {
    order("ann@example.com", "Mug", { phone: "555-0100" });
    clock = new Date("2026-01-10T00:00:00Z");
    expect(broker.records.prune()).toBe(1);
    expect(broker.records.prune()).toBe(0);
    expect(items()).toEqual([{ item: "Mug", email: "ann@example.com", name: "ann Lee" }]);
    expect(stored()).not.toContain("555-0100");
    expect(broker.records.forget(owner, "ann@example.com")).toBe(1);
    expect(items()).toEqual([{ item: "Mug" }]);
  });

  it("holds what the law needs once, when its days have passed", () => {
    order("ann@example.com", "Mug", { company: "Quokka Ltd" });
    clock = new Date("2026-02-05T00:00:00Z");
    expect(broker.records.prune()).toBe(1);
    expect(broker.records.prune()).toBe(0);
    expect(items()).toEqual([{ item: "Mug", company: "Quokka Ltd" }]);
  });

  it("remembers who asked, and erases what's preserved once its days are over", () => {
    order("ann@example.com", "Mug", { address: "1 Quokka Lane" });
    clock = new Date("2026-01-10T00:00:00Z");
    expect(broker.records.forget(owner, "ann@example.com")).toBe(1);
    expect(items()).toEqual([{ item: "Mug", address: "1 Quokka Lane" }]);
    expect(broker.records.prune()).toBe(0);
    clock = new Date("2026-01-16T00:00:00Z");
    expect(broker.records.prune()).toBe(1);
    expect(items()).toEqual([{ item: "Mug" }]);
    expect(stored()).not.toContain("Quokka");
    // Nothing is left to wait for.
    // biome-ignore lint/complexity/useLiteralKeys: the database is protected, and only a test reads it.
    expect(broker["db"].eraseRequests.every().all()).toEqual([]);
  });

  it("lets the owner change how long each field is kept, and go back", () => {
    const kept = () => broker.records.kept()[0];
    const save = (name: string, autoEraseAfterDays: number, requiredPreservationDays = 0) =>
      broker.records.keep(
        owner,
        "order",
        (kept()?.fields ?? []).map((f) =>
          f.name === name ? { name, autoEraseAfterDays, requiredPreservationDays } : f,
        ),
      );
    expect(kept()).toMatchObject({ type: "order", changed: false });
    order("ann@example.com", "Mug", { phone: "555-0100" });
    save("phone", 20, 10);
    expect(kept()).toMatchObject({ type: "order", changed: true });
    clock = new Date("2026-01-09T00:00:00Z");
    // The plugin says seven days, and the owner said twenty, ten of them even when they ask.
    expect(broker.records.prune()).toBe(0);
    broker.records.forget(owner, "ann@example.com");
    expect(items()).toEqual([expect.objectContaining({ phone: "555-0100" })]);
    clock = new Date("2026-01-12T00:00:00Z");
    expect(broker.records.prune()).toBe(1);
    expect(stored()).not.toContain("555-0100");

    expect(() => save("name", 31)).toThrow(/kept longer than `email`/);
    expect(() => save("name", 10, 11)).toThrow(/preserved for 11 days/);
    expect(() => save("name", Number.NaN)).toThrow(/1 to 3650/);
    const item = { name: "item", autoEraseAfterDays: 5, requiredPreservationDays: 0 };
    expect(() => broker.records.keep(owner, "order", [item])).toThrow(/isn't about a person/);
    const author: Principal = { id: "user:b", kind: "user", name: "B", roles: ["author"] };
    expect(() => broker.records.keep(author, "order", null)).toThrow();

    broker.records.keep(owner, "order", null);
    expect(kept()?.changed).toBe(false);
    expect(kept()?.fields).toContainEqual({
      name: "phone",
      autoEraseAfterDays: 7,
      requiredPreservationDays: 0,
    });
  });
});
