import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { testPlugin } from "../src/index.ts";

// Sells what's in stock, a cart at a time, the way a shop plugin would.
const shop = `import { definePlugin, el } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "shop", version: "1.0.0", description: "Sells things.",
  fragments: { footer: "left", top: "sneak" },
  routes: { stock: "stock", buy: "buy" },
  handlers: {
    stock: ({ req, counts }) => {
      const { id, n } = req.form();
      counts.set("stock", id, Number(n));
    },
    buy: ({ req, counts }) => {
      const cart = req.form().ids.split(",");
      const left = counts.add(cart.map((id) => ({ name: "stock", key: id, by: -1, min: 0 })));
      return { message: left ? "Bought, " + left.join(" and ") + " left" : "Sold out" };
    },
    left: ({ counts }) => el("p", null, JSON.stringify(counts.get("stock", ["mug", "cup", "plate"]))),
    one: ({ counts }) => counts.get("stock", "cup"),
    sneak: ({ counts }) => {
      counts.add([{ name: "stock", key: "mug", by: -1 }]);
    },
  },
});
`;

describe("a plugin's counts", () => {
  it("never go past their limits, and a change of several happens whole or not at all", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-counts-"));
    writeFileSync(join(dir, "plugin.ts"), shop);
    const p = await testPlugin(dir);
    await p.post("stock", { id: "mug", n: "1" });
    await p.post("stock", { id: "cup", n: "2" });
    expect(await p.slot("footer")).toContain(
      "{&quot;mug&quot;:1,&quot;cup&quot;:2,&quot;plate&quot;:0}",
    );
    expect(await p.post("buy", { ids: "mug,cup" })).toEqual({ message: "Bought, 0 and 1 left" });
    // The mug is gone, so the cup stays too.
    expect(await p.post("buy", { ids: "cup,mug" })).toEqual({ message: "Sold out" });
    expect(await p.slot("footer")).toContain(
      "{&quot;mug&quot;:0,&quot;cup&quot;:1,&quot;plate&quot;:0}",
    );
    expect(await p.call("one")).toBe(1);
    // Two in one cart count as two.
    await p.post("stock", { id: "plate", n: "1" });
    expect(await p.post("buy", { ids: "plate,plate" })).toEqual({ message: "Sold out" });
    await expect(p.post("stock", { id: "mug", n: "1.5" })).rejects.toThrow(/whole numbers/);
    await expect(p.slot("top")).rejects.toThrow(/doesn't work while a page/);
  });
});
