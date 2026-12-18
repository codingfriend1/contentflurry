import { f, type } from "@contentflurry/schema";
import { beforeEach, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const orders = type.collection({
  title: "item",
  fields: { item: f.text(), email: f.text() },
  personal: { email: "email", days: 30 },
});
let clock: Date;
let broker: Broker;
const order = (email: string, item: string) =>
  broker.publish(owner, broker.createDraft(owner, "order", { email, item }).id);
const items = () => broker.query(owner, "order", { drafts: true }).map((d) => String(d.data.item));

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

it("puts what's kept about someone in their data, and removes it with them", () => {
  order("Ann@Example.com", "Mug");
  order("bob@example.com", "Cup");
  const ann = broker.members.add(owner, "ann@example.com");
  const data = broker.members.exportFor(owner, ann.id);
  expect(data.kept).toEqual([
    expect.objectContaining({ type: "order", data: { email: "Ann@Example.com", item: "Mug" } }),
  ]);
  broker.members.remove(owner, ann.id);
  expect(items()).toEqual(["Cup"]);
});

it("forgets an item once it hasn't changed for as long as its type keeps it", () => {
  order("ann@example.com", "Mug");
  clock = new Date("2026-01-20T00:00:00Z");
  order("bob@example.com", "Cup");
  expect(broker.pruneKeptAbout()).toBe(0);
  clock = new Date("2026-02-05T00:00:00Z");
  expect(broker.pruneKeptAbout()).toBe(1);
  expect(items()).toEqual(["Cup"]);
});
