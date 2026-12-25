import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Letter } from "../src/background/mail.ts";
import { createSite, type Site } from "../src/index.ts";

// Puts whoever a payment service says gave in Supporters, the way a donations plugin would.
const donations = `import { definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "donations", version: "1.0.0", description: "Takes gifts.",
  groups: { supporters: { label: "Supporters", what: "people who give each month", join: "/give" } },
  permissions: [{ can: ["create"], tables: ["groups"] }],
  actions: {
    gave: async ({ req, groups }) => {
      const { email, until } = req.form();
      await groups.get("supporters").members.add([{ email, until: until || null }]);
    },
    stopped: ({ req, groups }) => groups.get("supporters").members.remove([{ email: req.form().email }]),
    other: ({ req, groups }) => groups.get(req.form().group).members.add([{ email: req.form().email }]),
    mine: async ({ req, user }) => ({
      message: String(req.form().stop
        ? await user.leaveGroups(["supporters"])
        : await user.joinGroups(["supporters"], { until: "2099-01-01" })),
    }),
    course: async ({ req, groups }) => {
      const { does, email } = req.form();
      if (does === "make") await groups.create({ name: "autumn", label: "Autumn course" });
      if (does === "call") await groups.update("autumn", { label: "Fall course", join: "/fall" });
      if (does === "end") await groups.remove("autumn");
      if (email) await groups.get("autumn").members.add([{ email }]);
    },
    tell: async ({ groups }) => {
      const group = await groups.get("supporters");
      return {
        group: [group.name, group.label],
        all: (await groups.find()).map((g) => g.name),
        none: await groups.get("gold"),
        has: await group.members.has({ email: "SAM@example.com" }),
        members: await groups.get("supporters").members.find({ limit: 5 }),
      };
    },
  },
});
`;

let site: Site;
let letters: Letter[];
const owner = () => site.broker.principal(ownerPrincipal);
const sam = "sam@example.com";

class Visitor {
  cookies = new Map<string, string>();
  async send(path: string, init: RequestInit = {}) {
    const res = await site.app.request(path, {
      ...init,
      headers: {
        host: "localhost",
        origin: "http://localhost",
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
      },
    });
    for (const set of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(set) ?? [];
      this.cookies.set(name ?? "", value ?? "");
    }
    return res;
  }
  get = (path: string) => this.send(path);
  post = (path: string, fields: Record<string, string> = {}) =>
    this.send(path, { method: "POST", body: new URLSearchParams(fields) });
  async signIn(email = sam) {
    await this.post("/account/code", { email, next: "/account" });
    const code = /code is (\d{8})/.exec(letters.at(-1)?.paragraphs.join(" ") ?? "")?.[1] ?? "";
    return this.post("/account/code/check", { code });
  }
}

