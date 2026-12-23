import { f, type } from "@contentflurry/schema";
import { expect, it } from "vitest";
import { builtInTypes } from "../src/content/built-in-types.ts";
import { Broker, configSchema, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };

const site = () => {
  const broker = new Broker({
    db: openDatabase(":memory:"),
    confirmChanges: false,
    types: { ...builtInTypes, reports: type.collection({ fields: { title: f.text() } }) },
    peopleFields: {
      plan: f.choice(["free", "paid"]),
      birthday: f.datetime({ self: true }),
    },
  });
  broker.principal(owner);
  return broker;
};

const invite = (broker: Broker, roles: string[]) => {
  const token = broker.invites.create(owner, { name: "Ann", roles });
  return broker.principal(broker.invites.accept(token, { name: "Ann" }).principal);
};

it("opens what a role allows only to people whose site-set fields fit", () => {
  const broker = site();
  const role = broker.roles.create(owner, {
    name: "Paid readers",
    description: "",
    permissions: [
      {
        can: ["see"],
        tables: ["reports"],
        fields: ["all"],
        whose: "any",
        if: true,
        asker: { plan: "paid" },
      },
    ],
  }).id;
  const ann = invite(broker, [role]);
  expect(broker.may(ann, "read", "reports")).toBe(false);

  broker.people.set(owner, ann.id, { plan: "paid" });
  expect(broker.people.of(ann, ann.id)).toEqual({ plan: "paid" });
  expect(broker.may(ann, "read", "reports")).toBe(true);

  // They can't change it themselves, only a field marked `self`.
  expect(() => broker.people.set(ann, ann.id, { plan: "free" })).toThrow();
  expect(broker.people.set(ann, ann.id, { birthday: "1990-05-01T00:00:00.000Z" })).toEqual({
    plan: "paid",
    birthday: "1990-05-01T00:00:00.000Z",
  });
  expect(() => broker.people.set(owner, ann.id, { plan: "gold" })).toThrow(/can't be saved/);
  expect(() => broker.people.set(owner, ann.id, { height: 2 })).toThrow(/no field called height/);

  broker.people.set(owner, ann.id, { plan: null });
  expect(broker.may(ann, "read", "reports")).toBe(false);
});

it("refuses a role that depends on a field people can change themselves", () => {
  const broker = site();
  expect(() =>
    broker.roles.create(owner, {
      name: "Grown-ups",
      description: "",
      permissions: [
        {
          can: ["see"],
          tables: ["reports"],
          fields: ["all"],
          whose: "any",
          if: true,
          asker: { birthday: { $lt: "2008-01-01T00:00:00.000Z" } },
        },
      ],
    }),
  ).toThrow(/can change their own birthday/);
});

it("reads people fields from the settings file", () => {
  const parsed = configSchema.parse({ people: { fields: { plan: f.choice(["free", "paid"]) } } });
  expect(Object.keys(parsed.people.fields)).toEqual(["plan"]);
  expect(configSchema.parse({}).people.fields).toEqual({});
});
