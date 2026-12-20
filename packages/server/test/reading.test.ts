import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createSite, type Site } from "../src/index.ts";

let site: Site;
let n = 0;
const owner = () => site.broker.principal(ownerPrincipal);
const phone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604";
const id = () => String(++n).padStart(20, "0");
const tell = async (says: object, headers: Record<string, string> = {}) => {
  const answer = await site.app.request("/_read", {
    method: "POST",
    headers: { origin: "http://localhost", host: "localhost", "user-agent": phone, ...headers },
    body: JSON.stringify({ id: id(), path: "/blog/soup", seconds: 60, depth: 100, ...says }),
  });
  // Always the same, so nobody learns whether they were counted.
  expect([answer.status, await answer.text()]).toEqual([204, ""]);
};
const counted = () => site.broker.views.summary(owner());

beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), "cf-reading-"));
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    'export default { theme: "@contentflurry/theme-starter" };\n',
  );
  const env = readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") });
  site = await createSite(dir, env, createLogger({ sink: () => {} }));
  const draft = site.broker.createDraft(owner(), "posts", {
    title: "Soup",
    slug: "soup",
    body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "A" }] }] },
  });
  site.broker.publish(owner(), draft.id);
});
afterEach(() => site.close());

it("puts the script in pages only while the owner wants it", async () => {
  const page = async (path: string) => (await site.app.request(path)).text();
  expect(await page("/blog/soup")).not.toContain("/_read");
  await tell({});
  site.broker.views.turn(owner(), true);
  expect(await page("/blog/soup")).toContain("/_read");
  expect(await page("/")).toContain("/_read");
  expect(await page("/nowhere")).not.toContain("/_read");
  expect(counted().views).toBe(0);
  site.broker.views.turn(owner(), false);
  expect(await page("/blog/soup")).not.toContain("/_read");
});

it("counts a real reader of a real page, and says where they came from", async () => {
  site.broker.views.turn(owner(), true);
  const one = id();
  await tell({ id: one, seconds: 30, depth: 20, referrer: "https://www.google.com/" });
  await tell({ id: one, seconds: 80, depth: 100, referrer: "https://elsewhere.example/" });
  await tell({ path: "/", referrer: "http://localhost/blog/soup?x=1" });
  await tell({ path: "/", referrer: "http://localhost/admin/invite/secret" });
  expect(counted()).toEqual({
    views: 3,
    reads: 1,
    leftOut: 0,
    pages: [
      { title: "Soup", url: "/blog/soup", views: 1, reads: 1 },
      { title: "/", url: "/", views: 2, reads: 0 },
    ],
  });
  const db = (site.broker as unknown as { db: { views: { all(): object[] } } }).db;
  const rows = JSON.stringify(db.views.all());
  expect(rows).toContain('"site":"Google"');
  expect(rows).toContain('"cameFrom":"/blog/soup"');
  expect(rows).not.toMatch(/secret|iPhone|elsewhere/);
});

it("leaves out robots, crowds from one place, the team, and who asks not to be followed", async () => {
  site.broker.views.turn(owner(), true);
  await tell({}, { "user-agent": "Googlebot/2.1" });
  await tell({ robot: true });
  expect(counted()).toMatchObject({ views: 0, leftOut: 2 });
  for (const headers of [{ "sec-gpc": "1" }, { dnt: "1" }, { origin: "https://evil.example" }])
    await tell({}, headers as Record<string, string>);
  const token = site.broker.sessions.start(ownerPrincipal.id);
  await tell({}, { cookie: `cf_session=${token}` });
  for (const says of [{ path: "/nowhere" }, { id: "short" }, { seconds: -1 }, { depth: "all" }])
    await tell(says);
  expect(counted()).toMatchObject({ views: 0, leftOut: 2 });
  for (let i = 0; i < 12; i++) await tell({});
  expect(counted()).toMatchObject({ views: 10, leftOut: 4 });
});

it("lets the owner start, see, stop and clear it", async () => {
  const token = site.broker.sessions.start(ownerPrincipal.id);
  const as = { cookie: `cf_session=${token}` };
  const page = async () => (await site.app.request("/admin/readers", { headers: as })).text();
  const before = await page();
  expect(before).toContain("Count readers");
  expect(before).not.toContain("most of the way to the end");
  site.broker.views.turn(owner(), true);
  expect(await page()).toContain("Nothing yet");
  await tell({});
  expect(await page()).toMatch(/Soup<\/a>.*1 read of 1 view/s);
});
