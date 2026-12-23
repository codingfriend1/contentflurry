import { f, type } from "@contentflurry/schema";
import { expect, it } from "vitest";
import { builtInTypes } from "../src/content/built-in-types.ts";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
// The site's own code, such as what records who sent a message.
const site: Principal = {
  id: "system:site",
  kind: "system",
  name: "Site",
  permissions: [
    { can: ["see", "write"], tables: ["messages"], fields: ["all"], whose: "any", if: true },
  ],
};

it("keeps what only the site knows out of every request, the Owner's too", () => {
  const broker = new Broker({
    db: openDatabase(":memory:"),
    confirmChanges: false,
    types: {
      ...builtInTypes,
      messages: type.collection({
        fields: { title: f.text(), fromStaff: f.boolean({ bySite: true }) },
      }),
    },
  });
  broker.principal(owner);
  expect(() => broker.createDraft(owner, "messages", { title: "Hi", fromStaff: true })).toThrow(
    /set by the site/,
  );
  const made = broker.createDraft(owner, "messages", { title: "Hi" });
  const base = () => ({ baseVersionId: broker.get(owner, made.id, { drafts: true }).versionId });
  expect(() => broker.updateDraft(owner, made.id, { fromStaff: true }, base())).toThrow(
    /set by the site/,
  );
  // The Owner still sees it, and changes the rest.
  broker.updateDraft(owner, made.id, { title: "Hello" }, base());
  expect(broker.fieldAccess(owner, { id: made.id }).edit).not.toContain("fromStaff");

  broker.updateDraft(site, made.id, { fromStaff: true }, base());
  expect(broker.get(owner, made.id, { drafts: true }).data.fromStaff).toBe(true);
});

it("lets the plugin a type is from set what only the site knows, and no other plugin", () => {
  const orders = type.collection({
    fields: { title: f.text(), paid: f.boolean({ bySite: true }) },
  });
  const broker = new Broker({
    db: openDatabase(":memory:"),
    confirmChanges: false,
    types: { ...builtInTypes, "plugins.my_shop.orders": orders, "plugins.other.orders": orders },
  });
  const plugin = (name: string): Principal => ({
    id: `plugin:${name}`,
    kind: "plugin",
    name,
    permissions: [
      {
        can: ["see", "create", "write"],
        tables: ["plugins.my_shop.orders", "plugins.other.orders"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
    ],
  });
  expect(
    broker.createDraft(plugin("my-shop"), "plugins.my_shop.orders", { title: "A", paid: true })
      .type,
  ).toBe("plugins.my_shop.orders");
  expect(() =>
    broker.createDraft(plugin("my-shop"), "plugins.other.orders", { title: "A", paid: true }),
  ).toThrow(/set by the site/);
});
