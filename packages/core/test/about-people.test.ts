import { f, type } from "@contentflurry/schema";
import { beforeEach, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const orders = type.collection({
  title: "item",
  fields: { item: f.text(), email: f.text(), name: f.text(), company: f.text() },
  personal: { email: "email", days: 30, fields: ["name", "company"], forTax: ["company"] },
});
let clock: Date;
let broker: Broker;
const order = (email: string, item: string, more = {}) => {
  const d = broker.createDraft(owner, "order", { email, item, name: email.slice(0, 3), ...more });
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
const items = () => broker.query(owner, "order", { drafts: true }).map((d) => ({ ...d.data }));
/** Every version's data, as stored. */
const stored = () =>
  // biome-ignore lint/complexity/useLiteralKeys: the database is protected, and only a test reads it.
  broker["db"]
    .ask<{ data: string }>("SELECT data FROM versions")
    .map((v) => v.data)
    .join("\n");

beforeEach(() => {
  clock = new Date("2026-01-01T00:00:00Z");
  broker = new Broker({
    db: openDatabase(":memory:"),
    types: { order: orders },
    clock: () => clock,
  });
  broker.principal(owner);
  broker.saveMail(owner, "secret", {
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
  const ann = broker.members.add(owner, "ann@example.com");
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
  expect(broker.forgetSomeone(owner, "ann@example.com")).toBe(1);
  expect(items()).toEqual([{ item: "Mug", company: "Quokka Ltd" }]);
  expect(broker.recordKeeping()).toEqual({ place: "us", years: 7 });
  // From 2026: kept to the end of 2033.
  clock = new Date("2033-12-31T00:00:00Z");
  expect(broker.pruneKeptAbout()).toBe(0);
  broker.saveRecordKeeping(owner, "de", 8);
  clock = new Date("2034-06-01T00:00:00Z");
  expect(broker.pruneKeptAbout()).toBe(0);
  // The law changed: five years is enough now.
  broker.saveRecordKeeping(owner, "other", 5);
  expect(broker.pruneKeptAbout()).toBe(1);
  expect(items()).toEqual([{ item: "Mug" }]);
  expect(stored()).not.toContain("Quokka");
  expect(() => broker.saveRecordKeeping(owner, "other", 0)).toThrow(/1 to 30/);
});

it("takes the details out once an item hasn't changed for as long as its type keeps them", () => {
  order("ann@example.com", "Mug");
  clock = new Date("2026-01-20T00:00:00Z");
  order("bob@example.com", "Cup");
  expect(broker.pruneKeptAbout()).toBe(0);
  clock = new Date("2026-02-05T00:00:00Z");
  expect(broker.pruneKeptAbout()).toBe(1);
  expect(broker.pruneKeptAbout()).toBe(0);
  expect(items()).toEqual(
    expect.arrayContaining([
      { item: "Mug" },
      expect.objectContaining({ item: "Cup", email: "bob@example.com" }),
    ]),
  );
});
