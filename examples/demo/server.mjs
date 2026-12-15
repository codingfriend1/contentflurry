// Runs the demo on a Node.js host such as Hostinger: the same as `contentflurry start`, plus sample
// content the first time it starts, so visitors see a real site. Everything in it is made up.
// Plain JavaScript, because hosts start the entry file with Node and some won't run TypeScript.
import { fileURLToPath } from "node:url";
import { ownerPrincipal } from "@contentflurry/admin";
import { createLogger, markdownToDoc, readEnv } from "@contentflurry/core";
import { createSite } from "@contentflurry/server";
import { serve } from "@hono/node-server";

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

const here = fileURLToPath(new URL(".", import.meta.url));
const env = readEnv(process.env);
const log = createLogger({ level: env.logLevel });
const site = await createSite(here, env, log);
const owner = site.broker.principal(ownerPrincipal);

if (!site.broker.query(owner, "post", { drafts: true }).length) {
  const publish = (type, data) =>
    site.broker.publish(owner, site.broker.createDraft(owner, type, data).id);
  publish("site", {
    title: "Fieldnotes",
    tagline: "A sample site running on ContentFlurry",
    timezone: "UTC",
  });
  publish("page", {
    title: "About",
    slug: "about",
    body: markdownToDoc(
      "This is a demo of [ContentFlurry](https://contentflurry.com), an open-source publishing system made to be built and run with AI.\n\nEverything here is sample content. The pages are drawn by the editorial theme in a sandbox, and the admin is where an owner writes, schedules and publishes.",
    ),
  });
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
  log.info("demo.seeded", { posts: samplePosts.length });
}

const server = serve({ fetch: site.app.fetch, port: env.port, hostname: env.host });
log.info("demo.listening", { host: env.host, port: env.port, url: site.publicUrl ?? null });
const stop = () => server.close(() => process.exit(0));
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