beforeEach(async () => {
  letters = [];
  const dir = mkdtempSync(join(tmpdir(), "cf-groups-"));
  mkdirSync(join(dir, "plugins/donations"), { recursive: true });
  writeFileSync(join(dir, "plugins/donations/plugin.ts"), donations);
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default { theme: "@contentflurry/theme-starter", plugins: ["./plugins/donations"] };\n`,
  );
  site = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
    {
      backups: false,
      mail: async (_account, letter) => {
        letters.push(letter);
        return null;
      },
    },
  );
  site.broker.plugins.approve(
    owner(),
    "donations",
    site.plugins.status("donations").plugin.info.permissions,
  );
  site.broker.mail.save(owner(), site.secret, {
    host: "smtp.example.com",
    port: 465,
    password: "pw",
    fromAddress: "site@example.com",
    topics: ["access"],
  });
  site.broker.members.saveSettings(owner(), { join: "anyone", helpAddress: "", waitDays: 3 });
});
afterEach(() => site.close());

const post = (slug: string, group: string | null, more: Record<string, unknown> = {}) => {
  const doc = site.broker.createDraft(owner(), "posts", { title: `Title ${slug}`, slug, ...more });
  site.broker.sharing.setAudience(owner(), doc.id, "members", group);
  site.broker.publish(owner(), doc.id);
  return `/blog/${slug}`;
};
const give = (fields: Record<string, string>, route = "gave") =>
  new Visitor().post(`/_p/donations/${route}`, fields);

describe("groups of members", () => {
  it("keeps a page for members in a group, and says where to join", async () => {
    const path = post("letters", "donations:supporters");
    const open = post("news", null);
    const v = new Visitor();
    expect((await v.get(path)).status).toBe(303);
    await v.signIn();
    expect((await v.get(open)).status).toBe(200);
    const closed = await v.get(path);
    expect(closed.status).toBe(403);
    const text = await closed.text();
    expect(text).toContain("This page is for Supporters");
    expect(text).toContain('href="/give"');
    expect(text).not.toContain("Title letters");
    expect(await v.get("/").then((r) => r.text())).not.toContain("Title letters");

    await give({ email: "Sam@Example.com" });
    const shown = await v.get(path);
    expect(shown.status).toBe(200);
    expect(await shown.text()).toContain("Title letters");
    expect(await v.get("/").then((r) => r.text())).toContain("Title letters");
    // Members without it still don't see it, though members with it saw the page first.
    const other = new Visitor();
    await other.signIn("ann@example.com");
    expect((await other.get(path)).status).toBe(403);
    expect(await other.get("/").then((r) => r.text())).not.toContain("Title letters");

    await give({ email: sam }, "stopped");
    expect((await v.get(path)).status).toBe(403);
  });

  it("waits for someone who hasn't joined, and ends when it says", async () => {
    const path = post("letters", "donations:supporters");
    await give({ email: sam, until: "2000-01-01T00:00:00Z" });
    const v = new Visitor();
    await v.signIn();
    expect((await v.get(path)).status).toBe(403);
    await give({ email: sam });
    expect((await v.get(path)).status).toBe(200);
    expect(site.plugins.status("donations").plugin.info.permissions).toContain(
      "groups:Supporters:people who give each month",
    );
  });

  it("lets a plugin into its own groups only, and forgets them with the member", async () => {
    site.broker.groups.create(owner(), "vip", { label: "VIPs" });
    for (const group of ["gold", "vip", "shop:vip"])
      expect((await give({ email: sam, group }, "other")).status).toBeGreaterThanOrEqual(400);
    expect(site.broker.groups.of(sam)).toEqual([]);
    await give({ email: sam });
    const v = new Visitor();
    await v.signIn();
    const who = site.broker.members.list(owner()).members[0]?.id ?? "";
    expect(site.broker.members.exportFor(owner(), who).groups).toEqual([
      expect.objectContaining({
        group: "donations:supporters",
        until: null,
        by: "plugin:donations",
      }),
    ]);
    site.broker.members.remove(owner(), who);
    expect(site.broker.groups.of(sam)).toEqual([]);
  });

  it("lets the owner keep a page for a group, and put someone in or take them out", async () => {
    const staff = new Visitor();
    const link = new URL(createLoginLink(site.secret, "http://localhost"));
    await staff.get(link.pathname + link.search);
    const doc = site.broker.createDraft(owner(), "posts", { title: "Letters", slug: "letters" });
    const editor = await (await staff.get(`/admin/edit/${doc.id}`)).text();
    expect(editor).toContain('<option value="donations:supporters" >Supporters only</option>');
    await give({ email: sam });
    const v = new Visitor();
    await v.signIn();
    const who = site.broker.members.list(owner()).members[0]?.id ?? "";
    const page = await (await staff.get(`/admin/members/${who}`)).text();
    expect(page).toContain("<h2>Groups</h2>");
    expect(page).toContain("by the plugin donations");
    const csrf = /name="_csrf" value="([^"]+)"/.exec(page)?.[1] ?? "";
    await staff.post(`/admin/members/${who}/leave`, {
      _csrf: csrf,
      group: "donations:supporters",
    });
    expect(site.broker.groups.of(sam)).toEqual([]);
    await staff.post(`/admin/members/${who}/join`, {
      _csrf: csrf,
      group: "donations:supporters",
      until: "2099-01-31",
    });
    expect(site.broker.groups.of(sam)).toEqual([
      expect.objectContaining({ until: "2099-01-31T23:59:59.000Z", by: "user:owner" }),
    ]);
  });

  it("keeps its images for members in the group", async () => {
    const image = site.broker.images.create(owner(), {
      bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1]),
      filename: "a.jpg",
    });
    post("letters", "donations:supporters", { cover: image.id, excerpt: "The quokka letter" });
    const v = new Visitor();
    await v.signIn();
    expect((await v.get(image.url)).status).toBe(404);
    await give({ email: sam });
    expect((await v.get(image.url)).status).toBe(200);
    expect(await (await v.get("/search?q=quokka")).text()).toContain("Title letters");
    // A typo is put right from the words on pages kept for the group too.
    expect(await (await v.get("/search?q=quokkka")).text()).toContain("Title letters");
  });

  it("puts whoever is signed in into a group, and tells the plugin nothing about who it was", async () => {
    const v = new Visitor();
    const said = async (fields: Record<string, string> = {}) =>
      (await v.post("/_p/donations/mine", fields)).text();
    expect(await said()).toContain("false");
    await v.signIn();
    expect(await said()).toContain("true");
    expect(site.broker.groups.of(sam)).toEqual([
      expect.objectContaining({ group: "donations:supporters", until: "2099-01-01T00:00:00.000Z" }),
    ]);
    await said({ stop: "1" });
    expect(site.broker.groups.of(sam)).toEqual([]);
  });

  it("answers a plugin about its groups by their own names", async () => {
    site.broker.groups.create(owner(), "vip", { label: "VIPs" });
    await give({ email: sam });
    const said = await site.plugins.call("donations", "actions/tell", {});
    expect(said).toEqual({
      group: ["supporters", "Supporters"],
      all: ["supporters"],
      none: null,
      has: true,
      members: [{ email: sam, until: null }],
    });
  });

  it("lets a plugin make groups of its own, and keeps one that a page needs", async () => {
    const { groups } = site.broker;
    await give({ does: "make", email: sam }, "course");
    expect(groups.get("donations:autumn")).toMatchObject({ label: "Autumn course", join: null });
    await give({ does: "call" }, "course");
    expect(groups.get("donations:autumn")).toMatchObject({ label: "Fall course", join: "/fall" });
    const path = post("lesson", "donations:autumn");
    expect((await give({ does: "end" }, "course")).status).toBeGreaterThanOrEqual(400);
    const v = new Visitor();
    await v.signIn();
    expect((await v.get(path)).status).toBe(200);
    const doc = site.broker.bySlug(owner(), "posts", "lesson");
    site.broker.sharing.setAudience(owner(), doc?.id ?? "", "members");
    await give({ does: "end" }, "course");
    expect(groups.get("donations:autumn")).toBeNull();
    expect(groups.of(sam)).toEqual([]);
  });

  it("has a page where the owner makes groups and chooses who's in them", async () => {
    const staff = new Visitor();
    const link = new URL(createLoginLink(site.secret, "http://localhost"));
    await staff.get(link.pathname + link.search);
    const form = await (await staff.get("/admin/groups?new")).text();
    const _csrf = /name="_csrf" value="([^"]+)"/.exec(form)?.[1] ?? "";
    for (let n = 0; n < 2; n++)
      await staff.post("/admin/groups/save", { _csrf, label: "Our Friends", what: "", join: "" });
    expect(site.broker.groups.find().map((g) => g.name)).toEqual(
      expect.arrayContaining(["our-friends", "our-friends-2", "donations:supporters"]),
    );
    const to = "?name=our-friends";
    await staff.post(`/admin/groups/join${to}`, { _csrf, email: sam, until: "2099-01-31" });
    const page = await (await staff.get("/admin/groups?edit=our-friends")).text();
    expect(page).toContain(sam);
    expect(page).toContain("joined the site yet");
    expect(await (await staff.get("/admin/groups")).text()).toContain("1 person");
    await staff.post(`/admin/groups/leave${to}`, { _csrf, email: sam });
    expect(site.broker.groups.of(sam)).toEqual([]);
    await staff.post(`/admin/groups/delete${to}`, { _csrf });
    expect(site.broker.groups.get("our-friends")).toBeNull();
    // A plugin's own group says what it is in its definition.
    const theirs = await (await staff.get("/admin/groups?edit=donations%3Asupporters")).text();
    expect(theirs).toContain("People who give each month");
    expect(theirs).not.toContain("Delete this group");
  });
});
