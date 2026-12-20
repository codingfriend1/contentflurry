import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSite, type Site } from "../src/index.ts";
import type { Letter } from "../src/mail.ts";

// A handler that does what each test says, so the tests read like a plugin would.
const plugin = (name: string, more = "") => `
import { definePlugin, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "${name}", version: "1.0.0", description: "Tries things.",
  ${more}
  actions: {
    run: async ({ req, people, user, groups, content }) =>
      ({ message: JSON.stringify((await steps[req.form().step]({ people, user, groups, content, email: req.form().email })) ?? null) }),
    look: async ({ people }) => (await people[hidden("members")].find()).length,
    change: ({ people }) => people.customers?.create({ email: "a@example.com" }),
  },
});
`;
// What it hides can't be told from its code, so the owner is never asked for that.
const shop = `
const hidden = (name) => name;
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
  search: ({ people, email }) => people.customers.find({ query: { search: email } }),
  odd: ({ people }) => people.customers.find({ query: { name: "Sam" } }),
  ban: ({ people, email }) => people.customers.get({ query: { email } })[hidden("ban")](),
  members: ({ people }) => people[hidden("members")].find(),
  staff: ({ people }) => people[hidden("staff")].find(),
  subscribe: ({ user, email }) => user[hidden("subscribe")](email),
  other: ({ people }) => people.donors.find(),
  write: ({ people }) => people.customers.find().email({ subject: "New mugs", text: "Have a look." }),
  blank: ({ people }) => people.customers.find().email({ subject: "New mugs" }),
  writeMembers: ({ people }) => people[hidden("members")].find().email({ subject: "Hi", text: "All" }),
  receipt: ({ user }) => user.email({ subject: "Thanks", text: "You paid." }),
  order: ({ content, email }) => content.shop_orders.create({ title: "One", email }),
};
${plugin(
  "shop",
  `permissions: [{ can: ["email"], tables: ["owner"] }],
  people: { customers: { label: "Customers", one: "Customer", days: 30 } },
  emails: { what: "you bought something here" },
  groups: { vip: { label: "VIP", what: "our best customers" } },
  types: { shop_orders: type.collection({ title: "title", fields: { title: f.text(), email: f.email({ eraseOnRequest: { preserveDays: 0 }, autoEraseAfterDays: 90 }) } }) },`,
)}`;
const desk = `
const hidden = (name) => name;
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
  toOwner: ({ people }) => people.staff.find({ query: { role: "owner" } }).email({ subject: "Hi", text: "Owner" }),
  toStaff: ({ people }) => people[hidden("staff")].find().email({ subject: "Hi", text: "All" }),
  news: ({ people, email }) => people.subscribers.find().email({ doc: email }),
  ad: ({ people }) => people.subscribers.find().email({ subject: "Buy", text: "Now" }),
  stop: ({ people, email }) => people.members.get({ query: { email } }).unsubscribe(),
  stopAll: ({ people }) => people.subscribers.find().unsubscribe(),
};
${plugin("desk", `permissions: [{ can: ["see"], tables: ["staff"] }],`)}`;

let site: Site;
let letters: Letter[];
const owner = () => site.broker.principal(ownerPrincipal);
const sam = "sam@example.com";

beforeEach(async () => {
  letters = [];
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
    {
      noBackups: true,
      sendMail: async (_, letter) => {
        letters.push(letter);
        return null;
      },
    },
  );
  for (const name of ["shop", "desk"])
    site.broker.plugins.approve(owner(), name, site.plugins.status(name).plugin.info.permissions);
  site.broker.mail.save(owner(), site.secret, {
    host: "smtp.example.com",
    port: 465,
    password: "pw",
    fromAddress: "site@example.com",
    notifyTo: "owner@example.com",
    topics: ["access", "plugin"],
  });
  site.broker.members.saveSettings(owner(), { join: "anyone", helpAddress: "", waitDays: 3 });
});
afterEach(() => site.close());

/** Do a step as the plugin, and read what it answered. */
const as =
  (name: string) =>
  async (step: string, email = sam) => {
    const form = { step, email };
    const out = (await site.plugins.call(name, "actions/run", { req: { form } })) as {
      message: string;
    };
    return JSON.parse(out.message);
  };
const inShop = as("shop");
const atDesk = as("desk");

const subscribersOn = () =>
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

