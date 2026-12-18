import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { testPlugin } from "../src/index.ts";

// Sells what's in stock, a cart at a time, the way a shop plugin would.
const shop = `import { definePlugin, el } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "shop", version: "1.0.0", description: "Sells things.",
  fragments: { footer: "left" },
  routes: { stock: "stock", buy: "buy" },
  handlers: {
    stock: ({ form }, ctx) => {
      ctx.adjust([{ count: "stock", key: form.id, to: Number(form.n) }]);
    },
    buy: ({ form }, ctx) => {
      const cart = form.ids.split(",");
      const left = ctx.adjust(cart.map((id) => ({ count: "stock", key: id, by: -1, min: 0 })));
      return { message: left ? "Bought, " + left.join(" and ") + " left" : "Sold out" };
    },
    left: (_, ctx) => {
      if (ctx.settings.sell) ctx.adjust([{ count: "stock", key: "mug", by: -1 }]);
      return el("p", null, JSON.stringify(ctx.counts("stock", ["mug", "cup", "plate"])));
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
    // Two in one cart count as two.
    await p.post("stock", { id: "plate", n: "1" });
    expect(await p.post("buy", { ids: "plate,plate" })).toEqual({ message: "Sold out" });
    await expect(p.post("stock", { id: "mug", n: "1.5" })).rejects.toThrow(/whole numbers/);
  });
});
