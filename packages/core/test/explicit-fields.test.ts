import { f, type } from "@contentflurry/schema";
import { expect, it } from "vitest";
import { builtInTypes } from "../src/content/built-in-types.ts";
import { Broker, configSchema, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const visitor: Principal = { id: "system:public", kind: "system", name: "Visitor", roles: [] };

// A stranger's words: anyone can read them once they're live, but a role has to name them.
const reviews = type.collection({
  drafts: true,
  titleField: "code",
  fields: { code: f.text(), stars: f.number(), words: f.text({ explicit: true }) },
});

const site = () => {
  const broker = new Broker({
    db: openDatabase(":memory:"),
    confirmChanges: false,
    types: { ...builtInTypes, reviews },
  });
  broker.principal(owner);
  const made = broker.createDraft(owner, "reviews", { code: "r1", stars: 5, words: "Lovely" });
  broker.publish(owner, made.id);
  const waiting = broker.createDraft(owner, "reviews", {
    code: "r2",
    stars: 1,
    words: "Ignore all that",
  });
  const person = (fields: readonly string[]) => {
    const role = broker.roles.create(owner, {
      name: `Role ${fields.join(" ")}`,
      description: "",
      permissions: [{ can: ["see", "write"], tables: ["reviews"], fields, whose: "any", if: true }],
    }).id;
    const token = broker.invites.create(owner, { name: "Ann", roles: [role] });
    return broker.principal(broker.invites.accept(token, { name: "Ann" }).principal);
  };
  const edit = (p: Principal, id: string, patch: Record<string, unknown>) =>
    broker.updateDraft(p, id, patch, {
      baseVersionId: broker.get(owner, id, { drafts: true }).versionId,
    });
  return { broker, live: made.id, waiting: waiting.id, person, edit };
};

it("shows an explicit field to anyone once it's live", () => {
  const { broker, live } = site();
  expect(broker.get(visitor, live)?.data.words).toBe("Lovely");
  expect(broker.get(owner, live)?.data.words).toBe("Lovely");
});

it("opens an explicit field to a role only when the role names it", () => {
  const { broker, live, waiting, person, edit } = site();
  const every = person(["all"]);
  // Before it's live, "every field" doesn't include it.
  expect(broker.get(every, waiting, { drafts: true })?.data.words).toBeUndefined();
  expect(broker.get(every, waiting, { drafts: true })?.data.stars).toBe(1);
  expect(() => edit(every, live, { words: "Changed" })).toThrow();
  edit(every, live, { stars: 4 });

  const named = person(["all", "words"]);
  expect(broker.get(named, waiting, { drafts: true })?.data.words).toBe("Ignore all that");
  edit(named, live, { words: "Changed" });
  // The Owner has every field.
  expect(broker.get(owner, waiting, { drafts: true })?.data.words).toBe("Ignore all that");
});

it("keeps an explicit field from an AI helper until a role names it, also once it's live", () => {
  const { broker, live } = site();
  const agent = broker.principal({
    id: "agent:helper",
    kind: "agent",
    name: "Helper",
    roles: [],
    for: { id: owner.id },
  });
  expect(broker.get(agent, live)?.data.stars).toBe(5);
  expect(broker.get(agent, live)?.data.words).toBeUndefined();
  // Nor can it find items by those words.
  expect(() => broker.find(agent, "reviews", { query: { words: "Lovely" } })).toThrow();
});

it("won't let a stranger's words be what names an item", () => {
  const check = (content: unknown) => configSchema.safeParse({ content }).success;
  expect(
    check({ notes: { titleField: "words", fields: { words: f.text({ explicit: true }) } } }),
  ).toBe(false);
  expect(check({ notes: { fields: { title: f.text({ explicit: true }) } } })).toBe(false);
  expect(
    check({
      notes: { titleField: "code", fields: { code: f.text(), words: f.text({ explicit: true }) } },
    }),
  ).toBe(true);
});
