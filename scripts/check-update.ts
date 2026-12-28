// Updates a real site from the version people have now to the one in dist/npm, from its admin, and
// checks that nothing they'd miss is different (D-240). The site is made from npm the way a person
// makes one, then gets posts, comments, plugins they approved, a plugin and a theme of their own, and
// a reaction. `node scripts/check-update.ts 0.24.0` starts from another version.
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { olderVersion } from "../packages/core/src/index.ts";
import { localNpm, npmjs, say, versionBuilt } from "./local-npm.ts";

const next = versionBuilt();
const published = Object.keys(
  ((await (await fetch(`${npmjs}/contentflurry`)).json()) as { versions: object }).versions,
).filter((v) => /^\d+\.\d+\.\d+$/.test(v) && olderVersion(v, next));
const old =
  process.argv[2] ??
  published.sort((a, b) => (olderVersion(a, b) ? 1 : olderVersion(b, a) ? -1 : 0))[0];
if (!old) throw new Error(`No version on npm is older than ${next}`);
say(`Updating a site from ContentFlurry ${old} to ${next}`);

const home = mkdtempSync(join(tmpdir(), "cf-from-"));
const site = join(home, "my-site");
const registry = await localNpm();
const env: NodeJS.ProcessEnv = { ...process.env, npm_config_cache: join(home, "cache") };
delete env.npm_config_user_agent;

/** Without blocking, since the registry is in this process. */
const must = async (command: string, args: string[], cwd = site) => {
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (text) => {
      said += text;
    });
  const code = await new Promise((done) => child.on("close", done));
  if (code !== 0) throw new Error(`${command} ${args.join(" ")} failed:\n${said}`);
};
const contentflurry = (...args: string[]) =>
  must(process.execPath, ["node_modules/contentflurry/src/bin.js", ...args]);
const same = (what: string, before: unknown, after: unknown) => {
  const [was, now] = [JSON.stringify(before, null, 1), JSON.stringify(after, null, 1)];
  if (was !== now) throw new Error(`${what} changed.\nBefore: ${was}\nAfter: ${now}`);
};

/** The site asks npm for the newest version, and installs it from there. Both go to `registry`. */
const pretendNpm = `
import child from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const local = ${JSON.stringify(registry.url)};
const { fetch } = globalThis;
globalThis.fetch = (url, init) =>
  fetch(String(url).replace(/^https:\\/\\/registry\\.npmjs\\.org\\/(?=contentflurry\\/)/, local), init);
const { spawn } = child;
child.spawn = (command, args, options) =>
  spawn(command, args?.map((a) => (a.startsWith("--registry=") ? "--registry=" + local : a)), options);
syncBuiltinESMExports();
try {
  const { npmKeys } = await import(${JSON.stringify(
    join(
      site,
      "node_modules/contentflurry/node_modules/@contentflurry/server/src/extensions/npm-signature.js",
    ),
  )});
  npmKeys.local = ${JSON.stringify(registry.key)};
} catch {
  // npm starts with this too, and needs none of it.
}
`;

const post = (id: number, type: string, title: string, comments = "") => `<item>
<title>${title}</title><link>https://old.example/${id}/</link><dc:creator>ruth</dc:creator>
<content:encoded><![CDATA[<p>About ${title}, with <strong>bold</strong> words.</p><h2>A heading</h2><ul><li>One</li></ul>]]></content:encoded>
<wp:post_id>${id}</wp:post_id><wp:post_date_gmt>2024-03-0${id} 12:00:00</wp:post_date_gmt>
<wp:comment_status>open</wp:comment_status><wp:post_name>item-${id}</wp:post_name><wp:status>publish</wp:status>
<wp:post_parent>0</wp:post_parent><wp:post_type>${type}</wp:post_type>${comments}</item>`;
const comment = `<wp:comment><wp:comment_id>1</wp:comment_id><wp:comment_author>Ann</wp:comment_author>
<wp:comment_author_email>ann@old.example</wp:comment_author_email>
<wp:comment_date_gmt>2024-03-05 15:00:00</wp:comment_date_gmt><wp:comment_content>A kind word.</wp:comment_content>
<wp:comment_approved>1</wp:comment_approved><wp:comment_parent>0</wp:comment_parent></wp:comment>`;
const oldBlog = `<?xml version="1.0" encoding="UTF-8" ?>
<!-- This is a WordPress eXtended RSS file -->
<rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/"><channel><title>Old blog</title>
<link>https://old.example</link><wp:wxr_version>1.2</wp:wxr_version>
<wp:base_site_url>https://old.example</wp:base_site_url><wp:base_blog_url>https://old.example</wp:base_blog_url>
<wp:author><wp:author_id>1</wp:author_id><wp:author_login>ruth</wp:author_login><wp:author_display_name>Ruth</wp:author_display_name></wp:author>
${post(1, "post", "First post", comment)}${post(2, "post", "Second post")}${post(3, "page", "About us")}
</channel></rss>`;

