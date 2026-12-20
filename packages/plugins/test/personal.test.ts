import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { describePermission, loadPlugin, testPlugin } from "../src/index.ts";

// Keeps orders, each about the person who placed it, the way a shop plugin would.
const shop = (personal = 'personal: { emailField: "email", deleteAfterDays: 2555 },') => `
import { definePlugin, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "shop", version: "1.0.0", description: "Sells things.",
  types: { shop_order: type.collection({ title: "item", fields: { item: f.text(), email: f.text() }, ${personal} }) },
  actions: {
    order: async ({ req, user, content }) => {
      const form = req.form();
      await content.shop_order.create({ item: form.item, email: user.me?.email ?? form.email });
    },
    mine: async ({ user: { me }, content }) => {
      if (!me) return { message: "Sign in to see your orders" };
      const all = await content.shop_order.find({ query: { email: me.email } });
      return { message: all.map((o) => o.item).join(", ") };
    },
  },
});
`;
const folder = (text: string) => {
  const dir = mkdtempSync(join(tmpdir(), "cf-personal-"));
  writeFileSync(join(dir, "plugin.ts"), text);
  return dir;
};

describe("a type about people", () => {
  it("lets a plugin file a guest's order and find it again once they've signed in", async () => {
    const p = await testPlugin(folder(shop()));
    await p.action("order", { item: "Mug", email: "ann@example.com" });
    await p.action("order", { item: "Cup" }, { email: "ann@example.com" });
    await p.action("order", { item: "Hat", email: "bob@example.com" });
    expect(await p.action("mine")).toEqual({ message: "Sign in to see your orders" });
    expect(await p.action("mine", {}, { email: "ann@example.com" })).toEqual({
      message: expect.stringMatching(/^(Mug, Cup|Cup, Mug)$/),
    });
    expect(describePermission("personal:shop_order:2555:email:")).toContain(
      "each about one person with their email address. Those are in that person's data",
    );
    expect(describePermission("personal:shop_order:2555:email,name,company:company")).toContain(
      "each about one person: email, name, and company. Those are in that person's data when they download it. When they're erased, or 2555 days after it last changes, those details are taken out and the rest stays, such as what was bought and for how much. company stays as long as the law where you are needs it",
    );
  });

  it("asks before it sees who's signed in when it keeps nothing about people", async () => {
    const asks = async (text: string) => (await loadPlugin(folder(text))).info.permissions;
    expect(await asks(shop())).not.toContain("people:read:members");
    expect(await asks(shop(""))).toContain("people:read:members");
    const hides = shop("").replaceAll("user.me?", 'user["m" + "e"]?');
    const p = await testPlugin(folder(hides.replace("user: { me }", 'user: { ["m" + "e"]: me }')));
    await expect(p.action("mine", {}, { email: "ann@example.com" })).rejects.toThrow(
      /only a plugin that keeps things about people/,
    );
  });

  it("names only its own fields as personal, and only those for tax", async () => {
    await expect(
      testPlugin(
        folder(
          shop('personal: { emailField: "email", deleteAfterDays: 30, otherFields: ["phone"] },'),
        ),
      ),
    ).rejects.toThrow(/name only its own fields/);
    await expect(
      testPlugin(
        folder(
          shop('personal: { emailField: "email", deleteAfterDays: 30, keepForTax: ["item"] },'),
        ),
      ),
    ).rejects.toThrow(/name only fields that are in/);
  });

  it("needs the field with the address to be text", async () => {
    await expect(
      testPlugin(folder(shop('personal: { emailField: "item2", deleteAfterDays: 30 },'))),
    ).rejects.toThrow(/name one of its text fields/);
  });
});
