import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSite, type Site } from "../src/index.ts";

// Notes payments that a service confirms, once each, the way a shop or donations plugin would.
const payments = `import { definePlugin, f } from "@contentflurry/plugin-sdk";
const paid = async ({ req, content: { plugins: { pay: { payment } } } }) => {
  const ref = req.json()?.id;
  if (!ref) return { status: 400 };
  if (await payment.get({ query: { ref } })) return;
  await payment.create({ ref, signed: req.signed });
};
export default definePlugin({
  name: "pay", version: "1.0.0", description: "Notes payments.",
  services: {
    cards: { host: "api.cards.example", why: "take payments", signs: { style: "stripe", url: "https://cards.example/hooks" } },
    hub: { host: "api.hub.example", why: "hear about orders", signs: { style: "hmac", header: "X-Hub-Signature-256", prefix: "sha256=" } },
    plain: { host: "api.plain.example", why: "hear about orders" },
  },
  webhooks: {
    paid: { run: paid, from: "cards" },
    order: { run: paid, from: "hub" },
    told: { run: paid, from: "plain" },
  },
  content: { payment: { titleField: "ref", fields: { ref: f.text({ required: true, indexed: true }), signed: f.boolean() } } },
});
`;

let site: Site;
let dir: string;
const owner = () => site.broker.principal(ownerPrincipal);
const stored = () =>
  site.broker
    .find(owner(), "plugins.pay.payment", { drafts: true })
    .map((d) => [d.data.ref, d.data.signed]);
const post = (hook: string, body: string, headers: Record<string, string> = {}) =>
  site.app.request(`/_hook/pay/${hook}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
const stripe = (body: string, secret = "whsec_test", at = Math.floor(Date.now() / 1000)) =>
  `t=${at},v1=${createHmac("sha256", secret).update(`${at}.${body}`).digest("hex")}`;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "cf-hooks-"));
  mkdirSync(join(dir, "plugins/pay"), { recursive: true });
  writeFileSync(join(dir, "plugins/pay/plugin.ts"), payments);
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default { theme: "@contentflurry/theme-starter", plugins: ["./plugins/pay"] };\n`,
  );
  site = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
    { outside: async () => ({ status: 200, headers: {}, body: "{}" }) },
  );
  site.broker.plugins.approve(owner(), "pay", site.plugins.status("pay").plugin.info.permissions);
});
afterEach(() => site.close());

describe("messages from outside services", () => {
  it("takes a message larger than a form, up to a limit of its own", async () => {
    const sized = (kb: number) =>
      JSON.stringify({ id: `of ${kb} KB`, more: "x".repeat(kb * 1024) });
    expect((await post("told", sized(100))).status).toBe(200);
    expect(stored()).toEqual([["of 100 KB", false]]);
    expect((await post("told", sized(600))).status).toBe(413);
  });

  it("asks the owner, in words, before a service can send any", () => {
    const words = site.plugins.status("pay").plugin.info.permissions;
    expect(words).toContain('hooks:cards:["api.cards.example",true]');
    expect(words).toContain('hooks:plain:["api.plain.example",false]');
  });

  it("passes on only what the service signed with the secret the owner typed", async () => {
    const body = JSON.stringify({ id: "pay_1" });
    // No secret yet: nothing can be checked, so nothing gets through.
    expect((await post("paid", body, { "stripe-signature": stripe(body) })).status).toBe(401);
    expect(site.plugins.services.save(owner(), "pay", "cards", { signing: "whsec_test" })).toEqual(
      [],
    );
    expect((await post("paid", body)).status).toBe(401);
    expect((await post("paid", body, { "stripe-signature": stripe(body, "wrong") })).status).toBe(
      401,
    );
    const old = Math.floor(Date.now() / 1000) - 3600;
    expect(
      (await post("paid", body, { "stripe-signature": stripe(body, "whsec_test", old) })).status,
    ).toBe(401);
    const tampered = JSON.stringify({ id: "pay_2" });
    expect((await post("paid", tampered, { "stripe-signature": stripe(body) })).status).toBe(401);
    expect(stored()).toEqual([]);

    const ok = await post("paid", body, { "stripe-signature": stripe(body) });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ received: true });
    // Services send again when unsure, and the plugin notes each payment once.
    expect((await post("paid", body, { "stripe-signature": stripe(body) })).status).toBe(200);
    expect(stored()).toEqual([["pay_1", true]]);
  });

  it("checks a plain HMAC of the body, in the header the plugin names", async () => {
    site.plugins.services.save(owner(), "pay", "hub", { signing: "hub-secret" });
    const body = JSON.stringify({ id: "order_1" });
    const mac = createHmac("sha256", "hub-secret").update(body).digest("hex");
    expect((await post("order", body, { "x-hub-signature-256": mac })).status).toBe(401);
    expect(
      (await post("order", body, { "x-hub-signature-256": `sha256=${mac.toUpperCase()}` })).status,
    ).toBe(200);
    expect(stored()).toEqual([["order_1", true]]);
  });

  it("keeps room for real messages while forged ones pour in", async () => {
    site.plugins.services.save(owner(), "pay", "cards", { signing: "whsec_test" });
    const body = JSON.stringify({ id: "pay_1" });
    for (let i = 0; i < 130; i++)
      await post("paid", body, { "stripe-signature": stripe(body, "wrong") });
    expect((await post("paid", body, { "stripe-signature": stripe(body) })).status).toBe(200);
  });

  it("tells the plugin when a service doesn't sign, and answers with the status it chose", async () => {
    expect((await post("told", JSON.stringify({ id: "x" }))).status).toBe(200);
    expect(stored()).toEqual([["x", false]]);
    expect((await post("told", JSON.stringify({ nothing: true }))).status).toBe(400);
    expect((await post("nowhere", "{}")).status).toBe(404);
  });

  it("shows the owner where to paste each address, and never the secret", async () => {
    site.plugins.services.save(owner(), "pay", "cards", { signing: "whsec_test" });
    const services = site.plugins.services.find(owner(), "pay");
    expect(services.find((s) => s.service === "cards")).toMatchObject({
      signs: { label: "Signing secret", saved: true },
      ready: true,
    });
    expect(services.find((s) => s.service === "hub")?.ready).toBe(false);
    expect(JSON.stringify(services)).not.toContain("whsec_test");
  });
});
