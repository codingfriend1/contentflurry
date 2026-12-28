import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import {
  createLogger,
  openDatabase,
  parseThemeReleases,
  readEnv,
  siteTheme,
} from "@contentflurry/core";
import { loadPlugin, readPluginSources, testPlugin } from "@contentflurry/plugins";
import { markdownToDoc } from "@contentflurry/text";
import { describe, expect, it } from "vitest";
import { createSite, type SiteOptions } from "../src/index.ts";

const folder = (name: string) =>
  fileURLToPath(new URL(`../../../plugins/${name}`, import.meta.url));
const agent = { id: "agent:claude", kind: "agent", name: "Claude", roles: ["claude"] } as const;

async function open(dir: string, options: SiteOptions = {}) {
  const s = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
    options,
  );
  const link = new URL(createLoginLink(s.secret, "http://localhost"));
  const login = await s.app.request(link.pathname + link.search);
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const look = async (path: string) => (await s.app.request(path, { headers: { cookie } })).text();
  /** Open a page and send the form on it that goes to `action`, as a browser would. */
  const press = async (page: string, action: string, extra: Record<string, string> = {}) => {
    const form = (await look(page)).split("<form").find((f) => f.includes(`action="${action}"`));
    if (!form) throw new Error(`No form to ${action} on ${page}`);
    const body = new URLSearchParams(extra);
    for (const [, name, value] of form
      .slice(0, form.indexOf("</form>"))
      .matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g))
      if (!Object.hasOwn(extra, name as string))
        body.append(
          name as string,
          (value as string)
            .replaceAll("&quot;", '"')
            .replaceAll("&#39;", "'")
            .replaceAll("&amp;", "&"),
        );
    return s.app.request(action, {
      method: "POST",
      body,
      headers: {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: "http://localhost",
        host: "localhost",
      },
    });
  };
  const send = (action: string, fields: Record<string, string>) =>
    s.app.request(action, {
      method: "POST",
      body: new URLSearchParams(fields),
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "http://localhost",
        host: "localhost",
      },
    });
  const owner = s.broker.principal(ownerPrincipal);
  const publicPage = async (path: string) => (await s.app.request(path)).text();
  return { ...s, owner, look, press, send, publicPage };
}

