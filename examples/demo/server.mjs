// Runs the demo on a Node.js host such as Hostinger: the same as `contentflurry start`, plus sample
// content the first time it starts, so visitors see a real site. Everything in it is made up.
// Visitors can also try the admin in a private copy of their own (sandbox.mjs).
// Plain JavaScript, because hosts start the entry file with Node and some won't run TypeScript.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ownerPrincipal } from "@contentflurry/admin";
import {
  checkEnv,
  createLogger,
  errorFields,
  logCrashes,
  newReference,
  logFormatFor,
  fillMediaSizes,
  markdownToDoc,
  readEnv,
  visitorAddress,
} from "@contentflurry/core";
import { createSite } from "@contentflurry/server";
import { serve } from "@hono/node-server";
import { barCss, limits, page, pageCss, Sandboxes } from "./sandbox.mjs";

const samplePosts = [
  {
    title: "Planting garlic in the fall",
    excerpt: "Cloves go in a few weeks before the ground freezes, and come up in spring.",
    body: "Garlic is one of the easiest crops to grow, as long as you plant it at the right time.\n\n## When to plant\n\nAim for a few weeks before the ground freezes. The cloves grow roots over the winter and send up shoots in spring.\n\n## How deep\n\nAbout two inches, pointed end up, six inches apart. Cover the bed with straw.",
  },
  {
    title: "A week of bread",
    excerpt: "One dough, mixed on Sunday, baked a little at a time.",
    body: "A slow dough kept in the fridge gives you fresh bread all week.\n\n- Mix flour, water, salt and a little yeast on Sunday.\n- Keep it covered in the fridge.\n- Tear off a piece each morning and bake it.\n\nThe flavor gets deeper every day.",
  },
  {
    title: "Notes from a rainy hike",
    excerpt: "The trail was empty, the creek was loud, and the moss was very green.",
    body: "We almost stayed home. The forecast said rain all day, and it was right.\n\nBut the trail was empty, the creek was loud, and every rock was covered in bright moss. Bring a dry pair of socks.",
  },
  {
    title: "Fixing a squeaky door",
    excerpt: "Five minutes, a screwdriver and a little soap.",
    body: "Most squeaks come from the hinge pins.\n\n1. Tap each pin up and out with a screwdriver.\n2. Rub it with bar soap or a drop of oil.\n3. Tap it back in and swing the door a few times.\n\nThat's it.",
  },
  {
    title: "Reading list for winter",
    excerpt: "Long books for long evenings.",
    body: "Winter is the season for the long books that never fit into summer.\n\n> Start the one you've been saving.\n\nPick one novel, one history and one book of poems, and read a little of each every night.",
  },
  {
    title: "Why this site exists",
    excerpt: "A sample site for trying out ContentFlurry.",
    body: "This site shows what a ContentFlurry site looks like with real-looking content: posts, a page, search and a feed.\n\nTry the search box, or read the [ContentFlurry guides](https://contentflurry.com).",
  },
];

const aboutText =
  "This is a demo of [ContentFlurry](https://contentflurry.com), an open-source publishing system made to be built and run with AI.\n\nEverything here is sample content. The pages are drawn by the editorial theme in a sandbox, and the admin is where an owner writes, schedules and publishes.\n\n[Try the admin](/try) in a private copy of this site, just for you. It's deleted after an hour.";

// Sample images, drawn in code for the demo, so visitors can try the media library (they can't
// upload their own). Each is the cover of the post with the same title.
const here = fileURLToPath(new URL(".", import.meta.url));

const sampleImages = [
  ["garden-rows.webp", "Green hills in rows under a pale sun", "Planting garlic in the fall"],
  ["bread-dawn.webp", "Warm hills at dawn", "A week of bread"],
  ["rainy-forest.webp", "Grey-green ridges under a rainy sky", "Notes from a rainy hike"],
  ["night-shelf.webp", "Dark blue hills under a moon", "Fixing a squeaky door"],
  ["winter-hills.webp", "Snowy hills under a winter sky", "Reading list for winter"],
  ["autumn-valley.webp", "Brown hills under an orange sky", "Why this site exists"],
];

/** Adds the sample images once, and sets each as its post's cover if the post has none. */
function addImages(site, owner) {
  if (site.broker.listMedia(owner, { limit: 1 }).length) return;
  for (const [file, alt, title] of sampleImages) {
    const media = site.broker.addMedia(owner, {
      bytes: new Uint8Array(readFileSync(join(here, "images", file))),
      filename: file,
      alt,
      width: 1600,
      height: 1000,
    });
    const post = site.broker.query(owner, "post", { drafts: true }).find((p) => p.data.title === title);
    if (post && !post.data.cover) {
      site.broker.updateDraft(owner, post.id, { cover: media.id }, { baseVersionId: post.versionId });
      if (post.publishedVersionId) site.broker.publish(owner, post.id);
    }
  }
}