const port = 4900 + Math.floor(Math.random() * 90);
const address = `http://localhost:${port}`;
let app: ReturnType<typeof spawn> | undefined;
let printed = "";

async function start(): Promise<string> {
  printed = "";
  const child = spawn(process.execPath, ["node_modules/contentflurry/src/bin.js", "dev"], {
    cwd: site,
    env: {
      ...env,
      CONTENTFLURRY_PORT: String(port),
      NODE_OPTIONS: `--import=${join(home, "npm.mjs")}`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  app = child;
  const link = await new Promise<string>((ready, failed) => {
    child.on("exit", () => failed(new Error(`The site stopped:\n${printed}`)));
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (text) => {
        printed += text;
        const found = /http\S+\/admin\/login\S+/.exec(printed)?.[0];
        if (found) ready(found);
      });
  });
  const res = await fetch(link, { redirect: "manual" });
  return res.headers.getSetCookie()[0]?.split(";")[0] ?? "";
}
const stop = () =>
  new Promise<void>((done) => {
    if (!app || app.exitCode !== null || app.signalCode !== null) return done();
    app.removeAllListeners("exit");
    app.on("exit", () => done());
    app.kill();
  });

const text = (html: string) =>
  html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Fill in the form at `action` on `page` as someone would, with what's already in it. */
async function send(
  page: string,
  action: string,
  cookie: string,
  more: Record<string, string> = {},
) {
  const html = await (await fetch(address + page, { headers: { cookie } })).text();
  const form = html
    .split("<form ")
    .find((f) => f.slice(0, f.indexOf(">")).includes(`action="${action}`))
    ?.split("</form>")[0];
  if (!form)
    throw new Error(
      `${page} has no form for ${action}, only ${html.match(/<form [^>]*>/g)?.join(" ")}`,
    );
  const fields = new URLSearchParams();
  for (const [input] of form.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
    const of = (name: string) =>
      new RegExp(`\\b${name}="([^"]*)"`)
        .exec(input)?.[1]
        ?.replaceAll("&quot;", '"')
        .replaceAll("&amp;", "&") ?? "";
    fields.append(of("name"), of("value"));
  }
  for (const [name, value] of Object.entries(more)) fields.append(name, value);
  const to = (/action="([^"]*)"/.exec(form)?.[1] ?? action).replaceAll("&amp;", "&");
  const res = await fetch(address + to, {
    method: "POST",
    headers: { cookie, origin: address },
    body: fields,
    redirect: "manual",
  });
  if (res.status >= 400)
    throw new Error(`${action} answered ${res.status}:\n${text(await res.text())}`);
}

/** How much is stored of what people wrote, and what each comment says and whether it shows. */
function stored() {
  const db = new DatabaseSync(join(site, "data/site.db"), { readOnly: true });
  try {
    // Until 0.38.0 comments were documents with versions.
    const asRows = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'comments'").get();
    const comments = asRows
      ? "SELECT id, name, body, email, status = 'shown' AS shown, at FROM comments ORDER BY id"
      : `SELECT d.id, v.data ->> '$.name' AS name, v.data ->> '$.text' AS body, v.data ->> '$.email' AS email,
           d.published_version_id IS NOT NULL AS shown, d.created_at AS at
         FROM documents d JOIN versions v ON v.id = coalesce(d.published_version_id, d.draft_version_id)
         WHERE d.type = 'comments' ORDER BY d.id`;
    const counted = Object.entries({
      documents: "SELECT COUNT(*) AS n FROM documents WHERE type != 'comments'",
      versions:
        "SELECT COUNT(*) AS n FROM versions v JOIN documents d ON d.id = v.document_id WHERE d.type != 'comments'",
      media: "SELECT COUNT(*) AS n FROM media",
    }).map(([what, sql]) => `${db.prepare(sql).get()?.n} ${what}`);
    return [
      ...counted,
      ...db
        .prepare(comments)
        .all()
        .map((one) => JSON.stringify(one)),
    ];
  } finally {
    db.close();
  }
}

/** What visitors read, what the owner turned on, and how much is stored. */
async function look(cookie: string) {
  const pages: Record<string, string> = {};
  const map = await (await fetch(`${address}/sitemap.xml`)).text();
  const paths = [...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    (m) => new URL(m[1] as string).pathname,
  );
  if (paths.length < 4) throw new Error(`The site has too few pages to try: ${paths.join(", ")}`);
  for (const path of [...paths, "/feed.xml", "/nothing-here"]) {
    const res = await fetch(address + path);
    // How many hearts there are only shows some minutes after someone gave one.
    pages[path] = `${res.status} ${text(await res.text()).replace(/\b1 heart /, "")}`;
  }
  const plugins = await (await fetch(`${address}/admin/plugins`, { headers: { cookie } })).text();
  return {
    pages,
    stored: stored(),
    on: [...plugins.matchAll(/name="action" value="off"[^>]*aria-label="([^"]+)"/g)]
      .map((m) => m[1])
      .sort(),
    waiting: [...plugins.matchAll(/aria-label="(Approve and turn on [^"]+)"/g)].map((m) => m[1]),
  };
}

/** What the release notes say to write now, as changes to a theme's files. */
const changes: [RegExp, string][] = [
  [/settings\.site\b/g, "branding"],
  [/\{ doc, search, settings \}/g, "{ doc, search, branding }"],
  [/\{ doc, settings \}/g, "{ doc, branding }"],
  [/\{ content, settings, options, media \}/g, "{ content, branding, options, media }"],
  [/^ {2}settings,$/gm, "  branding,"],
];
/**
 * Those changes, done to a theme made from Editorial. Pictures are `content.media` now, so each file
 * that still uses `media` becomes Editorial's file as it is now.
 */
function writeNow(dir: string) {
  const editorial = join(import.meta.dirname, "../themes/editorial");
  for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    if (!/\.(tsx?|jsx?)$/.test(file)) continue;
    const path = join(dir, file);
    const was = readFileSync(path, "utf8");
    const now = changes.reduce((text, [from, to]) => text.replace(from, to), was);
    if (/\bmedia\.get\b|\bmedia\b[,}]/.test(now)) cpSync(join(editorial, file), path);
    else if (now !== was) writeFileSync(path, now);
  }
}

