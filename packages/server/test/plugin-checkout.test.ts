import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSite, type Site } from "../src/index.ts";
import type { Letter } from "../src/mail.ts";

// Sends buyers to pay on the service's own page, and emails them a receipt when it says they paid.
const shop = `import { definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "shop", version: "1.0.0", description: "Sells things.",
  services: { cards: { host: "api.cards.example", why: "take payments", redirects: ["pay.cards.example"] } },
  emails: { what: "receipts for what you bought" },
  routes: { buy: "buy", away: "away", spam: "spam" },
  hooks: { paid: { run: "paid", from: "cards" } },
  handlers: {
    buy: () => ({ redirect: "https://pay.cards.example/session/1" }),
    away: () => ({ redirect: "https://elsewhere.example/" }),
    spam: async ({ req, email }) => ({ message: String(await email({ to: req.form().to, subject: "Hi", text: "Hello" })) }),
    paid: async ({ req, email }) => {
      await email({ to: req.json().email, subject: "Your receipt", text: "Thank you for buying a mug." });
    },
  },
});
`;

let site: Site;
let letters: Letter[];
const owner = () => site.broker.principal(ownerPrincipal);
const press = (route: string, form: Record<string, string> = {}) =>
  site.app.request(`/_p/shop/${route}`, {
    method: "POST",
    headers: { origin: "http://localhost", host: "localhost" },
    body: new URLSearchParams(form),
  });

beforeEach(async () => {
  letters = [];
  const dir = mkdtempSync(join(tmpdir(), "cf-checkout-"));
  mkdirSync(join(dir, "plugins/shop"), { recursive: true });
  writeFileSync(join(dir, "plugins/shop/plugin.ts"), shop);
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default { theme: "@contentflurry/theme-starter", plugins: ["./plugins/shop"] };\n`,
  );
  site = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
    {
      noBackups: true,
      requestOutside: async () => ({ status: 200, headers: {}, body: "{}" }),
      sendMail: async (_account, letter) => {
        letters.push(letter);
        return null;
      },
    },
  );
  site.broker.approvePlugin(owner(), "shop", site.plugins.status("shop").plugin.info.permissions);
  site.broker.saveMail(owner(), site.secret, {
    host: "smtp.example.com",
    port: 465,
    password: "pw",
    fromAddress: "site@example.com",
    topics: [],
  });
});
afterEach(() => site.close());

describe("checking out on a service's own page", () => {
  it("asks the owner, in words, where visitors may be sent and why the plugin emails", () => {
    const words = site.plugins.status("shop").plugin.info.permissions;
    expect(words).toContain('redirects:cards:["pay.cards.example"]');
    expect(words).toContain("emails:receipts for what you bought");
  });

  it("sends a visitor to the service's page, and nowhere else outside the site", async () => {
    const buy = await press("buy");
    expect(buy.status).toBe(303);
    expect(buy.headers.get("location")).toBe("https://pay.cards.example/session/1");
    const away = await press("away");
    expect(away.headers.get("location")).toBeNull();
  });

  it("emails a receipt that says where it's from and why, and only so many to one address", async () => {
    await site.app.request("/_hook/shop/paid", {
      method: "POST",
      body: JSON.stringify({ email: "Ann@Example.com" }),
    });
    await vi.waitFor(() => expect(letters).toHaveLength(1));
    expect(letters[0]).toMatchObject({ to: "ann@example.com", subject: "Your receipt" });
    expect(letters[0]?.paragraphs).toEqual(["Thank you for buying a mug."]);
    expect(letters[0]?.after?.[0]).toContain("Why you got this: receipts for what you bought");
    const said = [];
    for (let i = 0; i < 6; i++)
      said.push(await (await press("spam", { to: "bob@example.com" })).text());
    expect(said.filter((s) => s.includes("<p>true</p>"))).toHaveLength(5);
    expect(said.at(-1)).toContain("<p>false</p>");
    expect((await press("spam", { to: "not an address" })).status).toBe(500);
  });
});
