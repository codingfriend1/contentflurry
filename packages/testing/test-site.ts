import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ownerPrincipal } from "@contentflurry/admin";
import {
  createLogger,
  markdownToDoc,
  maxChain,
  type Principal,
  readEnv,
  siteTheme,
} from "@contentflurry/core";
import { createSite, type Site, type SiteOptions } from "@contentflurry/server";

const repo = fileURLToPath(new URL("../..", import.meta.url));

export interface TestSite {
  site: Site;
  owner: Principal;
  dir: string;
  close(): void;
}

/** A whole site in a folder of its own, as `contentflurry start` makes it. `from`: start as a copy of that one. */
export async function testSite(
  options: { theme?: string; site?: SiteOptions; from?: string } = {},
): Promise<TestSite> {
  const dir = mkdtempSync(join(tmpdir(), "cf-site-"));
  if (options.from) cpSync(options.from, dir, { recursive: true });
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
  return {
    site,
    owner: site.broker.principal(ownerPrincipal),
    dir,
    close() {
      site.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export const npmPlugin = "contentflurry-plugin-opening-hours";
export const npmTheme = "contentflurry-theme-harbor";

/** A site with something on every admin page. */
export async function fill({ site, owner }: Pick<TestSite, "site" | "owner">): Promise<void> {
  site.broker.cdn.save(owner, site.secret, { zone: "0".repeat(32), token: "x".repeat(40) });
  const { broker } = site;
  const publish = (type: string, data: Record<string, unknown>) =>
    broker.publish(owner, broker.createDraft(owner, type, data).id);
  publish("site", { title: "Fieldnotes", tagline: "Notes from the garden", timezone: "UTC" });
  const image = broker.images.create(owner, {
    bytes: new Uint8Array(readFileSync(join(repo, "examples/demo/images/garden-rows.webp"))),
    filename: "garden-rows.webp",
    alt: "Green hills in rows",
    width: 1600,
    height: 1000,
  });
  const category = publish("categories", { name: "Garden", slug: "garden" });
  publish("pages", { title: "Contact", slug: "contact", body: markdownToDoc("Say hello.") });
  // As an older ContentFlurry brought it, so there's an update to look at.
  const form = readFileSync(join(repo, "plugins/contact/plugin.tsx"), "utf8")
    .replace(/version: "[\d.]+"/, 'version: "0.9.0"')
    .replace('permissions: ["people:email:owner"]', "permissions: []");
  const { id } = broker.extensions.create(owner, "plugin", {
    name: "contact",
    files: { "plugin.tsx": form },
    note: "Added Contact form",
    base: { name: "contact", files: { "plugin.tsx": form } },
  });
  await broker.extensions.use(owner, "plugin", "contact", id);
  broker.plugins.approve(owner, "contact", []);
  // One that does things by itself, and couldn't finish something.
  const digest = broker.extensions.create(owner, "plugin", {
    name: "digest",
    note: "Added Digest",
    files: {
      "plugin.ts": `import { definePlugin, f } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "digest",
  version: "1.0.0",
  description: "Sends you a summary of what went live.",
  events: { "posts.published": () => {} },
  widgets: {
    latest: {
      options: { heading: f.text({ label: "Heading", default: "The last summary" }) },
      render: ({ widget }) => widget.heading,
    },
  },
  before: { "publish:posts": ({ doc }) => doc.title === "Unready" ? "Give it a better title." : null },
  suggests: {
    short: { type: "pages", must: [{ field: "title", op: "shorter", value: 60 }] },
    topic: { type: "posts", must: [{ field: "categories", op: "oneOf" }] },
  },
  services: {
    sender: { host: "api.sender.example", why: "send the summary to your team", key: { url: "https://sender.example/keys" } },
    chat: { why: "tell your team's chat", help: "It's in your chat's settings, under Apps." },
  },
  schedules: { morning: { every: "day", at: "08:00", run: async ({ services }) => { await services.fetch("sender", "/v1/send", { method: "POST", body: {} }); } } },
});
`,
    },
  });
  await broker.extensions.use(owner, "plugin", "digest", digest.id);
  broker.plugins.approve(owner, "digest", site.plugins.status("digest").plugin.info.permissions);
  broker.pluginJobs.causedBy("contact", maxChain, () =>
    publish("posts", { title: "Loop", slug: "loop" }),
  );
  await site.runPluginJobs?.();
  // As if someone had looked it up, because nothing here asks npm.
  broker.npm.keep("plugin", {
    package: npmPlugin,
    version: "1.2.0",
    files: {
      "plugin.ts": `import { definePlugin, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "opening-hours",
  version: "1.2.0",
  description: "Shows when you're open at the bottom of every page.",
  permissions: ["people:email:owner"],
  types: { opening_hours_day: type.collection({ title: "day", fields: { day: f.text() } }) },
  widgets: { hours: { areas: ["footer"], render: () => "Open every day from 9 to 5" } },
});
`,
    },
    fonts: {},
    about: {
      description: null,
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
  broker.npm.keep("theme", {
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
  await broker.extensions.use(owner, "theme", siteTheme, null);
  broker.createDraft(site.plugins.principalOf("contact"), "contact_message", {
    email: "someone.with.a.rather.long.address@example.com",
    message: "Do you sell seeds?",
  });
  publish("pages", {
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
  const post = publish("posts", {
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
  broker.createDraft(owner, "posts", { title: "Not ready yet", slug: "not-ready" });
  broker.trash(owner, broker.createDraft(owner, "posts", { title: "Old idea", slug: "old" }).id);
  broker.backups.create(owner);

  const editor = broker.invites.accept(
    broker.invites.create(owner, { name: "Sam Reed", roles: ["editor"] }),
  );
  broker.invites.create(owner, {
    name: "Alexandria Montgomery-Featherstonehaugh",
    roles: ["writer"],
  });
  broker.teams.create(owner, { name: "News", roles: ["writer"], members: [editor.principal.id] });
  broker.keys.create(owner, { name: "Form", roles: ["editor"], days: 30 });
  broker.mail.save(owner, site.secret, {
    host: "smtp.example.com",
    port: 465,
    password: "not-a-real-password",
    fromAddress: "site@example.com",
    topics: ["access"],
  });
  broker.members.saveSettings(owner, { join: "anyone", helpAddress: "", waitDays: 3 });
  broker.members.create(owner, "someone.with.a.rather.long.address@example.com");
  broker.comments.saveSettings(owner, { types: ["posts", "pages"], approve: "first" });
  const reader = (address: string) => {
    const { handle, mail } = broker.members.askToSignIn(address, "local");
    return broker.members.signInWithCode(handle, mail.data.code ?? "", "Chrome", "local").session;
  };
  const say = (who: string, name: string, text: string, to = "") =>
    broker.comments.post(who, { on: post.id, name, text, to }).id;
  const [ann, ben] = [reader("ann@example.com"), reader("ben@example.com")];
  const asked = say(ann, "Ann", "How deep do the cloves go?\n\nMine came up thin last year.");
  broker.comments.reply(owner, asked, { text: "About two inches, pointed end up." });
  say(ann, "Ann", "Thank you!", asked);
  broker.staff.setPublicName(owner, "Riya");
  const gone = say(ben, "", "This one was removed after someone answered it.");
  broker.comments.reply(owner, gone, { text: "Please keep it about garlic." });
  broker.comments.remove(owner, gone);
  say(ben, "", "Does it need shade?");
}
