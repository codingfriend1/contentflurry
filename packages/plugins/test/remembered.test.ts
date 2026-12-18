import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { describePermission, testPlugin } from "../src/index.ts";

// Keeps a cart for each visitor, the way a shop plugin would.
const shop = `import { definePlugin, el } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "shop", version: "1.0.0", description: "Sells things.",
  remembers: { cart: { what: "what's in their cart", days: 30 } },
  fragments: { footer: "cart" },
  routes: { add: "add", empty: "empty", sneak: "sneak" },
  handlers: {
    add: ({ form }, ctx) => {
      const cart = ctx.recall("cart") ?? [];
      ctx.remember("cart", [...cart, form.id]);
      return { message: String(ctx.recall("cart").length) };
    },
    empty: (_, ctx) => { ctx.remember("cart", null); },
    sneak: (_, ctx) => { ctx.remember("wishlist", [1]); },
    cart: (_, ctx) => {
      if (ctx.settings.write) ctx.remember("cart", ["x"]);
      return el("p", null, JSON.stringify(ctx.recall("cart")));
    },
  },
});
`;

describe("what a plugin remembers for a visitor", () => {
  it("is each visitor's own, nobody else's, and only in what's drawn for them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-remembered-"));
    writeFileSync(join(dir, "plugin.ts"), shop);
    const p = await testPlugin(dir);
    expect(await p.post("add", { id: "mug" }, { name: "sam" })).toEqual({ message: "1" });
    expect(await p.post("add", { id: "cup" }, { name: "sam" })).toEqual({ message: "2" });
    expect(await p.post("add", { id: "hat" }, { name: "ann" })).toEqual({ message: "1" });
    expect(await p.slot("footer", "/", { name: "sam" })).toContain(
      "[&quot;mug&quot;,&quot;cup&quot;]",
    );
    // A page everyone gets never knows who's looking.
    expect(await p.slot("footer")).toContain("<p>null</p>");
    await p.post("empty", {}, { name: "sam" });
    expect(await p.slot("footer", "/", { name: "sam" })).toContain("<p>null</p>");
    expect(await p.slot("footer", "/", { name: "ann" })).toContain("[&quot;hat&quot;]");
    expect(describePermission("remembers:cart:30:what's in their cart")).toBe(
      "Keep what's in their cart for each visitor who hasn't signed in, for 30 days after they last change it. Nobody can tell who it belongs to",
    );
    await expect(p.post("sneak")).rejects.toThrow(/isn't in the plugin's `remembers`/);
  });
});