/** Adds the sample site to an empty site; updates the About page and images on one seeded before. */
function seed(site) {
  const owner = site.broker.principal(ownerPrincipal);
  const publish = (type, data) =>
    site.broker.publish(owner, site.broker.createDraft(owner, type, data).id);
  if (site.broker.query(owner, "post", { drafts: true }).length) {
    addImages(site, owner);
    const about = site.broker.query(owner, "page", { where: { slug: "about" } })[0];
    if (about && !JSON.stringify(about.data.body ?? "").includes("/try")) {
      site.broker.updateDraft(
        owner,
        about.id,
        { body: markdownToDoc(aboutText) },
        { baseVersionId: about.versionId },
      );
      site.broker.publish(owner, about.id);
    }
    return false;
  }
  publish("site", {
    title: "Fieldnotes",
    tagline: "A sample site running on ContentFlurry",
    timezone: "UTC",
  });
  publish("page", { title: "About", slug: "about", body: markdownToDoc(aboutText) });
  const day = 24 * 60 * 60 * 1000;
  samplePosts.forEach((post, i) => {
    publish("post", {
      title: post.title,
      slug: post.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      excerpt: post.excerpt,
      body: markdownToDoc(post.body),
      publishedAt: new Date(Date.now() - (samplePosts.length - i) * 3 * day).toISOString(),
    });
  });
  addImages(site, owner);
  return true;
}

const env = readEnv(process.env);
const log = createLogger({ level: env.logLevel, ...logFormatFor(process.env, process.stderr.isTTY === true) });
logCrashes(log);
// Settings problems go to the host's log; the demo keeps running so a warning can't take it down.
for (const p of checkEnv(process.env, { production: true })) {
  log.warn("Setting needs attention", { name: p.name, problem: p.problem, fix: p.fix });
}
const site = await createSite(here, env, log);
if (seed(site)) log.info("demo.seeded", { posts: samplePosts.length });
void fillMediaSizes(site.broker).catch(() => {});

const publicUrl = (site.publicUrl ?? `http://localhost:${env.port}`).replace(/\/$/, "");
const sandboxes = new Sandboxes({
  siteDir: here,
  env: { ...env, dataDir: resolve(here, env.dataDir) },
  log,
  signingKey: site.secret,
  seed,
  publicUrl,
});

const tryPage = () =>
  page(
    200,
    "Try the ContentFlurry admin",
    "You'll get a private copy of this demo site, just for you. Write, publish, schedule, and change the design and menus. Nobody else can see it, and it's deleted after an hour.",
    `<ul><li>No account or email needed.</li><li>Image uploads, people, plugins and backups are turned off in the demo.</li></ul><form method="post" action="/try"><button>Start my copy</button></form><p><a href="/">Back to the demo</a></p>`,
  );

/** Same-origin check for the try forms, like the admin's own. */
const sameOrigin = (request) => {
  const origin = request.headers.get("origin");
  return !origin || origin === publicUrl || origin === new URL(request.url).origin;
};

async function handle(request, info) {
  const url = new URL(request.url);
  const css = { "/_try/bar.css": barCss, "/_try/page.css": pageCss }[url.pathname];
  if (css)
    return new Response(css, {
      headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=300" },
    });

  const mine = sandboxes.find(request.headers.get("cookie"));
  if (url.pathname === "/try" && request.method === "GET") return tryPage();
  if (url.pathname === "/try" && request.method === "POST") {
    if (!sameOrigin(request)) return page(403, "Not allowed", "Start your copy from the demo site.");
    if (mine) return Response.redirect(`${publicUrl}/admin`, 303);
    const started = await sandboxes.start(
      visitorAddress(
        request.headers.get("x-forwarded-for") ?? undefined,
        info?.incoming?.socket?.remoteAddress,
        env.proxies,
      ),
    );
    if (started.error === "full")
      return page(503, "The demo is busy", "Lots of people are trying it right now. Please come back in a few minutes.");
    if (started.error === "limit")
      return page(429, "That's a few copies already", `Each visitor can start ${limits.perAddressPerHour} copies an hour. Please try again later.`);
    return new Response(null, {
      status: 303,
      headers: { Location: started.location, "Set-Cookie": started.cookie, "Cache-Control": "no-store" },
    });
  }
  if (url.pathname === "/try/leave" && request.method === "POST") {
    if (!sameOrigin(request)) return page(403, "Not allowed", "Leave from the demo site.");
    if (mine) sandboxes.stop(mine.id);
    return new Response(null, {
      status: 303,
      headers: { Location: `${publicUrl}/`, "Set-Cookie": sandboxes.clearCookie() },
    });
  }
  if (mine)
    return sandboxes.handle(request, mine, Math.max(1, Math.ceil((mine.expires - Date.now()) / 60_000)));
  return site.app.fetch(request);
}

/** An error outside the site's own handling gets the same care: logged in full, answered with a reference. */
const guarded = async (request, info) => {
  try {
    return await handle(request, info);
  } catch (err) {
    const reference = newReference();
    log.error("Unexpected error", { event: "http.error", reference, ...errorFields(err) });
    return page(500, "Something went wrong on our side", `Please try again. Reference ${reference}.`);
  }
};

const server = serve({ fetch: guarded, port: env.port, hostname: env.host });
log.info("demo.listening", { host: env.host, port: env.port, url: site.publicUrl ?? null });
const stop = () => server.close(() => process.exit(0));
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