it("gives each kind of person a page under Audience, where the owner can erase them", async () => {
  const link = new URL(createLoginLink(site.secret, "http://localhost"));
  const signedIn = await site.app.request(link.pathname + link.search);
  const cookie = signedIn.headers.get("set-cookie")?.split(";")[0] ?? "";
  const at = "/admin/people/shop:customers";
  const open = async (path = at) =>
    (await site.app.request(path, { headers: { cookie, host: "localhost" } })).text();
  expect(await open()).toContain("No customers yet.");
  await inShop("add");
  await inShop("add", "kim@example.com");
  await inShop("order");
  const page = await open();
  const tabs = /role="group" aria-label="Audience">([\s\S]*?)<\/div>/.exec(page)?.[1] ?? "";
  expect([...tabs.matchAll(/>([^<]+)<\/a>/g)].map((m) => m[1])).toEqual([
    "Members",
    "Subscribers",
    "Customers",
    "Groups",
  ]);
  const kims = await open(`${at}?q=KIM`);
  expect(kims).toContain("1 customer<");
  expect(kims).not.toContain(sam);
  // Looking for part of an address is for the admin.
  await expect(inShop("search")).rejects.toThrow("not by search");

  const body = new URLSearchParams({
    _csrf: /name="_csrf" value="([^"]+)"/.exec(page)?.[1] ?? "",
    id: (await inShop("find"))[0].id,
  });
  const headers = { cookie, host: "localhost", origin: "http://localhost" };
  const erased = await site.app.request(`${at}/erase`, { method: "POST", headers, body });
  expect(erased.headers.get("location")).toBe(`${at}?done=removed`);
  expect(await open()).not.toContain(sam);
  const orders = site.broker.find(site.plugins.principalOf("shop"), "shop_orders", {
    drafts: true,
  });
  expect(orders.map((o) => o.data.title)).toEqual(["One"]);
  expect(JSON.stringify(orders)).not.toContain(sam);

  // While the plugin is off, its page stays for whoever is on it, and goes with the last of them.
  site.broker.plugins.turnOff(owner(), "shop");
  expect(await open("/admin/members")).toContain(at);
  const left = site.broker.users.find(owner(), "shop:customers");
  site.broker.users.remove(owner(), "shop:customers", left);
  expect(await open("/admin/members")).not.toContain(at);
});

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
    const orders = site.broker.find(owner(), "shop_orders", { drafts: true });
    expect(orders.map((o) => o.data.email).sort()).toEqual(["kim@example.com", undefined]);
  });

  it("forgets them after the plugin's days, and when the owner erases them", async () => {
    await inShop("add");
    await inShop("add", "kim@example.com");
    expect(site.broker.users.prune()).toBe(0);
    site.broker.records.forget(owner(), sam);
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
    const member = site.broker.members.create(owner(), sam);
    const data = site.broker.members.exportFor(owner(), member.id);
    expect(data.kinds).toMatchObject([{ kind: "shop:customers" }]);
    site.broker.users.moved(sam, "new@example.com");
    expect(await inShop("find")).toEqual([]);
    expect(await inShop("find", "new@example.com")).toHaveLength(1);
  });

  it("refuses the site's own people to a plugin that didn't ask", async () => {
    await inShop("add");
    await expect(inShop("members")).rejects.toThrow('{ can: ["see"], tables: ["members"] }');
    await expect(inShop("staff")).rejects.toThrow('{ can: ["see"], tables: ["staff"] }');
  });

  it("refuses to change them too", async () => {
    await inShop("add");
    await expect(inShop("ban")).rejects.toThrow('{ can: ["ban"], tables: ["members"] }');
    await expect(inShop("subscribe")).rejects.toThrow(
      '{ can: ["create"], tables: ["subscribers"] }',
    );
  });

  it("lets an approved plugin see, ban and remove members", async () => {
    site.broker.members.create(owner(), sam);
    expect(await atDesk("members")).toMatchObject([{ email: sam, kind: "members", banned: false }]);
    await expect(atDesk("banAll")).rejects.toThrow("say who with a `query`");
    await expect(atDesk("stopAll")).rejects.toThrow("say who with a `query`");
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
    subscribersOn();
    expect(await atDesk("subscribe")).toBeNull();
    expect(await atDesk("subscribers")).toEqual([]);
    site.broker.subscribers.bringOver(owner(), { emails: [sam] });
    expect(await atDesk("subscribers")).toMatchObject([{ email: sam, kind: "subscribers" }]);
    site.broker.members.create(owner(), sam);
    expect(await atDesk("stop")).toBe(1);
    expect(await atDesk("subscribers")).toEqual([]);
  });

  it("only looks while a page waits", async () => {
    const still = { still: true };
    expect(await site.plugins.call("desk", "actions/look", {}, still)).toBe(0);
    await expect(site.plugins.call("shop", "actions/change", {}, still)).rejects.toThrow(
      "while a page or a check waits",
    );
  });

  const arrived = async (n: number) => {
    await vi.waitFor(() => expect(letters).toHaveLength(n));
    return letters;
  };

  it("emails everyone of a kind, with why and a link that stops it", async () => {
    await inShop("add");
    await inShop("add", "kim@example.com");
    await expect(inShop("blank")).rejects.toThrow("needs a `text`");
    await expect(inShop("writeMembers")).rejects.toThrow('{ can: ["email"], tables: ["members"] }');
    expect(await inShop("write")).toBe(2);
    const [letter] = await arrived(2);
    expect(letter?.subject).toBe("New mugs");
    expect(letter?.after?.join()).toContain("Why you got this: you bought something here");
    const link = new URL(letter?.stop?.url ?? "");
    expect(link.href).not.toContain("example.com%");
    expect(link.search).not.toContain(encodeURIComponent(letter?.to ?? ""));

    const path = link.pathname + link.search;
    expect((await site.app.request(`${path}x`)).status).toBe(400);
    expect(await (await site.app.request(path)).text()).toContain("Stop these emails?");
    expect(site.broker.users.hearsFrom("plugin:shop", letter?.to ?? "")).toBe(true);
    const press = (on = "") =>
      site.app.request(path, { method: "POST", body: new URLSearchParams({ on }) });
    // What a mail app's own button sends.
    const once = new URLSearchParams({ "List-Unsubscribe": "One-Click" });
    expect((await site.app.request(path, { method: "POST", body: once })).status).toBe(200);
    expect(await inShop("write")).toBe(1);
    await press("1");
    expect(await inShop("write")).toBe(2);
    await press();
    expect(await inShop("write")).toBe(1);
  });

  it("spreads a long list over hours and leaves room for a receipt", async () => {
    const p = site.plugins.principalOf("shop");
    for (let i = 0; i < 150; i++)
      site.broker.users.create(p, "shop:customers", `c${i}@example.com`);
    expect(await inShop("write")).toBe(150);
    await arrived(100);
    expect(site.broker.pluginMail.take()).toBeNull();
    // Whoever stops them gets none of those that still wait.
    const got = new Set(letters.map((l) => l.to));
    const all = site.broker.users.find(p, "shop:customers", { limit: 150 });
    const stopped = all.find((u) => !got.has(u.email));
    site.broker.users.hearFrom("plugin:shop", `shop:customers/${stopped?.id}`, false);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 3_601_000 });
    try {
      const rest = Array.from({ length: 60 }, () => site.broker.pluginMail.take()?.to);
      expect(rest.filter(Boolean)).toHaveLength(49);
      expect(rest).not.toContain(stopped?.email);
    } finally {
      vi.useRealTimers();
    }
    const member = { id: "x", email: sam };
    const form = { step: "receipt" };
    const out = await site.plugins.call("shop", "actions/run", { req: { form } }, { member });
    expect(out).toEqual({ message: "true" });
    const last = (await arrived(101)).at(-1);
    expect(last).toMatchObject({ to: sam, subject: "Thanks" });
    expect(last?.stop).toBeUndefined();
    expect(await inShop("receipt")).toBe(false);
  });

  it("emails the owner without saying where to, and others only with more", async () => {
    expect(await atDesk("toOwner")).toBe(1);
    const [letter] = await arrived(1);
    expect(letter).toMatchObject({
      to: "owner@example.com",
      subject: expect.stringContaining("desk: Hi"),
    });
    await expect(atDesk("toStaff")).rejects.toThrow('{ can: ["email"], tables: ["staff"] }');
  });

  it("emails subscribers only about a live page, once", async () => {
    subscribersOn();
    site.broker.subscribers.bringOver(owner(), { emails: [sam] });
    await expect(atDesk("ad")).rejects.toThrow("signed up for new posts");
    const doc = site.broker.createDraft(owner(), "posts", { title: "Old", slug: "old" });
    await expect(atDesk("news", doc.id)).rejects.toThrow("only a page that's live");
    site.broker.publish(owner(), doc.id);
    expect(await atDesk("news", doc.id)).toBe(1);
    expect(site.broker.subscribers.mailing(doc.id)?.status).toBe("waiting");
    site.broker.subscribers.choose(owner(), doc.id, false);
    await expect(atDesk("news", doc.id)).rejects.toThrow("chose not to");
  });
});
