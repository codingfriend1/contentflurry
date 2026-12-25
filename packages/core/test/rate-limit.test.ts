import { f, type } from "@contentflurry/schema";
import { expect, it } from "vitest";
import { builtInTypes } from "../src/content/built-in-types.ts";
import { Broker, configSchema, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };

it("lets one person add only so many of a type in a while, and says when they can again", () => {
  let now = new Date("2027-01-01T10:00:00Z");
  const broker = new Broker({
    db: openDatabase(":memory:"),
    confirmChanges: false,
    clock: () => now,
    types: {
      ...builtInTypes,
      reviews: type.collection({
        rateLimit: { most: 2, minutes: 10 },
        fields: { text: f.text() },
      }),
    },
  });
  broker.principal(owner);
  const role = broker.roles.create(owner, {
    name: "Reviewers",
    permissions: [
      {
        can: ["create", "see", "write", "delete"],
        tables: ["reviews"],
        fields: ["all"],
        whose: "own",
        if: true,
      },
    ],
  }).id;
  const token = broker.invites.create(owner, { name: "Ann", roles: [role] });
  const ann = broker.principal(broker.invites.accept(token, { name: "Ann" }).principal);

  const add = (p: Principal) => broker.createDraft(p, "reviews", { text: "Good" });
  const first = add(ann);
  add(ann);
  // Removing one doesn't make room: it still happened.
  broker.trash.put(ann, first.id);
  expect(() => add(ann)).toThrow(/at most 2 reviews in 10 minutes/);
  expect(() => add(ann)).toThrow(
    expect.objectContaining({ fix: expect.stringMatching(/^Wait 10 minutes,/) }),
  );
  // Whoever manages the site isn't counted.
  for (let i = 0; i < 3; i++) add(owner);
  now = new Date("2027-01-01T10:10:01Z");
  expect(add(ann).type).toBe("reviews");
});

it("checks the limit in the settings file", () => {
  const check = (rateLimit: unknown) =>
    configSchema.safeParse({ content: { reviews: { rateLimit, fields: {} } } }).success;
  expect(check({ most: 5, minutes: 10 })).toBe(true);
  expect(check({ most: 0, minutes: 10 })).toBe(false);
  expect(check({ most: 5 })).toBe(false);
});
