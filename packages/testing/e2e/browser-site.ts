import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import {
  createLogger,
  markdownToDoc,
  maxChain,
  type Principal,
  readEnv,
} from "@contentflurry/core";
import { createSite, type Site, type SiteOptions } from "@contentflurry/server";
import { serve } from "@hono/node-server";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";

const repo = fileURLToPath(new URL("../../..", import.meta.url));

export interface BrowserSite {
  site: Site;
  owner: Principal;
  url: string;
  browser: Browser;
  /** A new window with no cookies. Anything that goes wrong in its pages ends up in `problems`. */
  visitor(options?: Parameters<Browser["newContext"]>[0]): Promise<BrowserContext>;
  /** A new window, signed in as the owner. */
  signedIn(options?: Parameters<Browser["newContext"]>[0]): Promise<BrowserContext>;
  /** Scripts that failed and things the page's security rules blocked, with the page they were on. */
  problems: string[];
  close(): Promise<void>;
}

/** The Chrome that's installed, on this computer or on GitHub's, so no browser is downloaded. */
const chrome = () => chromium.launch({ channel: "chrome" });

/** A site of its own, served on this computer, and a browser to open it with. */
export async function browserSite(
  options: { theme?: string; site?: SiteOptions } = {},
): Promise<BrowserSite> {
  const dir = mkdtempSync(join(tmpdir(), "cf-e2e-"));
  const config = {
    theme: options.theme ?? "@contentflurry/theme-editorial",
    plugins: [],
  };
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default ${JSON.stringify(config)};\n`,
  );
  const site = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
    // Nothing here may reach another server: no email goes out, and npm isn't asked.
    {
      version: "0.0.1",
      askNpm: async () => Response.json({ name: "contentflurry", version: "0.0.1" }),
      sendMail: async () => null,
      askCdn: async () => ({
        status: 200,
        headers: { "cf-ray": "1", "cf-cache-status": "DYNAMIC" },
        body: '{"success":true}',
      }),
      requestOutside: async () => ({ status: 200, headers: {}, body: "{}" }),
      ...options.site,
    },
  );
  const server = serve({ fetch: site.app.fetch, port: 0, hostname: "127.0.0.1" });
  await new Promise((ready) => server.once("listening", ready));
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  const browser = await chrome();
  const problems: string[] = [];

  const visitor: BrowserSite["visitor"] = async (context = {}) => {
    const made = await browser.newContext({
      baseURL: url,
      // So nothing is looked at halfway through fading in.
      reducedMotion: "reduce",
      ...context,
    });
    made.on("page", (page) => {
      const note = (what: string) => problems.push(`${new URL(page.url()).pathname}: ${what}`);
      page.on("pageerror", (err) => note(err.message));
      page.on("console", (m) => {
        // A refused page is a result to check for, not a broken script.
        if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) note(m.text());
      });
    });
    return made;
  };
  return {
    site,
    owner: site.broker.principal(ownerPrincipal),
    url,
    browser,
    problems,
    visitor,
    async signedIn(context) {
      const made = await visitor(context);
      const page = await made.newPage();
      await page.goto(createLoginLink(site.secret, url));
      await page.close();
      return made;
    },
    async close() {
      await browser.close();
      await new Promise((done) => {
        server.close(done);
        if ("closeAllConnections" in server) server.closeAllConnections();
      });
      site.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export const npmPlugin = "contentflurry-plugin-opening-hours";
export const npmTheme = "contentflurry-theme-harbor";

/** A site with something on every admin page. */
export async function fill({ site, owner }: BrowserSite): Promise<void> {
  site.broker.saveCdn(owner, site.secret, { zone: "0".repeat(32), token: "x".repeat(40) });
  const { broker } = site;
  const publish = (type: string, data: Record<string, unknown>) =>
    broker.publish(owner, broker.createDraft(owner, type, data).id);
  publish("site", { title: "Fieldnotes", tagline: "Notes from the garden", timezone: "UTC" });
  const image = broker.addMedia(owner, {
    bytes: new Uint8Array(readFileSync(join(repo, "examples/demo/images/garden-rows.webp"))),
    filename: "garden-rows.webp",
    alt: "Green hills in rows",
    width: 1600,
    height: 1000,
  });
  const category = publish("category", { name: "Garden", slug: "garden" });
  publish("page", { title: "Contact", slug: "contact", body: markdownToDoc("Say hello.") });
  // As an older ContentFlurry brought it, so there's an update to look at.
  const form = readFileSync(join(repo, "plugins/contact/plugin.ts"), "utf8")
    .replace(/version: "[\d.]+"/, 'version: "0.9.0"')
    .replace('permissions: ["email:send"]', "permissions: []");
  const { id } = broker.proposePlugin(
    owner,
    "contact",
    { "plugin.ts": form },
    "Added Contact form",
    { base: { theme: "contact", files: { "plugin.ts": form } } },
  );
  await broker.usePluginVersion(owner, "contact", id);
  broker.approvePlugin(owner, "contact", []);
  // One that does things by itself, and couldn't finish something.
  const digest = await broker.proposePlugin(
    owner,
    "digest",
    {
      "plugin.ts": `import { definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "digest",
  version: "1.0.0",
  description: "Sends you a summary of what went live.",
  on: { "content.published:post": "note" },
  before: { "publish:post": "check" },
  suggests: {
    short: { type: "page", must: [{ field: "title", op: "shorter", value: 60 }] },
    topic: { type: "post", must: [{ field: "categories", op: "oneOf" }] },
  },
  services: {
    sender: { host: "api.sender.example", why: "send the summary to your team", key: { url: "https://sender.example/keys" } },
    chat: { why: "tell your team's chat", help: "It's in your chat's settings, under Apps." },
  },
  schedules: { morning: { every: "day", at: "08:00", run: "send" } },
  handlers: { check: ({ data }) => data.title === "Unready" ? "Give it a better title." : null, note: () => {}, send: async (_, ctx) => { await ctx.fetch("sender", "/v1/send", { method: "POST", body: {} }); } },
});
`,
    },
    "Added Digest",
  );
  await broker.usePluginVersion(owner, "digest", digest.id);
  broker.approvePlugin(owner, "digest", site.plugins.status("digest").plugin.info.permissions);
  broker.causedBy("contact", maxChain, () => publish("post", { title: "Loop", slug: "loop" }));
  await site.pluginJobs?.run();
  // As if someone had looked it up, because nothing here asks npm.
  broker.keepNpmPlugin({
    package: npmPlugin,
    version: "1.2.0",
    files: {
      "plugin.ts": `import { definePlugin, el, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "opening-hours",
  version: "1.2.0",
  description: "Shows when you're open at the bottom of every page.",
  permissions: ["email:send"],
  types: { opening_hours_day: type.collection({ title: "day", fields: { day: f.text() } }) },
  fragments: { footer: "show" },
  handlers: { show: () => el("p", null, "Open every day from 9 to 5") },
});
`,
    },
    about: {
      publisher: "ada",
      license: "MIT",
      repository: "https://github.com/ada/opening-hours",
      deprecated: null,
      releases: [],
    },
  });
  // A theme from npm the site used for a while, so it's one to switch to.
  const files = site.themes.sources();
  const json = JSON.parse(files["theme.json"] ?? "") as object;
  broker.keepNpmTheme({
    package: npmTheme,
    version: "1.0.0",
    files: {
      ...files,
      "theme.json": JSON.stringify({ ...json, id: "harbor", name: "Harbor", version: "1.0.0" }),
    },
    fonts: {},
    about: {
      publisher: "ada",
      license: "MIT",
      repository: "https://github.com/ada/harbor",
      deprecated: null,
      releases: [],
      description: "Calm pages for small clubs.",
    },
  });
  await site.themes.useFromNpm(owner, npmTheme, "1.0.0");
  broker.useTheme(owner, null);
  broker.createDraft(site.plugins.principalOf("contact"), "contact_message", {
    email: "someone.with.a.rather.long.address@example.com",
    message: "Do you sell seeds?",
  });
  publish("page", {
    title: "About",
    slug: "about",
    body: markdownToDoc(`A page about **us**.

