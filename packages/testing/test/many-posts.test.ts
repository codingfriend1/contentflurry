import { createLoginLink } from "@contentflurry/admin";
import { markdownToDoc } from "@contentflurry/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type TestSite, testSite } from "../test-site.ts";

// A site that has been written on for years. The limits are far above what a page takes, so a busy
// computer doesn't fail them, and far below what it takes once something reads every post.

const count = 2000;
let test: TestSite;
let cookie = "";
beforeAll(async () => {
  test = await testSite();
  const { site, owner } = test;
  const { broker } = site;
  broker.publish(owner, broker.createDraft(owner, "site", { title: "Fieldnotes" }).id);
  const tags = ["Garden", "Kitchen", "Walks"].map(
    (name) =>
      broker.publish(
        owner,
        broker.createDraft(owner, "categories", { name, slug: name.toLowerCase() }).id,
      ).id,
  );
  for (let i = 0; i < count; i++) {
    const { id } = broker.createDraft(owner, "posts", {
      title: `Notes of day ${i}`,
      slug: `day-${i}`,
      categories: [tags[i % 3]],
      body: markdownToDoc(`Day ${i} was ${i % 7 ? "dry" : "wet"}.\n\n## Later\n\nNothing else.`),
    });
    if (i % 10) broker.publish(owner, id);
  }
  const link = new URL(createLoginLink(site.secret, "http://localhost"));
  const res = await site.app.request(link.pathname + link.search);
  cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
}, 120_000);
afterAll(() => test?.close());

const open = async (path: string) => {
  const started = performance.now();
  const res = await test.site.app.request(path, { headers: { cookie } });
  await res.arrayBuffer();
  return { path, status: res.status, slow: performance.now() - started > 1000 };
};

it("opens every page quickly, however much there is", async () => {
  const pages = [
    "/ /category/garden /sitemap.xml /feed.xml /search?q=wet /llms.txt",
    "/admin /admin/content/posts /admin/content/posts?q=wet /admin/fixes /admin/find.json?q=day",
    "/admin/activity /admin/addresses /admin/new/posts /admin/trash /admin/design/preview",
  ].flatMap((line) => line.split(" "));
  // Once first, so what's timed is the page and not starting up.
  await open("/");
  for (const path of pages) expect(await open(path)).toEqual({ path, status: 200, slow: false });
});

it("publishes quickly, and the front page shows it at once", async () => {
  const { broker } = test.site;
  const { owner } = test;
  const post = broker.query(owner, "posts", { orderBy: ["publishedAt", "desc"], limit: 1 })[0];
  if (!post) throw new Error("There are no posts.");
  const started = performance.now();
  broker.updateDraft(owner, post.id, { title: "Rain at last" }, { baseVersionId: post.versionId });
  broker.publish(owner, post.id);
  const res = await test.site.app.request("/");
  expect(await res.text()).toContain("Rain at last");
  expect(performance.now() - started).toBeLessThan(1000);
});
