import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSite, type Site } from "../src/index.ts";

// A handler that does what each test says, so the tests read like a plugin would.
const plugin = (name: string, permissions: string[], more = "") => `
import { definePlugin, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "${name}", version: "1.0.0", description: "Tries things.",
  permissions: ${JSON.stringify(permissions)},
  ${more}
  handlers: {
    run: async ({ req, people, user, groups, content }) =>
      ({ message: JSON.stringify((await steps[req.form().step]({ people, user, groups, content, email: req.form().email })) ?? null) }),
    look: async ({ people }) => (await people.members.find()).length,
    change: ({ people }) => people.customers?.create({ email: "a@example.com" }),
  },
});
`;
const shop = `
const steps = {
  add: ({ people, email }) => people.customers.create({ email }),
  find: ({ people, email }) => people.customers.find({ query: { email } }),
  all: ({ people }) => people.customers.find(),
  count: ({ people }) => people.customers.find().count(),
  missing: ({ people }) => people.customers.get("nobody"),
  vip: ({ people, email }) => people.customers.get({ query: { email } }).joinGroups(["vip"]),
  groups: ({ people, email }) => people.customers.get({ query: { email } }).getGroups(),
  vips: ({ people }) => people.customers.find({ query: { group: "vip" } }),
  unvip: ({ people }) => people.customers.find().leaveGroups(["vip"]),
  remove: async ({ people, email }) => (await people.customers.get({ query: { email } })).remove(),
  removeAll: ({ people }) => people.customers.find().remove(),
  empty: ({ people }) => people.customers.find({ query: { email: undefined } }).remove(),
  odd: ({ people }) => people.customers.find({ query: { name: "Sam" } }),
  ban: ({ people, email }) => people.customers.get({ query: { email } }).ban(),
  members: ({ people }) => people.members.find(),
  staff: ({ people }) => people.staff.find(),
  subscribe: ({ user, email }) => user.subscribe(email),
  other: ({ people }) => people.donors.find(),
  order: ({ content, email }) => content.shop_orders.create({ title: "One", email }),
};
${plugin(
  "shop",
  [],
  `people: { customers: { label: "Customers", one: "Customer", days: 30 } },
  groups: { vip: { label: "VIP", what: "our best customers" } },
  types: { shop_orders: type.collection({ title: "title", fields: { title: f.text(), email: f.text() }, personal: { email: "email", days: 90 } }) },
  routes: { run: "run", change: "change" },`,
)}`;
const desk = `
const steps = {
  members: ({ people, email }) => people.members.find({ query: { email } }),
  banned: ({ people }) => people.members.find({ query: { banned: true } }).count(),
  ban: ({ people, email }) => people.members.get({ query: { email } }).ban(),
  banAll: ({ people }) => people.members.find().ban(),
  unban: ({ people, email }) => people.members.get({ query: { email } }).unban(),
  remove: ({ people, email }) => people.members.get({ query: { email } }).remove(),
  owners: ({ people }) => people.staff.find({ query: { role: "owner" } }),
  staffBan: async ({ people }) => (await people.staff.find())[0].ban(),
  subscribers: ({ people }) => people.subscribers.find(),
  subscribe: ({ people, email }) => people.subscribers.create({ email }),
  stop: ({ people, email }) => people.members.get({ query: { email } }).unsubscribe(),
};
${plugin(
  "desk",
  [
    "people:read:members",
    "people:ban:members",
    "people:remove:members",
    "people:read:staff",
    "people:read:subscribers",
    "people:create:subscribers",
    "people:remove:subscribers",
  ],
  `routes: { run: "run" },`,
)}`;

let site: Site;
const owner = () => site.broker.principal(ownerPrincipal);
const sam = "sam@example.com";

beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), "cf-people-"));
  for (const [name, code] of Object.entries({ shop, desk })) {
    mkdirSync(join(dir, "plugins", name), { recursive: true });
    writeFileSync(join(dir, "plugins", name, "plugin.ts"), code);
  }
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default { theme: "@contentflurry/theme-starter", plugins: ["./plugins/shop", "./plugins/desk"] };\n`,
  );
  site = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
    { noBackups: true, sendMail: async () => null },
  );
  for (const name of ["shop", "desk"])
    site.broker.approvePlugin(owner(), name, site.plugins.status(name).plugin.info.permissions);
  site.broker.saveMail(owner(), site.secret, {
    host: "smtp.example.com",
    port: 465,
    password: "pw",
    fromAddress: "site@example.com",
    topics: ["access"],
  });
  site.broker.members.saveSettings(owner(), { join: "anyone", helpAddress: "", waitDays: 3 });
});
afterEach(() => site.close());

/** Do a step as the plugin, and read what it answered. */
const as =
  (name: string) =>
  async (step: string, email = sam) => {
    const form = { step, email };
    const out = (await site.plugins.call(name, "run", { req: { form } })) as { message: string };
    return JSON.parse(out.message);
  };
const inShop = as("shop");
const atDesk = as("desk");

describe("people, by kind", () => {
  it("keeps a plugin's own kind by address, once each", async () => {
    const made = await inShop("add", " SAM@example.com");
    expect(made).toMatchObject({ kind: "customers", email: sam });
    expect((await inShop("add")).id).toBe(made.id);
    await inShop("add", "kim@example.com");
    expect(await inShop("count")).toBe(2);
    expect(await inShop("find")).toEqual([made]);
    expect(await inShop("missing")).toBeNull();
    await expect(inShop("add", "nope")).rejects.toThrow("doesn't look like an email address");
    await expect(inShop("odd")).rejects.toThrow("not by name");
    await expect(inShop("other")).rejects.toThrow("no kind of people called donors");
  });

  it("puts them in the plugin's groups and finds them by group", async () => {
    await inShop("add");
    await inShop("add", "kim@example.com");
    expect(await inShop("vip")).toBe(1);
    expect(await inShop("groups")).toEqual(["vip"]);
    expect((await inShop("vips")).map((p: { email: string }) => p.email)).toEqual([sam]);
    expect(await inShop("unvip")).toBe(2);
    expect(await inShop("groups")).toEqual([]);
  });

  it("erases someone with what's kept about them, and never everyone by mistake", async () => {
    await inShop("add");
    await inShop("add", "kim@example.com");
    await inShop("order");
    await inShop("order", "kim@example.com");
    await expect(inShop("removeAll")).rejects.toThrow("say who with a `query`");
    await expect(inShop("empty")).rejects.toThrow("`email` in the query is empty");
    expect(await inShop("remove")).toBe(1);
    expect((await inShop("all")).map((p: { email: string }) => p.email)).toEqual([
      "kim@example.com",
    ]);
    const orders = site.broker.query(owner(), "shop_orders", { drafts: true });
    expect(orders.map((o) => o.data.email).sort()).toEqual(["kim@example.com", undefined]);
  });

  it("forgets them after the plugin's days, and when the owner erases them", async () => {
    await inShop("add");
    await inShop("add", "kim@example.com");
    expect(site.broker.users.prune()).toBe(0);
    site.broker.forgetSomeone(owner(), sam);
    expect(await inShop("count")).toBe(1);
    const inDays = (n: number) => new Date(Date.now() + n * 86_400_000);
    vi.useFakeTimers({ toFake: ["Date"], now: inDays(20) });
    try {
      await inShop("add", "kim@example.com");
      vi.setSystemTime(inDays(20));
      expect(site.broker.users.prune()).toBe(0);
      vi.setSystemTime(inDays(11));
      expect(site.broker.users.prune()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is in someone's own data, and moves with their address", async () => {
    await inShop("add");
    const member = site.broker.members.add(owner(), sam);
    const data = site.broker.members.exportFor(owner(), member.id);
    expect(data.kinds).toMatchObject([{ kind: "shop:customers" }]);
    site.broker.users.moved(sam, "new@example.com");
    expect(await inShop("find")).toEqual([]);
    expect(await inShop("find", "new@example.com")).toHaveLength(1);
  });

  it("refuses the site's own people to a plugin that didn't ask", async () => {
    await inShop("add");
    await expect(inShop("members")).rejects.toThrow("people:read:members");
    await expect(inShop("staff")).rejects.toThrow("people:read:staff");
  });

  it("refuses to change them too", async () => {
    await inShop("add");
    await expect(inShop("ban")).rejects.toThrow("people:ban:members");
    await expect(inShop("subscribe")).rejects.toThrow("people:create:subscribers");
  });

  it("lets an approved plugin see, ban and remove members", async () => {
    site.broker.members.add(owner(), sam);
    expect(await atDesk("members")).toMatchObject([{ email: sam, kind: "members", banned: false }]);
    await expect(atDesk("banAll")).rejects.toThrow("say who with a `query`");
    expect(await atDesk("ban")).toBe(1);
    expect(await atDesk("ban")).toBe(0);
    expect(await atDesk("banned")).toBe(1);
    expect(await atDesk("unban")).toBe(1);
    expect(await atDesk("remove")).toBe(1);
    expect(await atDesk("members")).toEqual([]);
  });

  it("says who works here without their addresses, and changes nothing about them", async () => {
    const [found] = await atDesk("owners");
    expect(Object.keys(found).sort()).toEqual(["id", "kind", "name", "roles"]);
    await expect(atDesk("staffBan")).rejects.toThrow("only be changed in the admin");
  });

  it("asks a subscriber to confirm first, and can take them off", async () => {
    await expect(atDesk("subscribe")).rejects.toThrow("sign up");
    site.broker.subscribers.saveSettings(owner(), {
      types: ["posts"],
      place: "",
      perDay: 100,
      heading: "News",
      intro: "",
      sendAt: "",
      opening: "",
      footer: "",
      color: "#2f6f5e",
      logo: false,
      pictures: false,
    });
    expect(await atDesk("subscribe")).toBeNull();
    expect(await atDesk("subscribers")).toEqual([]);
    site.broker.subscribers.bringOver(owner(), { emails: [sam] });
    expect(await atDesk("subscribers")).toMatchObject([{ email: sam, kind: "subscribers" }]);
    site.broker.members.add(owner(), sam);
    expect(await atDesk("stop")).toBe(1);
    expect(await atDesk("subscribers")).toEqual([]);
  });

  it("only looks while a page waits", async () => {
    const still = { still: true };
    expect(await site.plugins.call("desk", "look", {}, still)).toBe(0);
    await expect(site.plugins.call("shop", "change", {}, still)).rejects.toThrow(
      "while a page or a check waits",
    );
  });
});
