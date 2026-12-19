import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createSite, type Site } from "../src/index.ts";

// Keeps orders, with the buyer's company on the record for tax.
const shop = `import { definePlugin, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "shop", version: "1.0.0", description: "Sells things.",
  types: { shop_order: type.collection({ title: "item", fields: { item: f.text(), email: f.text(), company: f.text() },
    personal: { email: "email", days: 3650, fields: ["company"], forTax: ["company"] } }) },
  routes: { order: "order" },
  handlers: { order: async ({ req, content }) => { const { item, email, company } = req.form(); await content.shop_order.create({ item, email, company }); } },
});
`;

let site: Site;
const owner = () => site.broker.principal(ownerPrincipal);
let cookie = "";
const send = async (path: string, form?: Record<string, string>) => {
  const res = await site.app.request(path, {
    method: form ? "POST" : "GET",
    headers: { host: "localhost", origin: "http://localhost", cookie },
    ...(form ? { body: new URLSearchParams(form) } : {}),
  });
  for (const set of res.headers.getSetCookie()) cookie = set.split(";")[0] ?? cookie;
  return res;
};

beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), "cf-records-"));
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
    { noBackups: true },
  );
  site.broker.approvePlugin(owner(), "shop", site.plugins.status("shop").plugin.info.permissions);
  const link = new URL(createLoginLink(site.secret, "http://localhost"));
  cookie = "";
  await send(link.pathname + link.search);
});
afterEach(() => site.close());

it("lets the owner choose how long records are kept, and take a guest's details out", async () => {
  await site.app.request("/_p/shop/order", {
    method: "POST",
    headers: { host: "localhost", origin: "http://localhost" },
    body: new URLSearchParams({ item: "Mug", email: "ann@example.com", company: "Quokka Ltd" }),
  });
  const page = await (await send("/admin/privacy")).text();
  expect(page).toContain("Orders and other records about people");
  expect(page).toContain('<option value="us" selected>United States: 7 years</option>');
  expect(page).toContain(
    'href="https://www.irs.gov/businesses/small-businesses-self-employed/how-long-should-i-keep-records"',
  );
  const _csrf = /name="_csrf" value="([^"]+)"/.exec(page)?.[1] ?? "";
  // Choosing a place brings its years.
  await send("/admin/privacy/records", {
    _csrf,
    place: "de",
    place_was: "us",
    years: "7",
    years_was: "7",
  });
  expect(site.broker.recordKeeping()).toEqual({ place: "de", years: 8 });
  // The owner's own years win.
  await send("/admin/privacy/records", {
    _csrf,
    place: "de",
    place_was: "de",
    years: "6",
    years_was: "8",
  });
  expect(site.broker.recordKeeping()).toEqual({ place: "de", years: 6 });
  const done = await send("/admin/privacy/forget", { _csrf, email: "Ann@Example.com" });
  expect(done.headers.get("location")).toContain("done=forgot&n=1");
  const [kept] = site.broker.query(owner(), "shop_order", { drafts: true });
  expect(kept?.data).toEqual({ item: "Mug", company: "Quokka Ltd" });
});
