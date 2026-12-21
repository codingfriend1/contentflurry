import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { testPlugin } from "../src/index.ts";

// Sells what's in stock, a cart at a time, the way a shop plugin would.
const shop = `import { definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "shop", version: "1.0.0", description: "Sells things.",
  widgets: {
    left: { render: ({ counts }) => JSON.stringify(counts.stock.get(["mug", "cup", "plate"])) },
    sneak: { render: ({ counts }) => { counts.stock.add("mug", -1); } },
  },
  actions: {
    stock: ({ req, counts }) => {
      const { id, n } = req.form();
      counts.stock.set(id, Number(n));
    },
    buy: ({ req, counts }) => {
      const cart = req.form().ids.split(",");
      const left = counts.change(cart.map((id) => ({ name: "stock", id, by: -1 })));
      return { message: left ? "Bought, " + left.join(" and ") + " left" : "Sold out" };
    },
    one: ({ counts }) => counts.stock.get("cup"),
    last: ({ counts }) => [counts.stock.add("cup", -1), counts.stock.add("cup", -1), counts.stock.add("cup", 5, { max: 4 }), counts.stock.add("cup")],
  },
});
`;

describe("a plugin's counts", () => {
  it("never go past their limits, and a change of several happens whole or not at all", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-counts-"));
    writeFileSync(join(dir, "plugin.ts"), shop);
    const p = await testPlugin(dir);
    await p.action("stock", { id: "mug", n: "1" });
    await p.action("stock", { id: "cup", n: "2" });
    expect(await p.widget("left")).toContain(
      "{&quot;mug&quot;:1,&quot;cup&quot;:2,&quot;plate&quot;:0}",
    );
    expect(await p.action("buy", { ids: "mug,cup" })).toEqual({ message: "Bought, 0 and 1 left" });
    // The mug is gone, so the cup stays too.
    expect(await p.action("buy", { ids: "cup,mug" })).toEqual({ message: "Sold out" });
    expect(await p.widget("left")).toContain(
      "{&quot;mug&quot;:0,&quot;cup&quot;:1,&quot;plate&quot;:0}",
    );
    expect(await p.call("actions/one")).toBe(1);
    expect(await p.call("actions/last")).toEqual([0, null, null, 1]);
    // Two in one cart count as two.
    await p.action("stock", { id: "plate", n: "1" });
    expect(await p.action("buy", { ids: "plate,plate" })).toEqual({ message: "Sold out" });
    await expect(p.action("stock", { id: "mug", n: "1.5" })).rejects.toThrow(/whole numbers/);
    await expect(p.action("stock", { id: "mug", n: "-1" })).rejects.toThrow(/below 0/);
    await expect(p.widget("sneak")).rejects.toThrow(/doesn't work while a page/);
  });
});
