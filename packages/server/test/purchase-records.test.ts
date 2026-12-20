import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { settings } from "@contentflurry/schema";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createSite, type Site } from "../src/index.ts";

// Keeps orders, with the buyer's company on the record for tax.
const shop = `import { definePlugin, f, settings } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "shop", version: "1.0.0", description: "Sells things.",
  content: { order: { titleField: "item", fields: { item: f.text(),
    email: f.email({ eraseOnRequest: true, autoEraseAfterDays: 3650 }),
    company: f.text({ eraseOnRequest: true, requiredPreservationDays: settings.site.taxRecordPreservationDays, autoEraseAfterDays: 3650 }) } } },
  actions: { order: async ({ req, content }) => { const { item, email, company } = req.form(); await content.plugins.shop.order.create({ item, email, company }); } },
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
  site.broker.plugins.approve(owner(), "shop", site.plugins.status("shop").plugin.info.permissions);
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
  expect(site.broker.records.get()).toEqual({ place: "de", years: 8 });
  // The owner's own years win.
  await send("/admin/privacy/records", {
    _csrf,
    place: "de",
    place_was: "de",
    years: "6",
    years_was: "8",
  });
  expect(site.broker.records.get()).toEqual({ place: "de", years: 6 });
  const done = await send("/admin/privacy/forget", { _csrf, email: "Ann@Example.com" });
  expect(done.headers.get("location")).toContain("done=forgot&n=1");
  const [kept] = site.broker.find(owner(), "plugins.shop.order", { drafts: true });
  expect(kept?.data).toEqual({ item: "Mug", company: "Quokka Ltd" });
});

it("lets the owner change the days a plugin starts with, and refuses ones that can't work", async () => {
  const page = await (await send("/admin/privacy")).text();
  expect(page).toContain("How long each detail is kept");
  expect(page).toContain("<summary>Shop orders, from shop</summary>");
  const _csrf = /name="_csrf" value="([^"]+)"/.exec(page)?.[1] ?? "";
  const keep = { _csrf, type: "plugins.shop.order", "least:email": "0", "most:email": "900" };
  const save = async (form: Record<string, string>) =>
    (await send("/admin/privacy/keep", { ...keep, ...form })).headers.get("location");
  expect(await save({ "least:company": "30", "most:company": "800" })).toContain("done=records");
  expect(site.broker.records.kept()).toEqual([
    {
      type: "plugins.shop.order",
      changed: true,
      fields: [
        { name: "email", autoEraseAfterDays: 900, requiredPreservationDays: 0 },
        { name: "company", autoEraseAfterDays: 800, requiredPreservationDays: 30 },
      ],
    },
  ]);
  expect(await save({ "least:company": "0", "most:company": "901" })).toContain("keep-wrong");
  expect(await save({ "least:company": "x", "most:company": "5" })).toContain("keep-wrong");
  expect(await (await send("/admin/privacy")).text()).toContain("changed by you");
  await save({ reset: "1" });
  expect(site.broker.records.kept()).toMatchObject([
    {
      changed: false,
      fields: [
        {},
        { name: "company", requiredPreservationDays: settings.site.taxRecordPreservationDays },
      ],
    },
  ]);
});