try {
  await must("npx", ["--yes", `create-contentflurry@${old}`, "my-site", "--no-start"], home);
  writeFileSync(join(home, "npm.mjs"), pretendNpm);
  // A theme of their own, as that version had it, and a plugin made with it.
  const themes = join(site, "node_modules/contentflurry/node_modules/@contentflurry");
  cpSync(join(themes, "theme-editorial"), join(site, "theme"), { recursive: true });
  await contentflurry("new", "plugin", "guestbook");
  writeFileSync(
    join(site, "contentflurry.config.ts"),
    `import { f } from "@contentflurry/schema";
export default {
  theme: "./theme",
  plugins: ["./plugins/guestbook"],
  content: {
    recipes: {
      route: "/recipes/:slug",
      titleField: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ from: "title", unique: true, required: true }),
        minutes: f.int(),
      },
    },
  },
};
`,
  );
  writeFileSync(join(home, "blog.xml"), oldBlog);
  await contentflurry("import", join(home, "blog.xml"));

  let cookie = await start();
  for (const name of ["contact", "insights", "reactions"])
    await send(`/admin/plugins/add/${name}`, `/admin/plugins/add/${name}`, cookie);
  await send("/admin/plugins", "/admin/plugins/guestbook", cookie, { action: "approve" });
  const paths = [
    ...(await (await fetch(`${address}/sitemap.xml`)).text()).matchAll(/<loc>([^<]+)</g),
  ];
  const first =
    paths.map((m) => new URL(m[1] as string).pathname).find((p) => p.includes("item-1")) ?? "";
  await send(first, "/_p/reactions/give", "", { value: "yes" });
  const before = await look(cookie);
  if (before.on.length !== 4 || before.waiting.length)
    throw new Error(
      `Plugins aren't on: ${JSON.stringify({ on: before.on, waiting: before.waiting })}`,
    );

  // What the release notes say to write now, done to their theme as they'd do it before updating.
  writeNow(join(site, "theme"));
  await send("/admin/updates", "/admin/updates/now", cookie);
  await send("/admin/updates", "/admin/updates/install", cookie);
  const from = Date.now();
  for (;;) {
    const page = text(
      await (await fetch(`${address}/admin/updates`, { headers: { cookie } })).text(),
    );
    if (page.includes(`Your site now runs ContentFlurry ${next}`)) break;
    if (
      page.includes("didn't work") ||
      page.includes("didn&#39;t work") ||
      Date.now() - from > 300_000
    )
      throw new Error(`The update didn't work:\n${page}\n${printed}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  same("Right after the update, the site", before, await look(cookie));
  await stop();
  cookie = await start();
  same("After starting again, the site", before, await look(cookie));
  const errors = printed.split("\n").filter((line) => /"level":"error"|\bERROR\b/.test(line));
  if (errors.length) throw new Error(`The site logged errors:\n${errors.join("\n")}`);
  const hearts = text(await (await fetch(address + first)).text());
  if (!hearts.includes("1 heart")) throw new Error(`${first} lost its heart: ${hearts}`);
  await stop();

  // The way a developer updates, with the plugin they wrote for the version before.
  env.npm_config_registry = registry.url;
  await must("npm", ["install", "--save-exact", `contentflurry@${next}`]);
  await contentflurry("doctor");
  await contentflurry("plugin", "test");
  await contentflurry("theme", "test");
  say(`A site on ${old} updates to ${next} and stays the same.`);
} finally {
  await stop();
  registry.close();
  rmSync(home, { recursive: true, force: true });
}
