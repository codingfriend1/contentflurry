import { afterEach, beforeEach, expect, it } from "vitest";
import { type BrowserSite, browserSite, fill, type Page } from "./browser-site.ts";

// Running the site: when things go live, how it looks, and who works on it.
let s: BrowserSite;
beforeEach(async () => {
  s = await browserSite();
  await fill(s);
});
afterEach(async () => {
  const { problems } = s;
  await s.close();
  expect(problems.join("\n")).toBe("");
});

const section = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Edit sections" }).getByText(name).click();
const visit = async (path: string) => {
  const res = await fetch(s.url + path);
  return { status: res.status, text: await res.text() };
};

it("schedules a post, and cancels that", async () => {
  const page = await (await s.signedIn()).newPage();
  await page.goto("/admin/content/posts");
  await page.getByRole("link", { name: "Not ready yet" }).first().click();
  await section(page, "Publish");
  await page.getByLabel("Date and time").fill("2099-03-04T09:30");
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  await page.waitForURL(/done=scheduled/);
  await section(page, "Publish");
  await page.getByText("Scheduled. Publishes on its own").waitFor();
  const { broker } = s.site;
  expect(broker.upcoming(s.owner, 5)[0]?.at).toBe("2099-03-04T09:30:00.000Z");
  expect((await visit("/blog/not-ready")).status).toBe(404);
  await page.getByRole("button", { name: "Cancel scheduled publish" }).click();
  await page.waitForURL(/done=unscheduled/);
  expect(broker.upcoming(s.owner, 5)).toEqual([]);
});

it("reviews what Claude wrote, publishes it, and brings an older version back", async () => {
  const claude = s.site.broker.principal({ id: "agent:claude", kind: "agent", name: "Claude" });
  s.site.broker.createDraft(claude, "posts", { title: "Claude's idea", slug: "idea" });
  const page = await (await s.signedIn()).newPage();
  await page.goto("/admin");
  await page.getByRole("link", { name: "Claude's idea" }).first().click();
  await section(page, "Publish");
  await page.getByRole("button", { name: "Save and publish now" }).click();
  await expect.poll(async () => (await visit("/blog/idea")).text).toContain("Claude's idea");

  await section(page, "Write");
  await page.getByLabel("Title", { exact: true }).fill("My idea");
  await section(page, "Publish");
  await page.getByRole("button", { name: "Save and update the live page" }).click();
  await expect.poll(async () => (await visit("/blog/idea")).text).toContain("My idea");
  await section(page, "Publish");
  await page.getByRole("link", { name: "Compare with current" }).last().click();
  await page.getByText("Claude's idea").first().waitFor();
  await page.goBack();
  await section(page, "Publish");
  await page.getByRole("button", { name: "Restore as draft" }).last().click();
  await page.waitForURL(/done=restored/);
  await expect
    .poll(() => page.getByLabel("Title", { exact: true }).inputValue())
    .toBe("Claude's idea");
  expect((await visit("/blog/idea")).text).toContain("My idea");
});

it("changes the design with a preview beside it, and only visitors wait for publishing", async () => {
  const page = await (await s.signedIn()).newPage();
  await page.goto("/admin/singleton/design");
  const before = (await visit("/_theme/tokens.css")).text;
  const preview = page.frameLocator('iframe[name="design-preview"]');
  await preview.locator("body").waitFor();
  const address = () => page.locator('iframe[name="design-preview"]').getAttribute("src");
  const first = await address();
  await page.locator(".kit").nth(1).click();
  await expect.poll(address).not.toBe(first);
  await page.getByRole("button", { name: "Save draft" }).click();
  await page.waitForURL(/done=saved/);
  expect((await visit("/_theme/tokens.css")).text).toBe(before);
  await page
    .getByRole("button", { name: /publish|update the live/i })
    .first()
    .click();
  await expect.poll(async () => (await visit("/_theme/tokens.css")).text).not.toBe(before);
});

it("makes a role by saying what it opens, in words that follow along", async () => {
  const page = await (await s.signedIn()).newPage();
  await page.goto("/admin/roles");
  await page.getByRole("link", { name: "Make a role" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Tagger");
  await page.getByRole("button", { name: "Make role" }).click();
  await page.getByText("No content yet.").waitFor();
  await page.getByRole("link", { name: "Add a permission" }).click();
  await page.getByRole("link", { name: "Posts", exact: true }).click();
  await page.getByRole("checkbox", { name: /^Create/ }).uncheck();
  await page.getByLabel("Only the ones I tick").check();
  await page.getByRole("checkbox", { name: "Tags", exact: true }).check();
  await page.getByLabel("Add a condition").selectOption({ label: "Featured" });
  const words = page.locator("[data-access-preview]");
  await words
    .getByText("Write posts, only when Featured is yes, only these fields: Tags.")
    .waitFor();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page
    .getByText("Write posts, only when Featured is yes, only these fields: Tags.")
    .waitFor();
  await page.getByLabel("Look after comments").check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("link", { name: /^Tagger/ }).waitFor();
});

it("invites someone, who joins and writes but can't publish, and pauses them", async () => {
  const page = await (await s.signedIn()).newPage();
  await page.goto("/admin/people");
  await page
    .getByRole("link", { name: /Invite/ })
    .first()
    .click();
  await page.getByLabel("Who is it for?").fill("Robin");
  await page.getByRole("checkbox", { name: /^Editor/ }).uncheck();
  await page.getByRole("checkbox", { name: /^Writer/ }).check();
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  const link = await page.locator(".copy-row input").inputValue();

  const robin = await (await s.visitor()).newPage();
  await robin.goto(link);
  await robin.getByRole("button").first().click();
  await robin.waitForURL(/welcome=1/);
  await robin.goto("/admin/new/posts");
  await robin.getByLabel("Title", { exact: true }).fill("From Robin");
  await robin.getByRole("button", { name: "Save draft" }).click();
  await robin.waitForURL(/\/admin\/edit\//);
  await section(robin, "Publish");
  await robin.getByText("Your role can't publish this.").waitFor();
  expect(await robin.getByRole("button", { name: /publish now/i }).count()).toBe(0);

  await page.goto("/admin");
  await page.getByRole("link", { name: "From Robin" }).first().waitFor();
  await page.goto("/admin/people");
  await page.getByRole("link", { name: "Robin" }).first().click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Pause/ }).click();
  await page.getByText("They can't sign in.").first().waitFor();
  await robin.goto("/admin");
  await robin.getByRole("heading", { name: /Sign in/ }).waitFor();
});
