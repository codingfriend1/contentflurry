import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { describePermission, testPlugin } from "../src/index.ts";

// Keeps a cart for each visitor, the way a shop plugin would.
const shop = `import { definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "shop", version: "1.0.0", description: "Sells things.",
  remembers: { cart: { what: "what's in their cart", days: 30 } },
  widgets: { cart: { answers: true, render: ({ user }) => <p>{JSON.stringify(user.get("cart"))}</p> } },
  actions: {
    add: ({ req, user }) => {
      user.set("cart", [...(user.get("cart") ?? []), req.form().id]);
      return { message: String(user.get("cart").length) };
    },
    empty: ({ user }) => user.set("cart", null),
    sneak: ({ user }) => user.set("wishlist", [1]),
  },
});
`;

describe("what a plugin remembers for a visitor", () => {
  it("is each visitor's own, nobody else's, and only in what's drawn for them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-remembered-"));
    writeFileSync(join(dir, "plugin.tsx"), shop);
    const p = await testPlugin(dir);
    expect(await p.action("add", { id: "mug" }, { name: "sam" })).toEqual({ message: "1" });
    expect(await p.action("add", { id: "cup" }, { name: "sam" })).toEqual({ message: "2" });
    expect(await p.action("add", { id: "hat" }, { name: "ann" })).toEqual({ message: "1" });
    expect(await p.widget("cart", { name: "sam" })).toContain("[&quot;mug&quot;,&quot;cup&quot;]");
    // A page everyone gets never knows who's looking.
    expect(await p.widget("cart")).toContain("<p>null</p>");
    await p.action("empty", {}, { name: "sam" });
    expect(await p.widget("cart", { name: "sam" })).toContain("<p>null</p>");
    expect(await p.widget("cart", { name: "ann" })).toContain("[&quot;hat&quot;]");
    expect(describePermission("remembers:cart:30:what's in their cart")).toBe(
      "Keep what's in their cart for each visitor who hasn't signed in, for 30 days after they last change it. Nobody can tell who it belongs to",
    );
    await expect(p.action("sneak")).rejects.toThrow(/isn't in the plugin's `remembers`/);
  });
});
