import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, type Principal, readEnv } from "@contentflurry/core";
import { expect, it } from "vitest";
import { createSite } from "../src/index.ts";

it("a plugin's admin page shows its charts to people who may see plugins, and to nobody else", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cf-pages-"));
  mkdirSync(join(dir, "plugins/tally"), { recursive: true });
  writeFileSync(
    join(dir, "plugins/tally/plugin.tsx"),
    `import { Chart, definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "tally", version: "1.0.0", description: "Counts posts.",
  permissions: [{ can: ["see"], tables: ["posts"] }],
  admin: {
    counts: { title: "Counts", lede: "How many posts there are.", render: async ({ req, content }) => {
      if (req.query("days") === "never") throw new Error("No such range");
      const days = Number(req.query("days")) || 30;
      return <section>
        <a href="?days=7">Last 7 days</a>
        <p>Days: {days}</p>
        <Chart.Stats><Chart.Stat label="Posts" value={await content.posts.find().count()} previous={0} /></Chart.Stats>
        <Chart.Line label="Posts a day" x={["Mon", "Tue"]} series={[{ name: "Posts", values: [1, 3] }]} />
      </section>;
    } },
  },
});`,
  );
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default { theme: "@contentflurry/theme-starter", plugins: ["./plugins/tally"] };\n`,
  );
  const s = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
  );
  const owner = s.broker.principal(ownerPrincipal);
  const link = new URL(createLoginLink(s.secret, "http://localhost"));
  const login = await s.app.request(link.pathname + link.search);
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const look = (path: string) => s.app.request(path, { headers: { cookie } });
  const path = "/admin/plugins/tally/pages/counts";

  const asks = s.plugins.status("tally").plugin.info.permissions;
  // Until it's approved, it isn't in the menu and its page doesn't run.
  expect(await (await look("/admin")).text()).not.toContain(path);
  s.broker.plugins.approve(owner, "tally", asks);
  s.broker.publish(owner, s.broker.createDraft(owner, "posts", { title: "One", slug: "one" }).id);

  expect(await (await look("/admin")).text()).toContain(`href="${path}"`);
  const page = await (await look(`${path}?days=7`)).text();
  expect(page).toContain("<h1>Counts</h1>");
  expect(page).toContain("How many posts there are.");
  expect(page).toContain("Days: 7");
  expect(page).toContain(`href="${path}?days=7"`);
  expect(page).toContain(
    '<div class="cf-stat"><span class="cf-stat-label">Posts</span><strong>1</strong>',
  );
  expect(page).toMatch(
    /<svg viewBox="0 0 640 220" role="img" aria-label="Posts a day: Posts 4 in all, Mon to Tue"/,
  );
  expect(page).toContain('<th scope="row">Tue</th><td>3</td>');
  expect((await look("/admin/plugins/tally/pages/nothing")).status).toBe(404);

  // A bad address shows what's wrong, and can't turn the plugin off however often it's opened.
  for (let i = 0; i < 12; i++) {
    const broken = await look(`${path}?days=never`);
    expect(broken.status).toBe(500);
    expect(await broken.text()).toMatch(/This page didn&#39;t work|This page didn't work/);
  }
  expect((await look(path)).status).toBe(200);
  expect(await (await s.app.request(path)).text()).not.toContain("How many posts");

  const reviewer = { id: "user:r", kind: "user", name: "R", roles: ["reviewer"] } as const;
  expect(() => s.broker.plugins.checkMayOpenPage(reviewer, "tally", "counts")).toThrow(
    /open the page/,
  );

  // Someone whose role opens these pages sees this one, until it can show how often pages are read.
  // Only the Owner and Managers may see that, so a plugin isn't a way around it.
  const opens = {
    can: ["see"],
    tables: ["plugins"],
    fields: ["all"],
    whose: "any",
    if: true,
  } as const;
  const editor = {
    id: "user:e",
    kind: "user",
    name: "E",
    roles: [],
    permissions: [opens],
  } as const;
  const manager = { id: "user:m", kind: "user", name: "M", roles: ["manager"] } as const;
  const open = (p: Principal) => () => s.broker.plugins.checkMayOpenPage(p, "tally", "counts");
  expect(open(editor)).not.toThrow();
  expect(s.broker.plugins.mayOpenPages(editor, "tally")).toBe(true);
  s.broker.plugins.approve(owner, "tally", [...asks, "readers:read"]);
  expect(open(editor)).toThrow(/open the page/);
  expect(s.broker.plugins.mayOpenPages(editor, "tally")).toBe(false);
  expect(open(manager)).not.toThrow();
  expect(open(owner)).not.toThrow();
  s.close();
});
