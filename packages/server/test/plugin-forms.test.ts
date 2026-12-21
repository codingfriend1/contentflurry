import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSite, type Site } from "../src/index.ts";

// A question that leads to another one, the way a plugin of someone's own could do it.
const helpful = fileURLToPath(new URL("../../testing/fixtures/helpful", import.meta.url));

let site: Site;
const owner = () => site.broker.principal(ownerPrincipal);
const at = "?widget=ask&path=%2Fblog%2Fsoup";
const send = (
  route: string,
  form: Record<string, string>,
  headers: Record<string, string> = { accept: "application/json" },
) =>
  site.app.request(`/_p/helpful/${route}`, {
    method: "POST",
    headers: { origin: "http://localhost", host: "localhost", ...headers },
    body: new URLSearchParams(form),
  });

beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), "cf-forms-"));
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default { theme: "@contentflurry/theme-starter", plugins: [${JSON.stringify(helpful)}] };\n`,
  );
  const env = readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") });
  site = await createSite(dir, env, createLogger({ sink: () => {} }));
  const { permissions } = site.plugins.status("helpful").plugin.info;
  expect(permissions).toEqual([
    "insights:helped:browser:People it helped",
    "insights:why:browser:What did you like?",
  ]);
  site.broker.plugins.approve(owner(), "helpful", permissions);
  const draft = site.broker.createDraft(owner(), "posts", { title: "Soup", slug: "soup" });
  site.broker.publish(owner(), draft.id);
});
afterEach(() => site.close());

describe("a widget that answers", () => {
  it("leads from one question to the next, for that visitor only", async () => {
    const page = await (await site.app.request("/blog/soup")).text();
    expect(page).toContain(`action="/_p/helpful/answer${at.replace("&", "&amp;")}"`);
    expect(page).toContain("Did this help?");

    const first = await send(`answer${at}`, { helped: "yes" });
    const set = first.headers.get("set-cookie") ?? "";
    expect(set).toMatch(
      /^cf_voter=[\w-]{32}; Max-Age=31536000; Path=\/_p; HttpOnly; SameSite=Lax$/,
    );
    expect(first.headers.get("cache-control")).toBe("private, no-store");
    expect(await first.json()).toEqual({
      html: expect.stringContaining("What did you like?"),
      mine: true,
    });
    const cookie = set.split(";")[0] as string;
    const second = await send(
      `answer${at}`,
      { why: "clear" },
      { accept: "application/json", cookie },
    );
    expect((await second.json()).html).toBe("<p>Thank you!</p>");
    expect(second.headers.get("set-cookie")).toBeNull();

    // Back later, the browser asks for its own. Others still get the question, with the new number.
    const back = await site.app.request(`/_p/helpful${at}`, { headers: { cookie } });
    expect(await back.json()).toEqual({ html: "<p>Thank you!</p>" });
    expect((await site.app.request(`/_p/helpful${at}`)).status).toBe(404);
  });

  it("opens the answer as a page without scripts, with the next question in it", async () => {
    const html = await (await send(`answer${at}`, { helped: "yes" }, {})).text();
    expect(html).toContain("What did you like?");
    expect(html).toContain('<a href="/blog/soup">Go back</a>');
    expect(html).not.toContain("<script");
  });

  it("shows what the action says, as safe as any widget", async () => {
    const shown = await send(`show${at}`, { text: "<b>x</b>" });
    expect((await shown.json()).html).toBe("<p>You typed &lt;b&gt;x&lt;/b&gt;</p>");
    const said = await send(`hello${at}`, {});
    expect((await said.json()).html).toBe('<p role="status">Hi &lt;there&gt;</p>');
  });

  it("refuses other sites, pages that aren't live and answers that aren't offered", async () => {
    const json = { accept: "application/json" };
    const other = await send(
      `answer${at}`,
      { helped: "yes" },
      { ...json, origin: "https://x.example" },
    );
    expect(other.status).toBe(403);
    expect((await other.json()).problem).toContain("from the site itself");
    const nowhere = await send("answer?widget=ask&path=%2Fnope", { helped: "yes" });
    expect(await nowhere.json()).toEqual({ html: "", mine: false });
    expect((await send(`answer${at}`, { why: "sam@example.com" })).status).toBe(500);
    expect(site.broker.insights.forOwner(owner(), { plugin: "helpful", name: "helped" })).toEqual(
      [],
    );
    // Failing on what a visitor sent never turns the plugin off.
    expect(site.plugins.isActive("helpful")).toBe(true);
  });
});