function newDir() {
  const dir = mkdtempSync(join(tmpdir(), "cf-shelf-"));
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default { theme: "@contentflurry/theme-starter", plugins: [] };\n`,
  );
  return dir;
}

const { version: newest, permissions: asks } = (await loadPlugin(folder("contact"))).info;

/** The contact form as an older ContentFlurry might have brought it, asking for nothing. */
const older = () => {
  const files = readPluginSources(folder("contact"));
  const text = files["plugin.tsx"] ?? "";
  return {
    "plugin.tsx": text
      .replace(`version: "${newest}"`, 'version: "0.9.0"')
      .replace("people.staff", "[]")
      .replace("Send a message", "Old heading"),
  };
};
async function withOlder(s: Awaited<ReturnType<typeof open>>, change = (t: string) => t) {
  const files = older();
  const { id } = s.broker.extensions.create(s.owner, "plugin", {
    name: "contact",
    files: { "plugin.tsx": change(files["plugin.tsx"]) },
    note: "Added Contact form",
    base: { name: "contact", files },
  });
  await s.broker.extensions.use(s.owner, "plugin", "contact", id);
  s.broker.plugins.approve(s.owner, "contact", []);
  return id;
}

/** One made for tests: `newsletter` shows on every page, and `latest` has options where it shows. */
async function addOurs(s: Awaited<ReturnType<typeof open>>, name = "newsletter") {
  const { id } = s.broker.extensions.create(s.owner, "plugin", {
    name,
    files: readPluginSources(
      fileURLToPath(new URL(`../../testing/plugins/${name}`, import.meta.url)),
    ),
    note: "Add",
  });
  await s.broker.extensions.use(s.owner, "plugin", name, id);
  const { permissions } = s.plugins.status(name).plugin.info;
  s.broker.plugins.approve(s.owner, name, permissions);
}

/** A page for the contact form to show on. */
const contactPage = (s: Awaited<ReturnType<typeof open>>) =>
  s.broker.publish(
    s.owner,
    s.broker.createDraft(s.owner, "pages", { title: "Contact", slug: "contact" }).id,
  );

describe("plugins that come with ContentFlurry", () => {
  it.each(["contact", "related-posts", "reactions", "insights", "mailchimp"])(
    "%s says what's new in the version it has",
    async (name) => {
      const { info } = await loadPlugin(folder(name));
      const json = readFileSync(join(folder(name), "package.json"), "utf8");
      expect(parseThemeReleases(json).releases[0]?.version).toBe(info.version);
    },
  );

  it("stay on when a visitor sends what they can't handle, and limit one who makes up addresses", async () => {
    const s = await open(newDir());
    await withOlder(s, (t) =>
      t.replace(
        "const thanks = {",
        'if (form.email === "boom") throw new Error("boom");\n      const thanks = {',
      ),
    );
    const send = (email: string, i: number) =>
      s.app.request("/_p/contact/send", {
        method: "POST",
        body: new URLSearchParams({ email }),
        headers: {
          origin: "http://localhost",
          host: "localhost",
          "x-forwarded-for": `198.51.100.${i}, 203.0.113.9`,
        },
      });
    for (let i = 0; i < 5; i++) expect((await send("boom", i)).status).toBe(500);
    expect(s.broker.plugins.state("contact").status).toBe("active");
    for (let i = 5; i < 10; i++) expect((await send("no", i)).status).toBe(200);
    expect((await send("no", 10)).status).toBe(429);
  });

  it("answer clearly when an email address or a message is too long", async () => {
    const s = await open(newDir());
    for (const name of ["contact"]) {
      const { info } = await loadPlugin(folder(name));
      const { id } = s.broker.extensions.create(s.owner, "plugin", {
        name,
        files: readPluginSources(folder(name)),
        note: "Add",
      });
      await s.broker.extensions.use(s.owner, "plugin", name, id);
      s.broker.plugins.approve(s.owner, name, info.permissions);
    }
    const said = async (action: string, fields: Record<string, string>) => {
      const res = await s.send(action, fields);
      expect(res.status).toBe(200);
      return res.text();
    };
    const email = `${"a".repeat(60)}@${"b".repeat(200)}.example`;
    expect(await said("/_p/contact/send", { email, message: "Hi" })).toContain(
      "look like an email",
    );
    const fine = { email: "ada@example.com" };
    expect(await said("/_p/contact/send", { ...fine, message: "x".repeat(2001) })).toContain(
      "longer than 2000",
    );
    // Browsers send each line break as two characters, and count it as one.
    await said("/_p/contact/send", { ...fine, message: `x${"\r\nx".repeat(999)}` });
    expect(s.broker.find(s.owner, "plugins.contact.message", { drafts: true })).toHaveLength(1);
  });

  it("are added from the admin, with what they ask for, and removed with their data kept", async () => {
    const dir = newDir();
    const s = await open(dir);
    contactPage(s);
    expect(await s.look("/admin/plugins")).toContain("Contact form");
    const before = await s.look("/admin/plugins/add/contact");
    expect(before).toContain("Send email to you, the site owner");
    expect(before).toContain("contact messages");
    expect(await s.publicPage("/contact")).not.toContain("cf-contact");

    const added = await s.press("/admin/plugins/add/contact", "/admin/plugins/add/contact");
    expect(added.headers.get("location")).toBe("/admin/plugins?done=added&plugin=contact");
    expect(await s.look("/admin/plugins?done=added&plugin=contact")).toContain(
      "Contact form is on",
    );
    expect(await s.publicPage("/contact")).toContain("cf-contact");
    await s.send("/_p/contact/send", { email: "ann@example.com", message: "Hi" });
    // Once is enough.
    await expect(s.pluginVersions.add(s.owner, "contact", [])).rejects.toThrow(/already has it/);

    await s.press("/admin/plugins", "/admin/plugins/contact/remove");
    expect(await s.publicPage("/contact")).not.toContain("cf-contact");
    const listed = (site: typeof s) =>
      site.broker.find(site.owner, "plugins.contact.message", { drafts: true });
    expect(listed(s)).toHaveLength(1);
    s.close();

    const again = await open(dir);
    expect(again.plugins.has("contact")).toBe(false);
    expect(listed(again)).toHaveLength(1);
    expect(await again.look("/admin/plugins")).toContain("/admin/content/plugins.contact.message");
    expect(() =>
      again.broker.find(agent, "plugins.contact.message", {
        drafts: true,
      }),
    ).toThrow();
    // Adding it again asks again, and finds its list.
    await again.press("/admin/plugins/add/contact", "/admin/plugins/add/contact");
    expect(again.plugins.isActive("contact")).toBe(true);
    expect(listed(again)).toHaveLength(1);
  });

  it("can't be added by Claude, or without confirming it's you", async () => {
    const s = await open(newDir());
    await expect(s.pluginVersions.add(agent, "contact", ["people:email:owner"])).rejects.toThrow();
    await expect(
      s.pluginVersions.add({ ...s.owner, confirmed: false }, "contact", ["people:email:owner"]),
    ).rejects.toMatchObject({ code: "CF-AUTH008" });
    expect(s.plugins.has("contact")).toBe(false);
    expect(s.broker.extensions.find(s.owner, "plugin")).toHaveLength(0);
    await expect(s.pluginVersions.add(s.owner, "nope", [])).rejects.toMatchObject({
      code: "CF-EXT005",
    });
  });

  it("wait for approval when they ask for something that wasn't shown", async () => {
    const s = await open(newDir());
    await s.pluginVersions.add(s.owner, "contact", []);
    expect(s.plugins.isActive("contact")).toBe(false);
  });

  it("offer a newer version with its new permissions, and go back", async () => {
    const s = await open(newDir());
    contactPage(s);
    await withOlder(s);
    expect(await s.publicPage("/contact")).toContain("Old heading");
    expect(await s.look("/admin")).toContain(`Contact form ${newest} is ready`);
    const page = await s.look("/admin/plugins/update/contact");
    expect(page).toContain(`From version 0.9.0 to ${newest}`);
    expect(page).toContain("Send email to you, the site owner");

    await s.press("/admin/plugins/update/contact", "/admin/plugins/update/contact");
    expect(await s.publicPage("/contact")).toContain("Send a message");
    expect(s.broker.plugins.state("contact").approved).toEqual(asks);
    expect(s.pluginVersions.update(s.owner, "contact")).toBeNull();

    const old = s.broker.extensions
      .find(s.owner, "plugin")
      .find((v) => v.status === "active")?.replaces;
    await s.press("/admin/plugins", "/admin/plugins/contact/use", { version: old ?? "" });
    expect(await s.publicPage("/contact")).toContain("Old heading");
    expect(s.pluginVersions.update(s.owner, "contact")?.to).toBe(newest);
  });

  it("make way for the newest when a stored version is too old to run", async () => {
    const dir = newDir();
    const first = await open(dir);
    contactPage(first);
    await first.press("/admin/plugins/add/contact", "/admin/plugins/add/contact");
    await first.send("/_p/contact/send", { email: "ann@example.com", message: "Hi" });
    first.close();
    // As ContentFlurry 0.14 wrote them, with something plugins can't import any more.
    const db = openDatabase(join(dir, "data/site.db"));
    const { files } = db.extensionVersions.find({ name: "contact" }).first() ?? {};
    const old = {
      "plugin.tsx": `import { el } from "@contentflurry/plugin-sdk";\n${files?.["plugin.tsx"]}\nexport const old = el;`,
    };
    db.extensionVersions
      .find({ name: "contact" })
      .set({ files: { ...files, ...old }, base: { name: "contact", files: { ...files, ...old } } });
    db.close();

    const s = await open(dir);
    expect(s.plugins.isActive("contact")).toBe(true);
    expect(await s.publicPage("/contact")).toContain("cf-contact");
    expect(s.broker.find(s.owner, "plugins.contact.message", { drafts: true })).toHaveLength(1);
    // Removed, it can still come back to what it kept.
    await s.press("/admin/plugins", "/admin/plugins/contact/remove");
    await s.press("/admin/plugins/add/contact", "/admin/plugins/add/contact");
    expect(s.plugins.isActive("contact")).toBe(true);
    s.close();
  });

  it("stay off when they're updated while off", async () => {
    const s = await open(newDir());
    await withOlder(s);
    s.broker.plugins.turnOff(s.owner, "contact");
    await s.pluginVersions.applyUpdate(s.owner, "contact", { permissions: asks });
    expect(s.plugins.isActive("contact")).toBe(false);
    expect(s.broker.plugins.state("contact").status).toBe("disabled");
  });

  it("keep Claude's changes when they're somewhere else, and say so when they aren't", async () => {
    const s = await open(newDir());
    contactPage(s);
    await withOlder(s, (t) => t.replace('"Send message"', '"Join"'));
    expect(s.pluginVersions.update(s.owner, "contact")).toMatchObject({
      changed: true,
      clashes: [],
    });
    await s.pluginVersions.applyUpdate(s.owner, "contact", { permissions: asks });
    const home = await s.publicPage("/contact");
    expect(home).toContain("Send a message");
    expect(home).toContain(">Join<");

    const t = await open(newDir());
    contactPage(t);
    await withOlder(t, (x) => x.replace("Old heading", "My heading"));
    expect(await t.look("/admin/plugins/update/contact")).toContain("Claude's changes need a hand");
    await expect(t.pluginVersions.applyUpdate(t.owner, "contact")).rejects.toMatchObject({
      code: "CF-EXT007",
    });
    // Claude can combine them, the same way as for a theme.
    const agent = { ...t.owner, id: "agent:claude", kind: "agent", roles: ["claude"] } as const;
    await expect(t.pluginVersions.propose(agent, "contact", {}, "Update", true)).rejects.toThrow(
      /plugin\.tsx/,
    );
    const both = t.pluginVersions.newSources(agent, "contact")["plugin.tsx"] ?? "";
    const made = await t.pluginVersions.propose(
      agent,
      "contact",
      { "plugin.tsx": both.replace("Send a message", "My heading") },
      "Update",
      true,
    );
    expect(made.permissions).toEqual(asks);
    await t.pluginVersions.applyUpdate(t.owner, "contact", { plain: true, permissions: asks });
    expect(await t.publicPage("/contact")).toContain("Send a message");
  });

  it("remember what Claude's version was made from", async () => {
    const s = await open(newDir());
    await s.pluginVersions.add(s.owner, "contact", ["people:email:owner"]);
    const text = s.pluginVersions.sources("contact")["plugin.tsx"] ?? "";
    const { id } = await s.pluginVersions.propose(
      agent,
      "contact",
      { "plugin.tsx": text.replace("Send a message", "Write to us") },
      "Friendlier",
    );
    expect(s.broker.extensions.get(s.owner, "plugin", id)?.base?.name).toBe("contact");
  });
});

describe("the related posts plugin", () => {
  const list = (html: string) => [...html.matchAll(/<h3><a [^>]*>([^<]+)/g)].map((m) => m[1]);
  it("puts the closest first, and nothing that has nothing in common", async () => {
    const p = await testPlugin(folder("related-posts"), { settings: { count: 2 } });
    const tag = (name: string) => p.add("tags", { name }).id;
    const [garden, garlic, cars] = [tag("Garden"), tag("Garlic"), tag("Cars")];
    const post = (title: string, tags: string[]) => p.add("posts", { title, tags });
    const here = post("Planting garlic", [garden, garlic]);
    post("Roses", [garden]);
    post("Garlic <soup>", [garlic]);
    post("Weeds", [garden]);
    const old = post("Old cars", [cars]);
    const html = await p.widget("related", { page: here });
    expect(list(html)).toHaveLength(2);
    expect(list(html)[0]).toBe("Garlic &lt;soup&gt;");
    expect(await p.widget("related", { page: old })).toBe("");
    expect(await p.widget("related")).toBe("");
  });

  it("shows under a post instead of the theme's own, and is never out of date", async () => {
    const s = await open(newDir());
    const { broker, owner } = s;
    const add = (type: string, data: Record<string, unknown>) =>
      broker.publish(owner, broker.createDraft(owner, type, data).id);
    const tag = add("tags", { name: "Garlic", slug: "garlic" });
    const post = (title: string, slug: string) => add("posts", { title, slug, tags: [tag.id] });
    post("Planting", "planting");
    await s.press("/admin/plugins/add/related-posts", "/admin/plugins/add/related-posts");
    const shown = async () => list(await s.publicPage("/blog/planting"));
    expect(await shown()).toEqual([]);
    const soup = post("Soup", "soup");
    expect(await shown()).toEqual(["Soup"]);
    const draft = broker.updateDraft(
      owner,
      soup.id,
      { title: "Better soup" },
      { baseVersionId: soup.versionId },
    );
    expect(await shown()).toEqual(["Soup"]);
    broker.publish(owner, draft.id);
    expect(await shown()).toEqual(["Better soup"]);
    broker.addresses.update(owner, { posts: "stories" });
    expect(await s.publicPage("/stories/planting")).toContain('href="/stories/soup"');
    broker.sharing.setAudience(owner, soup.id, "members");
    expect(list(await s.publicPage("/stories/planting"))).toEqual([]);
    // What it read is noted, so a saved page never outlives a change to it.
    const { tags } = await s.plugins.widgets.draw("article.end", "/stories/planting", {
      id: soup.id,
      type: "posts",
    });
    expect(tags).toContain(`doc:${soup.id}`);
    // A page only members can open isn't an error that turns the plugin off.
    for (let i = 0; i < 4; i++)
      await s.plugins.widgets.draw("article.end", "/stories/soup", { id: soup.id, type: "posts" });
    expect(s.plugins.isActive("related-posts")).toBe(true);
  });
});

describe("where plugins show", () => {
  async function filled() {
    const s = await open(newDir());
    const { broker, owner } = s;
    const add = (type: string, data: Record<string, unknown>) =>
      broker.publish(owner, broker.createDraft(owner, type, data).id);
    const tag = add("tags", { name: "Garlic", slug: "garlic" });
    for (const slug of ["planting", "soup"])
      add("posts", {
        title: slug,
        slug,
        tags: [tag.id],
        body: markdownToDoc("## Start here\n\nText."),
      });
    add("pages", { title: "Contact", slug: "contact" });
    await addOurs(s);
    for (const name of ["contact", "related-posts"])
      await s.press(`/admin/plugins/add/${name}`, `/admin/plugins/add/${name}`);
    const move = (plugin: string, id: string, go: string, area = "", before?: string) =>
      s.press("/admin/places", "/admin/places", {
        plugin,
        id,
        go,
        area,
        ...(before === undefined ? {} : { before }),
      });
    /** The order things come in on a page. */
    const order = async (path = "/blog/planting") =>
      [
        ...(await s.publicPage(path)).matchAll(
          /class="(cf-(?:newsletter|related|contact)|site-header|site-footer)"|<h2[^>]*>(Start here)/g,
        ),
      ].map((m) => (m[1] ?? "words").replace(/^(?:cf|site)-/, ""));
    return { ...s, move, order };
  }

  it("starts where each plugin puts it, and goes where the owner says", async () => {
    const s = await filled();
    expect(await s.order()).toEqual(["header", "words", "related", "newsletter", "footer"]);
    expect(await s.order("/contact")).toEqual(["header", "contact", "newsletter", "footer"]);

    const moved = await s.move("newsletter", "form", "move", "article.start");
    expect(await s.look(moved.headers.get("location") ?? "")).toMatch(/newsletter is moved/i);
    expect(await s.order()).toEqual(["header", "newsletter", "words", "related", "footer"]);
    expect(await s.order("/")).toEqual(["header", "footer"]);
    await s.move("newsletter", "form", "move", "article.end");
    expect(await s.order()).toEqual(["header", "words", "related", "newsletter", "footer"]);
    await s.move("newsletter", "form", "up");
    expect(await s.order()).toEqual(["header", "words", "newsletter", "related", "footer"]);
    await s.move("newsletter", "form", "up");
    await s.move("newsletter", "form", "down");
    expect(await s.order()).toEqual(["header", "words", "related", "newsletter", "footer"]);
    await s.move("newsletter", "form", "move", "top");
    expect(await s.order("/")).toEqual(["header", "newsletter", "footer"]);
    // Dropped in front of another one, after it, and where it already was.
    const related = s.plugins.widgets.find().find((x) => x.plugin === "related-posts");
    const inFront = `related-posts/${related?.id}`;
    await s.move("newsletter", "form", "move", "article.end", inFront);
    expect(await s.order()).toEqual(["header", "words", "newsletter", "related", "footer"]);
    await s.move("newsletter", "form", "move", "article.end", inFront);
    expect(await s.order()).toEqual(["header", "words", "newsletter", "related", "footer"]);
    await s.move("newsletter", "form", "move", "article.end", "");
    expect(await s.order()).toEqual(["header", "words", "related", "newsletter", "footer"]);

    await s.move("newsletter", "form", "move", "");
    expect(await s.order()).toEqual(["header", "words", "related", "footer"]);
    expect(await s.look("/admin/plugins")).toContain("hidden it from your pages");
    // Hiding is the owner's choice, so nothing nags about it.
    expect(await s.look("/admin")).not.toContain("showing.</strong>");
  });

  it("keeps the choice when a plugin is removed and comes back", async () => {
    const s = await filled();
    await s.move("newsletter", "form", "move", "top");
    await s.press("/admin/plugins", "/admin/plugins/newsletter/remove");
    expect(await s.order("/")).toEqual(["header", "footer"]);
    await addOurs(s);
    expect(await s.order("/")).toEqual(["header", "newsletter", "footer"]);
  });

  it("says when a theme has no place for one, and brings it back with a theme that has", async () => {
    const s = await filled();
    await s.move("newsletter", "form", "move", "article.end");
    const layout = s.themes.sources()["layouts/index.tsx"] ?? "";
    const { id } = await s.themes.propose(
      agent,
      siteTheme,
      { "layouts/index.tsx": layout.replaceAll('<Slot name="article.end" />', "<i />") },
      "No place at the end",
    );
    await s.broker.extensions.use(s.owner, "theme", siteTheme, id);
    expect(await s.order()).toEqual(["header", "words", "footer"]);
    for (const page of ["/admin", "/admin/theme"])
      expect(await s.look(page)).toMatch(/newsletter.*showing/i);
    const places = await s.look("/admin/places");
    expect(places).toContain("Your theme has no “End of every article”");
    expect(places.split("<h2>Not showing</h2>")[1]).toMatch(/newsletter/i);

    await s.broker.extensions.use(s.owner, "theme", siteTheme, null);
    expect(await s.order()).toEqual(["header", "words", "related", "newsletter", "footer"]);
    expect(await s.look("/admin/theme")).not.toContain("aren't showing");
  });

  it("doesn't count a part that's only put in a text as missing", async () => {
    const s = await filled();
    await s.press("/admin/plugins/add/reactions", "/admin/plugins/add/reactions");
    for (const page of ["/admin", "/admin/theme", "/admin/places"]) {
      const text = await s.look(page);
      const at = text.search(/isn.t showing|aren.t showing|Your theme has no/);
      expect(at < 0 ? "" : text.slice(at - 300, at + 100), page).toBe("");
    }
  });

  it("lets the owner clear what visitors chose", async () => {
    const s = await filled();
    await s.press("/admin/plugins/add/reactions", "/admin/plugins/add/reactions");
    const post = s.broker.bySlug(s.owner, "posts", "soup")?.id ?? "";
    const reactions = { id: "plugin:reactions", kind: "plugin" as const, name: "reactions" };
    s.broker.insights.record(
      reactions,
      "hearts",
      { documentId: post, choice: "", value: 1, details: {} },
      { browser: "one" },
    );
    const page = "/admin/plugins/reactions/settings";
    const before = await s.look(page);
    expect(before).toContain("<h3>Hearts</h3>");
    expect(before).not.toContain("<h3>Stars</h3>");
    await s.press(page, "/admin/plugins/reactions/counted", { event: "hearts" });
    expect(await s.look(page)).toContain("Nothing yet.");
  });

  it("shows in the text where someone put it, instead of its usual place", async () => {
    const s = await filled();
    const { broker, owner } = s;
    const write = (type: string, slug: string, markdown: string) => {
      const doc = broker.bySlug(owner, type, slug);
      const { id, versionId } = broker.get(owner, doc?.id ?? "");
      broker.updateDraft(
        owner,
        id,
        { body: markdownToDoc(markdown) },
        { baseVersionId: versionId },
      );
      return broker.publish(owner, id);
    };
    const count = (html: string, what: string) => html.split(`class="cf-${what}"`).length - 1;

    write("posts", "soup", "One\n\n::plugin newsletter\n\nTwo\n\n::plugin newsletter/form");
    const soup = await s.publicPage("/blog/soup");
    expect(soup).toMatch(/<p>One<\/p><div class="cf-piece"><section class="cf-newsletter"/);
    expect(count(soup, "newsletter")).toBe(1);
    expect(soup).not.toContain("<cf-");
    // Other pages keep it where it was.
    expect(await s.order("/blog/planting")).toContain("newsletter");

    // The owner hid it everywhere else, and it still shows here.
    await s.move("newsletter", "form", "move", "");
    expect(count(await s.publicPage("/blog/soup"), "newsletter")).toBe(1);
    expect(await s.order("/blog/planting")).not.toContain("newsletter");

    // The contact form comes by itself only on the contact page, but can be put on any.
    write("posts", "soup", "::plugin contact");
    expect(count(await s.publicPage("/blog/soup"), "contact")).toBe(1);
    const contact = write("pages", "contact", "::plugin contact");
    expect(count(await s.publicPage("/contact"), "contact")).toBe(1);

    // Turned off, it leaves nothing behind, whoever edits the page is told, and it comes back.
    broker.plugins.turnOff(owner, "contact", null);
    expect(await s.publicPage("/contact")).not.toMatch(/cf-contact|cf-piece/);
    const edit = await s.look(`/admin/edit/${contact.id}`);
    expect(edit).toMatch(/Contact form isn(?:'|&#39;)t on/);
    expect(edit).toContain("::plugin contact");
    expect(await s.look("/admin/fixes")).toMatch(/that plugin isn(?:'|&#39;)t on/);
    await s.press("/admin/plugins", "/admin/plugins/contact/remove");
    expect(await s.publicPage("/contact")).not.toContain("cf-contact");
    await s.press("/admin/plugins/add/contact", "/admin/plugins/add/contact");
    expect(count(await s.publicPage("/contact"), "contact")).toBe(1);
    expect(s.pluginVersions.list().find((p) => p.name === "contact")?.inText).toEqual([
      "::plugin contact",
    ]);
  });

  it("shows a widget with options more than once, each its own way", async () => {
    const s = await filled();
    await addOurs(s, "latest");
    const headings = async () =>
      [...(await s.publicPage("/")).matchAll(/<section class="cf-latest"><h2>([^<]*)/g)].map(
        (m) => m[1],
      );
    expect(await headings()).toEqual(["New here"]);

    const again = await s.move("latest", "list", "again");
    const second = again.headers.get("location") ?? "";
    expect(second).toBe("/admin/places/latest/list.2");
    expect(await headings()).toEqual(["New here", "New here"]);
    expect(await s.look(second)).toContain("Show their cover pictures");

    const save = (fields: Record<string, string>) => s.press(second, second, fields);
    const refused = await save({ opt_heading: "", opt_count: "1", opt_showImages: "false" });
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("Nothing is saved yet");
    const saved = await save({ opt_heading: "One more", opt_count: "1", opt_showImages: "false" });
    expect(await s.look(saved.headers.get("location") ?? "")).toContain("Options saved");
    expect(await headings()).toEqual(["New here", "One more"]);
    expect((await s.publicPage("/")).split("One more")[1]?.match(/<li>/g)).toHaveLength(1);

    // Moving one keeps its options, and leaves the other where it is.
    await s.move("latest", "list.2", "move", "top");
    expect(await headings()).toEqual(["One more", "New here"]);
    await s.move("latest", "list.2", "move", "");
    expect(await headings()).toEqual(["New here"]);
    expect(await s.look("/admin/places")).not.toContain("list.2");
  });

  it("keeps a widget with options in its place when the text has it too", async () => {
    const s = await filled();
    await addOurs(s, "latest");
    s.plugins.widgets.saveOptions(s.owner, { plugin: "latest", id: "list" }, { heading: "Below" });
    const { id } = s.broker.createDraft(s.owner, "pages", {
      title: "All",
      slug: "all",
      body: markdownToDoc("::plugin latest/list"),
    });
    s.broker.publish(s.owner, id);
    expect((await s.publicPage("/all")).match(/New here|Below/g)).toEqual(["New here", "Below"]);
  });

  it("shows one without options once, and lets only the owner place one again", async () => {
    const s = await filled();
    await addOurs(s, "latest");
    expect(await (await s.move("contact", "form", "again")).text()).toContain("CF-PLG021");
    expect(await s.look("/admin/places/contact/form")).toContain("404");
    const list = { plugin: "latest", id: "list" };
    expect(() => s.plugins.widgets.copy(agent, list)).toThrow(/not allowed|role doesn't open/);
    expect(() => s.plugins.widgets.saveOptions(agent, list, { count: 1 })).toThrow(
      /not allowed|role doesn't open/,
    );
  });

  it("refuses places it doesn't fit or that aren't there, and people who can't manage the site", async () => {
    const s = await filled();
    const page = await s.look("/admin/places");
    const contact = page.split('value="contact"')[1]?.split("</form>")[0] ?? "";
    expect(contact).toContain("Top of every page");
    expect(contact).not.toContain("every article");
    for (const place of ["article.end", "sidebar"])
      expect(await (await s.move("contact", "form", "move", place)).text()).toContain("CF-PLG016");
    expect(() =>
      s.plugins.widgets.move(agent, { plugin: "newsletter", id: "form" }, { area: null }, []),
    ).toThrow(/not allowed|role doesn't open/);
    expect(await s.order("/contact")).toEqual(["header", "contact", "newsletter", "footer"]);
  });
});

describe("the Mailchimp plugin", () => {
  const list = "/3.0/lists/a1b2";
  const sender = { campaign_defaults: { from_name: "Soup Club", from_email: "hi@soup.example" } };
  const now = "2026-12-17T12:00:00.000Z";
  const open = (
    settings: Record<string, string> = {},
    answers: Record<string, { status?: number; body?: unknown }> = {},
  ) =>
    testPlugin(folder("mailchimp"), {
      settings: { audience: " a1b2 ", ...settings },
      now,
      answer: ({ method, path }) =>
        new Map<string, { status?: number; body?: unknown }>(
          Object.entries({
            [`GET ${list}`]: { body: sender },
            "POST /3.0/campaigns": { body: { id: "c1" } },
            "GET /3.0/campaigns/c1": { body: { status: "save" } },
            ...answers,
          }),
        ).get(`${method} ${path.split("?")[0]}`) ?? {},
    });
  const asked = (plugin: Awaited<ReturnType<typeof open>>) =>
    plugin.requests().map(({ method, path }) => `${method} ${path.split("?")[0]}`);
  const soup = { title: "Soup <& bread>", excerpt: "Warm.", publishedAt: now };
  const makes = [
    `GET ${list}`,
    "POST /3.0/campaigns",
    "GET /3.0/campaigns/c1",
    "PUT /3.0/campaigns/c1/content",
  ];

  it("shows its form once there's an audience, and has Mailchimp ask people to confirm", async () => {
    expect(await (await open({ audience: "" })).widget("form")).toBe("");
    const plugin = await open();
    expect(await plugin.widget("form")).toContain('action="/_p/mailchimp/subscribe"');
    expect(await plugin.action("subscribe", { email: "no" })).toMatchObject({
      message: expect.stringContaining("doesn't look like"),
    });
    await plugin.action("subscribe", { email: "bot@example.com", website: "x" });
    expect(plugin.requests()).toEqual([]);
    const thanks = await plugin.action("subscribe", { email: "ann@example.com" });
    expect(plugin.requests()).toMatchObject([
      {
        method: "POST",
        path: `${list}/members`,
        body: JSON.stringify({ email_address: "ann@example.com", status: "pending" }),
      },
    ]);
    // Who is on the list already isn't given away.
    const known = await open({}, { [`POST ${list}/members`]: { status: 400 } });
    expect(await known.action("subscribe", { email: "ann@example.com" })).toEqual(thanks);
    const wrong = await open({}, { [`POST ${list}/members`]: { status: 404 } });
    await expect(wrong.action("subscribe", { email: "ann@example.com" })).rejects.toThrow(
      /Check the Audience ID/,
    );
  });

  it("makes a draft for a new post, or sends it, and never two", async () => {
    const draft = await open();
    const post = draft.add("posts", soup);
    await draft.happen("posts.published", post);
    expect(asked(draft)).toEqual(makes);
    expect(JSON.parse(draft.requests()[1]?.body ?? "")).toMatchObject({
      recipients: { list_id: "a1b2" },
      settings: {
        subject_line: "Soup <& bread>",
        from_name: "Soup Club",
        reply_to: "hi@soup.example",
      },
    });
    const { html } = JSON.parse(draft.requests()[3]?.body ?? "");
    expect(html).toContain(
      '<h1 style="font-size:26px;line-height:1.3;margin:0 0 16px">Soup &lt;&amp; bread&gt;</h1>',
    );
    expect(html).toMatch(/href="https:\/\/site\.example\/blog\/[^"]+utm_source=mailchimp"/);
    expect(html).toContain("*|UNSUB|*");
    await draft.happen("posts.published", post);
    expect(asked(draft).filter((a) => a === "POST /3.0/campaigns")).toHaveLength(1);

    const send = await open({ posts: "send" });
    await send.happen("posts.published", send.add("posts", soup));
    expect(asked(send)).toEqual([...makes, "POST /3.0/campaigns/c1/actions/send"]);
  });

  it("leaves alone what went out, what was deleted there, old posts, and posts when told to", async () => {
    for (const now of [{ body: { status: "sent" } }, { status: 404 }]) {
      const plugin = await open({ posts: "send" }, { "GET /3.0/campaigns/c1": now });
      await plugin.happen("posts.published", plugin.add("posts", soup));
      expect(asked(plugin)).toEqual(makes.slice(0, 3));
    }
    const old = await open();
    await old.happen(
      "posts.published",
      old.add("posts", { ...soup, publishedAt: "2020-01-01T00:00:00.000Z" }),
    );
    const off = await open({ posts: "nothing" });
    await off.happen("posts.published", off.add("posts", soup));
    expect([...old.requests(), ...off.requests()]).toEqual([]);
  });

  it("says what to fix", async () => {
    const problem = async (answers: Parameters<typeof open>[1], settings = {}) => {
      const plugin = await open({ posts: "send", ...settings }, answers);
      return plugin.happen("posts.published", plugin.add("posts", soup)).then(
        () => "",
        (err: Error) => err.message,
      );
    };
    expect(await problem({}, { audience: "" })).toContain("Fill in the Audience ID");
    expect(await problem({ [`GET ${list}`]: { status: 401 } })).toContain("refused the API key");
    expect(await problem({ [`GET ${list}`]: { body: {} } })).toContain("has no sender yet");
    expect(await problem({ "POST /3.0/campaigns/c1/actions/send": { status: 400 } })).toContain(
      "what's missing",
    );
    expect(await problem({ "POST /3.0/campaigns": { status: 503 } })).toContain("answered 503");
  });
});

describe("the contact form", () => {
  it.each(["editor", "writer"])("keeps messages from someone with the %s role", async (role) => {
    const s = await open(newDir());
    await s.pluginVersions.add(s.owner, "contact", ["people:email:owner"]);
    await s.send("/_p/contact/send", { email: "ann@example.com", message: "Hi" });
    const { principal } = s.broker.invites.accept(
      s.broker.invites.create(s.owner, { name: "Sam", roles: [role] }),
    );
    expect(() => s.broker.find(principal, "plugins.contact.message", { drafts: true })).toThrow();
    expect(() => s.broker.exportCollected(principal, "plugins.contact.message")).toThrow();
  });

  it("shows on the contact page only, keeps messages and tells the owner", async () => {
    const s = await open(newDir());
    await s.press("/admin/plugins/add/contact", "/admin/plugins/add/contact");
    expect(await s.look("/admin/plugins")).toContain("It needs a page to show on");
    expect(await s.publicPage("/contact")).not.toContain("cf-contact");
    s.broker.publish(
      s.owner,
      s.broker.createDraft(s.owner, "pages", { title: "Contact", slug: "contact" }).id,
    );
    expect(await s.look("/admin/plugins")).toContain('It shows on <a href="/contact"');
    const page = await s.publicPage("/contact");
    expect(page).toContain("<textarea");
    expect(page).toContain("Send a message");
    expect(await s.publicPage("/")).not.toContain("cf-contact");

    const text = "Hello!\r\n\r\nこんにちは ".repeat(100).slice(0, 2000);
    const ok = await s.send("/_p/contact/send", { email: "ann@example.com", message: text });
    expect(await ok.text()).toContain("on its way");
    const bad = await s.send("/_p/contact/send", { email: "ann", message: "Hi" });
    expect(await bad.text()).toContain("wasn't sent");
    await s.send("/_p/contact/send", { email: "bot@example.com", message: "x", website: "spam" });
    const kept = s.broker.find(s.owner, "plugins.contact.message", { drafts: true });
    expect(kept.map((d) => d.data)).toMatchObject([
      { email: "ann@example.com", message: text.trim().replaceAll("\r\n", "\n") },
    ]);
    expect(s.plugins.outbox).toHaveLength(1);
    const list = await s.look("/admin/content/plugins.contact.message");
    expect(list).toContain('href="mailto:ann@example.com"');
    expect(list).toContain("こんにちは");
    const csv = await s.look("/admin/collected/plugins.contact.message.csv");
    expect(csv.split("\r\n")[0]).toBe('"received","Email","Name","Message"');
    expect(csv).toContain('"ann@example.com"');
    expect(await s.look("/admin/activity")).toContain("Downloaded 1 of plugins.contact.message");
  });

  it("have settings an owner changes in the admin, kept when the plugin is removed", async () => {
    const dir = newDir();
    const s = await open(dir);
    contactPage(s);
    await s.press("/admin/plugins/add/contact", "/admin/plugins/add/contact");
    const path = "/admin/plugins/contact/settings";
    const words = {
      opt_heading: "Garden <letters>",
      opt_intro: "",
      opt_button: "Join",
      opt_note: "We only write in spring.",
      opt_thanks: "See you in spring!",
    };
    expect(await s.publicPage("/contact")).toContain("Send a message");

    // A mistake saves nothing, says what's wrong and keeps what was typed.
    const wrong = await s.press(path, path, { ...words, opt_button: " " });
    expect(wrong.status).toBe(400);
    const again = await wrong.text();
    expect(again).toContain("“Button” can&#39;t be empty.");
    expect(again).toContain("We only write in spring.");
    expect(await s.publicPage("/contact")).toContain("Send a message");

    expect((await s.press(path, path, words)).headers.get("location")).toBe(
      `${path}?done=settings`,
    );
    const home = await s.publicPage("/contact");
    expect(home).toContain("<h2>Garden &lt;letters&gt;</h2>");
    expect(home).toContain(">Join</button>");
    expect(home).not.toContain("only used to answer");
    const reply = await s.send("/_p/contact/send", { email: "ann@example.com", message: "Hi" });
    expect(await reply.text()).toContain("See you in spring!");
    // The log says which settings changed, never what they hold.
    const logged = s.broker.activity
      .find(s.owner)
      .entries.find((a) => a.action === "plugin.settings");
    expect(logged?.summary).toContain("heading, askName, button");
    expect(logged?.summary).not.toContain("Garden");

    await s.press("/admin/plugins", "/admin/plugins/contact/remove");
    await s.press("/admin/plugins/add/contact", "/admin/plugins/add/contact");
    expect(await s.publicPage("/contact")).toContain(">Join</button>");
    await s.press(path, path, { reset: "1" });
    expect(await s.publicPage("/contact")).toContain("Send a message");
    expect(() => s.plugins.settings.save(s.broker.principal(agent), "contact", words)).toThrow(
      /not allowed|role doesn't open/,
    );
    s.close();
  });
});

describe("the reactions plugin", () => {
  it("counts a heart once, shows who pressed it, and takes it back", async () => {
    const p = await testPlugin(folder("reactions"));
    const page = p.add("posts", { title: "Soup" });
    const sam = { name: "sam" };
    expect(await p.widget("ask", { page })).not.toContain("cf-count");
    await p.action("give", { value: "yes" }, { page, ...sam });
    await p.action("give", { value: "yes" }, { page, name: "ann" });
    expect(await p.widget("ask", { page: page, ...sam })).toMatch(/aria-pressed="true".*2 hearts/);
    // What everyone gets doesn't say who pressed.
    expect(await p.widget("ask", { page })).toMatch(/aria-pressed="false".*2 hearts/);
    expect(await p.widget("best")).toMatch(/<a href="\/blog\/posts-1">Soup<\/a>.*2 hearts/);
    await p.action("give", { value: "yes" }, { page, ...sam });
    expect(await p.widget("ask", { page: page, ...sam })).toMatch(/aria-pressed="false".*1 heart</);
  });

  it("says it in the owner's own words", async () => {
    const settings = {
      ask: "Say <thanks>",
      one: "person found this useful",
      many: "people found this useful",
    };
    const p = await testPlugin(folder("reactions"), { settings });
    const page = p.add("posts", { title: "Soup" });
    await p.action("give", { value: "yes" }, { page, name: "sam" });
    const one = await p.widget("ask", { page });
    expect(one).toContain("<small> Say &lt;thanks&gt;</small>");
    expect(one).toContain("1 person found this useful");
    await p.action("give", { value: "yes" }, { page, name: "ann" });
    expect(await p.widget("best")).toContain("2 people found this useful");
  });

  it("gives stars an average, and puts many good ones before one perfect one", async () => {
    const p = await testPlugin(folder("reactions"), { settings: { kind: "stars" } });
    const [few, many] = [p.add("posts", { title: "Few" }), p.add("posts", { title: "Many" })];
    await p.action("give", { value: "5" }, { page: few });
    for (const name of ["a", "b", "c", "d", "e"])
      await p.action("give", { value: name === "a" ? "5" : "4" }, { page: many, name });
    expect(await p.widget("ask", { page: many })).toContain("4.2 of 5, from 5 ratings");
    expect(await p.widget("best")).toMatch(/Many.*Few/);
    await expect(p.action("give", { value: "6" }, { page: few })).rejects.toThrow(/choices/);
  });

  it("can be for members only, and for pages too", async () => {
    const p = await testPlugin(folder("reactions"), { settings: { members: true, where: "all" } });
    const page = p.add("pages", { title: "About" });
    expect(await p.widget("ask", { page, member: false })).toBe("");
    const no = await p.action("give", { value: "yes" }, { page, member: false });
    expect(no).toEqual({ message: "Sign in to do this." });
    await p.action("give", { value: "yes" }, { page, member: true });
    expect(await p.widget("ask", { page, member: true })).toContain("1 heart");
  });
});

describe("the insights plugin", () => {
  const now = "2026-03-10T12:00:00Z";
  it("says how to start before anything is counted", async () => {
    const p = await testPlugin(folder("insights"), { now });
    const html = await p.adminPage("insights");
    expect(html).toContain("Nothing counted in these days");
    expect(html).toContain('href="/admin/readers"');
  });

  it("charts views and reads, what's read, where from and how far, and one page alone", async () => {
    const p = await testPlugin(folder("insights"), { now });
    const words = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "word ".repeat(100) }] }],
    };
    const soup = p.add("posts", { title: "Garlic soup", body: words });
    const roses = p.add("posts", { title: "Roses", body: words });
    p.views(
      {
        day: "2026-03-09",
        documentId: soup.id,
        path: "/blog/posts-1",
        source: "search",
        site: "Google",
      },
      { day: "2026-03-10", documentId: soup.id, path: "/blog/posts-1", depth: 20, seconds: 40 },
      {
        day: "2026-03-10",
        documentId: roses.id,
        path: "/blog/posts-2",
        source: "internal",
        cameFrom: "/blog/posts-1",
        device: "computer",
      },
      { day: "2026-01-20", documentId: roses.id, path: "/blog/posts-2" },
    );
    const html = await p.adminPage("insights");
    expect(html).toContain(
      '<span class="cf-stat-label">Views</span><strong>3</strong><span class="cf-change cf-up">up 200%</span>',
    );
    expect(html).toContain('<span class="cf-stat-label">Reads</span><strong>2</strong>');
    expect(html).toContain("Views and reads a day");
    expect(html).toContain(
      `<a href="/admin/plugins/insights/pages/insights?days=30&amp;page=${soup.id}">Garlic soup</a>`,
    );
    expect(html).toContain("Search engines");
    expect(html).toContain("<td>Google</td>");
    expect(html).toContain("To the end");
    expect(html.indexOf("Less than a quarter")).toBeLessThan(html.indexOf("To the end"));
    expect(await p.adminPage("insights", { days: "7" })).toContain(
      '<span class="cf-choice" aria-current="true">7 days</span>',
    );
    // Roses was read every time, and half of the views of the soup were reads.
    const first = (page: string) => page.indexOf(">Garlic soup</a>") < page.indexOf(">Roses</a>");
    expect(first(html)).toBe(true);
    expect(html).toContain(
      'aria-sort="descending"><a href="/admin/plugins/insights/pages/insights?days=30#read">Views',
    );
    const byRate = await p.adminPage("insights", { sort: "readRate" });
    expect(first(byRate)).toBe(false);
    expect(byRate).toContain('?days=30&amp;sort=readRate#read">Read rate');
    expect(byRate).toContain(`?days=30&amp;sort=readRate&amp;page=${soup.id}`);
    expect(first(await p.adminPage("insights", { sort: "nothing" }))).toBe(true);
    // The year before isn't kept, so there's nothing to compare with.
    const year = await p.adminPage("insights", { days: "365" });
    expect(year).toContain("<strong>4</strong>");
    expect(year).not.toContain("cf-change");

    const one = await p.adminPage("insights", { page: soup.id });
    expect(one).toContain(">Garlic soup</a></h2>");
    expect(one).toContain('<th scope="col">Read next</th>');
    expect(one).toContain("<td>Roses</td>");
    expect(one).not.toContain("<td>Google</td>");
    expect(await p.adminPage("insights", { page: "nothing" })).toContain("No views of this page");
  });

  it("says how to connect Google, and asks nothing until then", async () => {
    const p = await testPlugin(folder("insights"), { now, connected: [] });
    expect(await p.adminPage("insights")).toContain("Connect Google Search Console");
    await p.run("search");
    expect(p.requests()).toEqual([]);
  });

  it("copies days Google is done with, some at a time, and charts them", async () => {
    const day = (back: number) =>
      new Date(Date.parse("2026-03-10") - back * 86_400_000).toISOString().slice(0, 10);
    // Google is done up to four days ago, and nobody found the site five days ago or 40 to 400.
    const found = Array.from({ length: 40 }, (_, i) => day(i)).filter(
      (d) => d <= day(4) && d !== day(5),
    );
    const p = await testPlugin(folder("insights"), {
      now,
      answer: ({ body }) => {
        const q = JSON.parse(body ?? "{}");
        const days = found.filter((d) => d >= q.startDate && d <= q.endDate);
        const about: Record<string, string> = {
          query: "garlic soup",
          page: "https://site.example/blog/soup",
        };
        const more = q.dimensions[1] ? [about[q.dimensions[1]]] : [];
        return {
          body: days.length
            ? {
                rows: days.map((d) => ({
                  keys: [d, ...more],
                  clicks: 4,
                  impressions: 80,
                  position: 7.24,
                })),
              }
            : {},
        };
      },
    });
    const stored = () => p.stored("plugins.insights.search_day").map((d) => d.day as string);
    const copied = () => stored().filter((d) => found.includes(d));
    await p.run("search");
    expect(p.requests()[0]?.path).toBe(
      "/webmasters/v3/sites/https%3A%2F%2Fsite.example%2F/searchAnalytics/query",
    );
    // One for the totals, and two for each of three weeks.
    expect(p.requests()).toHaveLength(7);
    expect(copied()).toHaveLength(20);
    expect(stored()).toContain(day(5));
    // These may still come.
    expect(stored()).not.toContain(day(3));
    const month = await p.adminPage("insights");
    expect(month).toContain("of these days are still missing");
    expect(month).toContain("<td>garlic soup</td>");
    expect(month).toContain('<table tabindex="0" class="cf-table">');
    expect(month).toContain(
      'href="https://site.example/blog/soup" rel="noopener noreferrer">/blog/soup</a>',
    );
    expect(month).toContain('<span class="cf-stat-label">Average place</span><strong>7.2</strong>');

    for (let i = 0; i < 8; i++) await p.run("search");
    expect(copied()).toHaveLength(found.length);
    expect(new Set(stored()).size).toBe(stored().length);
    const year = await p.adminPage("insights", { days: "365" });
    expect(year).not.toContain("still missing");
    expect(year).toContain(`<strong>${4 * found.length}</strong>`);
    // Nothing is asked for twice: only whether there's a new day.
    const before = p.requests().length;
    await p.run("search");
    expect(p.requests()).toHaveLength(before + 1);
  });
});
