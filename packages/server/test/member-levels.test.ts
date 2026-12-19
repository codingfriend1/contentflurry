import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSite, type Site } from "../src/index.ts";
import type { Letter } from "../src/mail.ts";

// Gives Supporter to whoever a payment service says gave, the way a donations plugin would.
const donations = `import { definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "donations", version: "1.0.0", description: "Takes gifts.",
  levels: { supporter: { name: "Supporter", what: "people who give each month", join: "/give" } },
  routes: { gave: "gave", stopped: "stopped", other: "other" },
  handlers: {
    gave: ({ req, grantLevel }) => grantLevel(req.form().email, "supporter", req.form().until || null),
    stopped: ({ req, endLevel }) => endLevel(req.form().email, "supporter"),
    other: ({ req, grantLevel }) => grantLevel(req.form().email, "gold"),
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
  const dir = mkdtempSync(join(tmpdir(), "cf-levels-"));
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
      noBackups: true,
      sendMail: async (_account, letter) => {
        letters.push(letter);
        return null;
      },
    },
  );
  site.broker.approvePlugin(
    owner(),
    "donations",
    site.plugins.status("donations").plugin.info.permissions,
  );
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

const post = (slug: string, level: string | null, more: Record<string, unknown> = {}) => {
  const doc = site.broker.createDraft(owner(), "posts", { title: `Title ${slug}`, slug, ...more });
  site.broker.setAudience(owner(), doc.id, "members", level);
  site.broker.publish(owner(), doc.id);
  return `/blog/${slug}`;
};
const give = (fields: Record<string, string>, route = "gave") =>
  new Visitor().post(`/_p/donations/${route}`, fields);

describe("member levels", () => {
  it("keeps a page for members with a level, and says where to get it", async () => {
    const path = post("letters", "donations/supporter");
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
    const path = post("letters", "donations/supporter");
    await give({ email: sam, until: "2000-01-01T00:00:00Z" });
    const v = new Visitor();
    await v.signIn();
    expect((await v.get(path)).status).toBe(403);
    await give({ email: sam });
    expect((await v.get(path)).status).toBe(200);
    expect(site.plugins.status("donations").plugin.info.permissions).toContain(
      "levels:Supporter:people who give each month",
    );
  });

  it("gives only the plugin's own levels, and takes them with the member", async () => {
    const wrong = await give({ email: sam }, "other");
    expect(wrong.status).toBeGreaterThanOrEqual(400);
    await give({ email: sam });
    const v = new Visitor();
    await v.signIn();
    const who = site.broker.members.list(owner()).members[0]?.id ?? "";
    expect(site.broker.members.exportFor(owner(), who).levels).toEqual([
      expect.objectContaining({
        level: "donations/supporter",
        until: null,
        by: "plugin:donations",
      }),
    ]);
    site.broker.members.remove(owner(), who);
    expect(site.broker.members.levelsOf(sam)).toEqual([]);
  });

  it("lets the owner keep a page for a level, and give or take one away", async () => {
    const staff = new Visitor();
    const link = new URL(createLoginLink(site.secret, "http://localhost"));
    await staff.get(link.pathname + link.search);
    const doc = site.broker.createDraft(owner(), "posts", { title: "Letters", slug: "letters" });
    const editor = await (await staff.get(`/admin/edit/${doc.id}`)).text();
    expect(editor).toContain('<option value="donations/supporter" >Supporters only</option>');
    await give({ email: sam });
    const v = new Visitor();
    await v.signIn();
    const who = site.broker.members.list(owner()).members[0]?.id ?? "";
    const page = await (await staff.get(`/admin/members/${who}`)).text();
    expect(page).toContain("<h2>Levels</h2>");
    expect(page).toContain("from the plugin donations");
    const csrf = /name="_csrf" value="([^"]+)"/.exec(page)?.[1] ?? "";
    await staff.post(`/admin/members/${who}/unlevel`, {
      _csrf: csrf,
      level: "donations/supporter",
    });
    expect(site.broker.members.levelsOf(sam)).toEqual([]);
    await staff.post(`/admin/members/${who}/level`, {
      _csrf: csrf,
      level: "donations/supporter",
      until: "2099-01-31",
    });
    expect(site.broker.members.levelsOf(sam)).toEqual([
      expect.objectContaining({ until: "2099-01-31T23:59:59.000Z", by: "user:owner" }),
    ]);
  });

  it("keeps its images for members with the level", async () => {
    const image = site.broker.addMedia(owner(), {
      bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1]),
      filename: "a.jpg",
    });
    post("letters", "donations/supporter", { cover: image.id, excerpt: "The quokka letter" });
    const v = new Visitor();
    await v.signIn();
    expect((await v.get(image.url)).status).toBe(404);
    await give({ email: sam });
    expect((await v.get(image.url)).status).toBe(200);
    expect(await (await v.get("/search?q=quokka")).text()).toContain("Title letters");
  });
});