::: callout
We're closed in January.
:::

::: callout tip
Come early for the best tomatoes.
:::

::: callout warning
The path is steep.
:::

::: key-points
## In short

- Open on Saturdays
- Bring a bag
:::

::: features
## Grown here
Nothing travels further than a mile.

## Picked today
What you see was in the ground this morning.

## Fairly priced
The same for everyone.
:::

::: banner
## Come and see

We're open on Saturdays from nine to noon.

[Write to us](/contact){.button}
:::`),
  });
  const post = publish("post", {
    title: "Planting garlic",
    slug: "planting-garlic",
    excerpt: "Cloves go in before the ground freezes.",
    cover: image.id,
    categories: [category.id],
    body: markdownToDoc(
      "Garlic is easy.\n\n## When to plant\n\nIn the fall.\n\n- One\n- Two\n\n> Be patient.\n\nRead [about us](/about) too.",
    ),
  });
  broker.updateDraft(
    owner,
    post.id,
    { title: "Planting garlic in the fall" },
    { baseVersionId: post.versionId },
  );
  broker.createDraft(owner, "post", { title: "Not ready yet", slug: "not-ready" });
  broker.trash(owner, broker.createDraft(owner, "post", { title: "Old idea", slug: "old" }).id);
  broker.backup(owner);

  const editor = broker.acceptInvite(
    broker.createInvite(owner, { name: "Sam Reed", role: "editor" }),
  );
  broker.createInvite(owner, { name: "Alexandria Montgomery-Featherstonehaugh", role: "author" });
  broker.saveGroup(owner, { name: "News", roles: ["author"], members: [editor.principal.id] });
  broker.createApiKey(owner, { name: "Form", roles: ["editor"], days: 30 });
  broker.saveMail(owner, site.secret, {
    host: "smtp.example.com",
    port: 465,
    password: "not-a-real-password",
    fromAddress: "site@example.com",
    topics: ["access"],
  });
  broker.members.saveSettings(owner, { join: "anyone", helpAddress: "", waitDays: 3 });
  broker.members.add(owner, "someone.with.a.rather.long.address@example.com");
  broker.comments.saveSettings(owner, { types: ["post", "page"], approve: "first" });
  const reader = (address: string) => {
    const { handle, mail } = broker.members.askForCode(address, "local");
    return broker.members.signInWithCode(handle, mail.data.code ?? "", "Chrome", "local").session;
  };
  const say = (who: string, name: string, text: string, to = "") =>
    broker.comments.post(who, { on: post.id, name, text, to }).id;
  const [ann, ben] = [reader("ann@example.com"), reader("ben@example.com")];
  const asked = say(ann, "Ann", "How deep do the cloves go?\n\nMine came up thin last year.");
  broker.comments.reply(owner, asked, { text: "About two inches, pointed end up." });
  say(ann, "Ann", "Thank you!", asked);
  broker.setPublicName(owner, "Riya");
  const gone = say(ben, "", "This one was removed after someone answered it.");
  broker.comments.reply(owner, gone, { text: "Please keep it about garlic." });
  broker.comments.remove(owner, gone);
  say(ben, "", "Does it need shade?");
}

export type { Page };
