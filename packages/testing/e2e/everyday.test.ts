import { createSocket } from "node:dgram";
import { readFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { createLoginLink } from "@contentflurry/admin";
import { markdownToDoc } from "@contentflurry/text";
import type { Page } from "playwright-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type BrowserSite,
  browserSite,
  clickUntil,
  fill,
  npmPlugin,
  npmTheme,
} from "./browser-site.ts";

// What people do every day, done the way they do it: in Chrome, by what they can see and press.
let s: BrowserSite;
beforeEach(async () => {
  s = await browserSite();
});
afterEach(async () => {
  const { problems } = s;
  await s.close();
  expect(problems.join("\n")).toBe("");
});

const section = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Edit sections" }).getByText(name).click();
/** What a visitor who isn't signed in gets at an address. */
const visit = async (path: string) => {
  const res = await fetch(s.url + path);
  return { status: res.status, text: await res.text() };
};

/**
 * Playwright counts as a visitor's press wherever it looks, and a press may open another page. So an
 * interactive part gets time to try everything before anyone looks inside.
 */
const leftAlone = (page: Page) => page.waitForTimeout(1500);

/** A screenshot to look at, when asked for with CF_SHOTS=<folder>. */
const shot = async (page: Page, name: string) => {
  if (process.env.CF_SHOTS) await page.screenshot({ path: `${process.env.CF_SHOTS}/${name}.png` });
};

describe("the first visit", () => {
  it("adds a passkey, names the site, and gets back in with the passkey", async () => {
    const context = await s.visitor();
    const page = await context.newPage();
    // Chrome's own pretend fingerprint reader, so the whole passkey exchange is real.
    const device = await context.newCDPSession(page);
    await device.send("WebAuthn.enable");
    await device.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    await page.goto(`${createLoginLink(s.site.secret, s.url)}&next=/admin/welcome`);
    await page.getByRole("button", { name: "Add a passkey" }).click();
    await page.getByRole("link", { name: "No, start with an empty site" }).click();
    await page.getByLabel("Site name").fill("Fieldnotes");
    await page.getByRole("button", { name: "Finish" }).click();
    await page.getByRole("heading", { name: "You're set up" }).waitFor();
    expect((await visit("/")).text).toContain("Fieldnotes");

    await page.goto("/admin/account");
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await page.goto("/admin");
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await page.getByRole("heading", { name: "Your site" }).waitFor();
  });
});

describe("writing", () => {
  it("keeps every button in a narrow window beside the menu", async () => {
    const draft = s.site.broker.createDraft(s.owner, "posts", { title: "Beans", slug: "beans" });
    s.site.broker.publish(s.owner, draft.id);
    const page = await (await s.signedIn({ viewport: { width: 820, height: 640 } })).newPage();
    await page.goto(`/admin/edit/${draft.id}`);
    await page.getByRole("textbox", { name: "Body" }).click();
    await page.keyboard.type("Sow them in May.");
    await page.locator(".autosave-status", { hasText: "Unsaved" }).waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(820);
    await page.context().close();
  });

  it("keeps Filter and sort on the screen, wherever its button ends up", async () => {
    for (const width of [1470, 1100, 820, 390]) {
      const page = await (await s.signedIn({ viewport: { width, height: 800 } })).newPage();
      await page.goto("/admin/content/posts");
      await page.getByText("Filter and sort").click();
      const panel = await page.locator(".panel-grid").boundingBox();
      const list = await page.locator("form.toolbar").boundingBox();
      if (!panel || !list) throw new Error("The panel didn't open");
      expect(panel.x).toBeGreaterThanOrEqual(list.x - 1);
      expect(panel.x + panel.width).toBeLessThanOrEqual(list.x + list.width + 1);
      await page.context().close();
    }
  });

  it("adds a field, and fills it in on a post", async () => {
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/types");
    await page.getByRole("link", { name: "Add a field to posts" }).click();
    await page.getByLabel("Name", { exact: true }).fill("Level");
    // Only what the kind needs is asked for.
    expect(await page.getByLabel("Choices").isVisible()).toBe(false);
    await page.getByRole("radio", { name: /^Choice/ }).check();
    await page.getByLabel("Choices").fill("Easy\nHard");
    await shot(page, "field-new");
    await page.getByRole("button", { name: "Add field" }).click();
    await page.getByRole("heading", { name: "“Level” is saved" }).waitFor();
    await shot(page, "fields");
    await page.goto("/admin/new/posts");
    await page.getByLabel("Title", { exact: true }).fill("Grafting roses");
    await section(page, "Details");
    await page.getByLabel("Level").selectOption("Hard");
    await page.getByLabel("Level").scrollIntoViewIfNeeded();
    await shot(page, "field-in-editor");
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(/\/admin\/edit\//);
    await section(page, "Details");
    expect(await page.getByLabel("Level").inputValue()).toBe("hard");
    await page.goto("/admin/types/field?type=posts&name=level");
    await shot(page, "field-change");
  });

  it("makes a content type, writes one, and finds it on its list", async () => {
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/types");
    await page.getByRole("link", { name: "Add a content type" }).click();
    await page.getByLabel("What is one of them called?").fill("Recipe");
    await shot(page, "type-new");
    await page.getByRole("button", { name: "Add content type" }).click();
    await page.getByRole("heading", { name: "Recipes are ready" }).waitFor();
    await shot(page, "type-made");
    await page.getByRole("link", { name: "Write the first recipe" }).click();
    await page.getByLabel("Title", { exact: true }).fill("Plum cake");
    await section(page, "Status");
    await page.getByRole("button", { name: /^(Save and )?publish/i }).click();
    await expect.poll(async () => (await visit("/recipes/plum-cake")).status).toBe(200);
    expect((await visit("/recipes")).text).toContain("Plum cake");
    await page.goto("/recipes");
    await shot(page, "type-list");

    // Then they're called something else.
    await page.goto("/admin/types");
    await page.getByRole("link", { name: "Rename or remove recipes" }).click();
    await shot(page, "type-change");
    await page.getByLabel("What is one of them called?").fill("Dish");
    await page.getByRole("button", { name: "Rename" }).click();
    await page.getByRole("heading", { name: "They're called dishes now" }).waitFor();
    expect((await visit("/recipes/plum-cake")).status).toBe(200);
  });

  it("makes an address from the title, until someone types another or it's live", async () => {
    const page = await (await s.signedIn()).newPage();
    const address = page.getByLabel("Address");
    const title = page.getByLabel("Title", { exact: true });
    const write = async (text: string) => {
      await page.goto("/admin/new/posts");
      await title.fill(text);
    };
    await write("Compost, in spring");
    expect(await address.inputValue()).toBe("compost-in-spring");
    await page.getByRole("button", { name: "Publish", exact: true }).press("Enter");
    await page.getByText("/blog/compost-in-spring").waitFor();
    await shot(page, "publish");
    await page.getByRole("button", { name: "Publish now" }).click();
    await expect.poll(async () => (await visit("/blog/compost-in-spring")).status).toBe(200);
    // Links to it keep working when it gets another title.
    await title.fill("Compost all year");
    expect(await address.inputValue()).toBe("compost-in-spring");
    await page.getByRole("button", { name: "Update", exact: true }).click();
    await expect
      .poll(async () => (await visit("/blog/compost-in-spring")).text)
      .toContain("Compost all year");

    // The same title again gets a number, and what someone typed is theirs.
    await write("Compost in spring");
    await page
      .locator("[data-autosave]")
      .getByText(/^Saved/)
      .waitFor();
    expect(await address.inputValue()).toBe("compost-in-spring-2");
    await title.fill("Compost in fall");
    expect(await address.inputValue()).toBe("compost-in-fall");
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await page.getByRole("button", { name: "Change" }).click();
    await page.locator("#f-slug:focus").waitFor();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("My own words");
    await title.fill("Compost in winter");
    expect(await address.inputValue()).toBe("my-own-words");
    await shot(page, "write-address");
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(/done=|edit/);
    await expect.poll(() => address.inputValue()).toBe("my-own-words");
  });

  it("asks before what isn't saved is lost, and says why it wasn't", async () => {
    const page = await (await s.signedIn()).newPage();
    let asked = 0;
    page.on("dialog", (dialog) => {
      asked++;
      void dialog.accept();
    });
    await page.goto("/admin/addresses");
    await page.goto("/admin/new/posts");
    expect(asked).toBe(0);
    const cookies = await page.context().cookies();
    await page.context().clearCookies();
    await page.getByLabel("Title", { exact: true }).fill("Not lost");
    await page.locator("[data-autosave]").getByText("you're signed out").waitFor();
    await page.goto("/admin/addresses");
    expect(asked).toBe(1);
    await page.context().addCookies(cookies);
    await page.goto("/admin/addresses");
    const posts = page.getByLabel("Posts", { exact: true });
    await posts.focus();
    await page.keyboard.type("x");
    await page.goto("/admin");
    expect(asked).toBe(2);
    // Saving is what they meant to do.
    await page.goto("/admin/addresses");
    await posts.focus();
    await page.getByRole("button", { name: "Save addresses" }).click();
    await page.waitForLoadState();
    expect(asked).toBe(2);
  });

  it("keeps a draft private, publishes it, and keeps later changes back until they're published", async () => {
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/new/posts");
    await page.getByLabel("Title", { exact: true }).fill("First frost");
    await page.getByRole("textbox", { name: "Body" }).click();
    await page.keyboard.type("The garden is ");
    await page.getByRole("button", { name: "B", exact: true }).click();
    await page.keyboard.type("white");
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(/\/admin\/edit\//);
    expect((await visit("/blog/first-frost")).status).toBe(404);

    await section(page, "Status");
    await page.getByRole("button", { name: /^(Save and )?publish/i }).click();
    await expect.poll(async () => (await visit("/blog/first-frost")).status).toBe(200);
    expect((await visit("/blog/first-frost")).text).toContain("<strong>white</strong>");

    await section(page, "Write");
    await page.getByLabel("Title", { exact: true }).fill("Second frost");
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.getByText("Live, with changes").waitFor();
    expect((await visit("/blog/first-frost")).text).not.toContain("Second frost");
    await page.getByRole("link", { name: "Preview" }).click();
    await page.waitForURL(/preview/);
    await page.goBack();
    await section(page, "Status");
    await page.getByRole("button", { name: "Update the live page" }).click();
    await expect
      .poll(async () => (await visit("/blog/first-frost")).text)
      .toContain("Second frost");
  });

  it("adds a video by its address, and plays it in place", async () => {
    const page = await (await s.signedIn()).newPage();
    const asked: string[] = [];
    await page.route(/youtube/, (route) => {
      asked.push(route.request().url());
      return route.fulfill({ contentType: "text/html", body: "<title>Player</title>" });
    });
    const refused: string[] = [];
    page.on("console", (m) => /Content Security/.test(m.text()) && refused.push(m.text()));
    await page.goto("/admin/new/posts");
    await page.getByLabel("Title", { exact: true }).fill("Two films");
    await page.getByRole("textbox", { name: "Body" }).click();
    await page.keyboard.type("/video");
    await page.keyboard.press("Enter");
    const address = page.getByRole("textbox", { name: "YouTube or Vimeo address" });
    await address.fill("https://www.youtube.com/@someone");
    await address.press("Enter");
    await page.getByText("That isn't the address of a YouTube or Vimeo video").waitFor();
    await address.fill("https://www.youtube.com/shorts/abcdefghij1");
    await address.press("Enter");
    const players = page.locator(".rt-content iframe");
    await players.first().waitFor();

    // Pasted on an empty line, the address is the video.
    await page.locator(".rt-content > p").last().click();
    await page.evaluate(() => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "https://youtu.be/abcdefghij2?t=1m5s");
      const paste = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
      document.querySelector(".rt-content")?.dispatchEvent(paste);
    });
    await expect.poll(() => players.count()).toBe(2);
    // One that's never filled in isn't saved.
    await page.locator(".rt-content > p").last().click();
    await page.keyboard.type("/video");
    await page.keyboard.press("Enter");
    await address.waitFor();
    await shot(page, "video-block");
    expect(refused).toEqual([]);

    await section(page, "Status");
    await page.getByRole("button", { name: "Publish now" }).click();
    await expect.poll(async () => (await visit("/blog/two-films")).status).toBe(200);
    const { text } = await visit("/blog/two-films");
    expect(text.match(/ data-play="[^"]+"/g)).toEqual([
      ' data-play="https://www.youtube-nocookie.com/embed/abcdefghij1?autoplay=1"',
      ' data-play="https://www.youtube-nocookie.com/embed/abcdefghij2?start=65&amp;autoplay=1"',
    ]);
    expect(asked.every((url) => url.startsWith("https://www.youtube-nocookie.com/"))).toBe(true);

    // A reader's browser asks YouTube for nothing until they press play.
    const reader = await (await s.visitor()).newPage();
    const played: string[] = [];
    await reader.route(/youtube/, (route) => {
      played.push(route.request().url());
      return route.fulfill({ contentType: "text/html", body: "<title>Player</title>" });
    });
    await reader.goto("/blog/two-films");
    const film = reader.getByRole("link", { name: /Plays from YouTube/ }).first();
    await film.scrollIntoViewIfNeeded();
    await reader.waitForLoadState("networkidle");
    expect(played).toEqual([]);
    await film.focus();
    await reader.keyboard.press("Enter");
    await expect
      .poll(() => played)
      .toEqual(["https://www.youtube-nocookie.com/embed/abcdefghij1?autoplay=1"]);
    // The player takes its place, and the keyboard is in it.
    expect(await reader.evaluate(() => document.activeElement?.tagName)).toBe("IFRAME");
    expect(s.problems).toEqual([]);
  });

  it("adds a callout, a row of features, and a banner with a button", async () => {
    const page = await (await s.signedIn()).newPage();
    const keys = page.keyboard;
    const bar = (name: string) => page.getByRole("group", { name });
    await page.goto("/admin/new/posts");
    await page.getByLabel("Title", { exact: true }).fill("Open day");
    await page.getByRole("textbox", { name: "Body" }).click();

    await page.getByRole("button", { name: "+ Block" }).click();
    await page.getByRole("option", { name: /^Callout/ }).waitFor();
    await keys.type("callout");
    await keys.press("Enter");
    await keys.type("Bring boots.");
    await bar("Callout").getByRole("button", { name: "Tip" }).click();
    await page.locator(".ProseMirror-focused").waitFor();
    // Two Enters leave it, and the empty line goes with them.
    await keys.press("Enter");
    await keys.press("Enter");
    await keys.type("/features");
    await keys.press("Enter");
    // Enter goes from title to text to the next one, and out after the last.
    for (const name of ["Tours", "Cake", "Seeds"]) {
      await keys.type(name);
      await keys.press("Enter");
      await keys.type(`About ${name}.`);
      await keys.press("Enter");
      await keys.press("Enter");
    }
    await keys.type("/banner");
    await keys.press("Enter");
    await keys.type("See you there");
    await keys.press("Enter");
    await keys.type("From nine to noon.");
    await keys.press("ArrowDown");
    await keys.type("Write to us");
    const address = page.getByRole("textbox", { name: "Where the button goes" });
    await page.getByText("Visitors don't see it until it has an address.").waitFor();
    await address.fill("contact");
    await page.getByText("Start with / for a page here").waitFor();
    await address.fill("/contact");
    await address.press("Enter");
    await page.locator(".ProseMirror-focused").waitFor();
    await keys.type("!");
    await page.locator(".cf-feature").last().getByRole("heading").click();
    await bar("Row of features").getByRole("button", { name: "Add one" }).click();
    await page.locator(".ProseMirror-focused").waitFor();
    await keys.type("Mistake");
    await shot(page, "blocks-editor");
    await bar("Row of features").getByRole("button", { name: "Remove this one" }).click();

    await section(page, "Status");
    await page.getByRole("button", { name: "Publish now" }).click();
    await page.getByText("Open day").first().waitFor();
    const { text } = await visit("/blog/open-day");
    expect(text).toContain(
      '<div class="callout callout-tip" role="note"><p class="callout-label">Tip</p><p>Bring boots.</p></div>',
    );
    expect(text).toMatch(/<a class="button" href="\/contact">Write to us!<\/a>/);
    expect(
      [...text.matchAll(/<div class="feature"><h\d>(\w+)<\/h\d><p>([^<]+)/g)].map((m) => m[2]),
    ).toEqual(["About Tours.", "About Cake.", "About Seeds."]);
  });

  it("adds a block of the theme's own, which keeps its words when the theme changes", async () => {
    const page = await (await s.signedIn()).newPage();
    const keys = page.keyboard;
    const bar = page.getByRole("group", { name: /key.points/i });
    await page.goto("/admin/new/posts");
    await page.getByLabel("Title", { exact: true }).fill("Soil");
    await page.getByRole("textbox", { name: "Body" }).click();
    await keys.type("/key");
    await keys.press("Enter");
    await keys.type("In short");
    await keys.press("ArrowDown");
    await keys.type("Feed it");
    await bar.getByText("From your theme. Preview shows how it looks.").waitFor();
    await shot(page, "theme-block-editor");
    await section(page, "Status");
    await page.getByRole("button", { name: "Publish now" }).click();
    await page.getByText("Soil").first().waitFor();
    expect((await visit("/blog/soil")).text).toContain(
      '<aside class="key-points"><h2>In short</h2><ul><li><p>Feed it</p></li></ul></aside>',
    );

    if (process.env.CF_SHOTS) {
      await page.goto("/blog/soil");
      await shot(page, "theme-block");
    }
    await s.site.themes.switchTo(s.owner, "starter");
    expect((await visit("/blog/soil")).text).toContain(
      '<div class="block block-key-points"><h2>In short</h2><ul><li><p>Feed it</p></li></ul></div>',
    );
    const { id } = s.site.broker.find(s.owner, "posts", { query: { slug: "soil" } })[0] ?? {};
    await page.goto(`/admin/edit/${id}`);
    await page.locator(".cf-theme-block").getByText("Feed it").click();
    await bar.getByText("Your theme doesn't have this block").waitFor();
  });

  it("puts a contact form in the text, and says when its plugin is off", async () => {
    const { site, owner } = s;
    await site.pluginVersions.add(owner, "contact", ["people:email:owner"]);
    const page = await (await s.signedIn()).newPage();
    const keys = page.keyboard;
    await page.goto("/admin/new/posts");
    await page.getByLabel("Title", { exact: true }).fill("Letters");
    await page.getByRole("textbox", { name: "Body" }).click();
    await keys.type("Want more?");
    await keys.press("Enter");
    await keys.type("/contact");
    await page.getByRole("option", { name: /^Contact/ }).waitFor();
    await keys.press("Enter");
    await keys.type("The end.");
    await keys.press("Enter");
    // It shows once on a page, so it isn't offered again.
    await keys.type("/contact");
    expect(await page.getByRole("option").count()).toBe(0);
    for (let i = 0; i < 9; i++) await keys.press("Backspace");
    await page.locator(".cf-plugin").click();
    await page.getByRole("group", { name: /^Contact/ }).waitFor();
    await shot(page, "plugin-in-text");
    await section(page, "Status");
    await page.getByRole("button", { name: "Publish now" }).click();
    await expect
      .poll(async () => (await visit("/blog/letters")).text)
      .toMatch(/Want more\?<\/p><div class="cf-piece">.*<\/section><\/div><p>The end\./s);

    site.broker.plugins.turnOff(owner, "contact");
    expect((await visit("/blog/letters")).text).not.toContain("cf-piece");
    const post = site.broker.bySlug(owner, "posts", "letters");
    await page.goto(`/admin/edit/${post?.id}`);
    await page.getByText("Visitors see nothing here, because this plugin isn't on.").waitFor();
    await page.locator(".cf-plugin").click();
    await page.getByRole("button", { name: "Remove it" }).click();
    await page.locator(".cf-plugin").waitFor({ state: "detached" });
  });

  it("works with only a keyboard: find a post and change its title", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin");
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("garlic");
    await page.getByRole("option", { name: /garlic/, selected: true }).waitFor();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/admin\/edit\//);
    /** Press Tab until `label` has the focus, as someone without a mouse would. */
    const tabTo = async (label: string) => {
      for (let i = 0; i < 80; i++) {
        await page.keyboard.press("Tab");
        const at = await page.evaluate(() => {
          const el = document.activeElement as HTMLInputElement | null;
          return (el?.labels?.[0]?.textContent ?? el?.textContent ?? "").trim();
        });
        if (at.startsWith(label)) return;
      }
      throw new Error(`Tab never reached ${label}`);
    };
    await tabTo("Title");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("All about garlic");
    // Saving has a shortcut, so nobody has to go back through the page.
    await page.keyboard.press("ControlOrMeta+s");
    await expect
      .poll(() => s.site.broker.find(s.owner, "posts", { drafts: true }).map((p) => p.data.title))
      .toContain("All about garlic");
  });
});

const demoImage = (name: string) =>
  fileURLToPath(new URL(`../../../examples/demo/images/${name}.webp`, import.meta.url));

const asFile = (name: string) => ({
  name: `${name}.webp`,
  mimeType: "image/webp",
  buffer: readFileSync(demoImage(name)),
});

describe("pictures", () => {
  it("adds several at once, describes them beside the wall, and keeps the ones it can", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/media");
    await page
      .getByLabel("Add files")
      .setInputFiles([
        asFile("autumn-valley"),
        asFile("garden-rows"),
        asFile("rainy-forest"),
        { name: "notes.png", mimeType: "image/png", buffer: Buffer.from("not a picture") },
      ]);
    // The one that isn't a picture says why, and the others still arrive.
    await page.getByRole("listitem").filter({ hasText: "notes.png" }).getByText(/PNG/).waitFor();
    const details = page.getByRole("complementary", { name: "Details" });
    await details.getByLabel("Description").waitFor();
    await shot(page, "library-after-upload");
    await page.getByRole("button", { name: "Dismiss notes.png" }).click();

    // Two at once into a folder, then out of the library. The one on a page stays.
    const used = s.site.broker.images.find(s.owner, { search: "rainy-forest" })[0];
    s.site.broker.createDraft(s.owner, "posts", { title: "Rows", slug: "rows", cover: used?.id });
    const other = await (await s.signedIn()).newPage();
    await other.goto("/admin/media");
    for (const name of ["rainy-forest.webp", "autumn-valley.webp"])
      await other.getByRole("checkbox", { name: `Choose ${name}` }).check();
    await other.getByText("2 files chosen").waitFor();
    await shot(other, "library-picked");
    await other.getByPlaceholder("Folder or tag, such as Food").fill("Landscapes");
    await other.keyboard.press("Enter");
    await other.getByRole("link", { name: "Landscapes 2" }).click();
    await other.getByText("Rename this folder").waitFor();
    await shot(other, "library-folder");
    // A tag from the details beside the pictures, then one for several.
    await other.getByRole("link", { name: /autumn-valley/ }).click();
    await other.getByLabel("Tags").fill("Autumn, Hills");
    await other.getByRole("button", { name: "Save", exact: true }).click();
    await other.getByRole("navigation", { name: "Tags" }).getByText("Hills").waitFor();
    await shot(other, "library-tags");
    await other.getByRole("checkbox", { name: "Choose rainy-forest.webp" }).check();
    await other.getByPlaceholder("Folder or tag, such as Food").fill("Wet");
    await other.getByRole("button", { name: "Add tag" }).click();
    await other.getByText("Tag added").waitFor();
    await other.getByRole("link", { name: "Wet" }).click();
    await other.getByText("1 file", { exact: true }).waitFor();
    await shot(other, "library-tag-chosen");
    await other.getByRole("link", { name: "Wet" }).click();
    await other.getByText("2 files", { exact: true }).waitFor();
    for (const box of await other.getByRole("checkbox", { name: /^Choose / }).all())
      await box.check();
    await other.getByRole("button", { name: "Delete" }).click();
    await other.getByRole("heading", { name: "1 file stayed" }).waitFor();
    await shot(other, "library-stayed");
    await other.close();

    // The part that stays in view, chosen by clicking it.
    const pad = details.locator("[data-focus-pad]");
    const size = await pad.boundingBox();
    await pad.click({ position: { x: (size?.width ?? 0) * 0.9, y: (size?.height ?? 0) * 0.2 } });
    expect(await details.getByLabel("Left to right").inputValue()).toBe("90");
    await pad.scrollIntoViewIfNeeded();
    await shot(page, "library-focus");

    // Typing, then the next picture, without leaving the page.
    const first = await details.getByRole("heading").first().textContent();
    await details.getByLabel("Description").fill("Hills in the morning");
    await page.keyboard.press("Tab");
    await details.getByRole("button", { name: "Save and next" }).click();
    await expect.poll(() => details.getByRole("heading").first().textContent()).not.toBe(first);
    expect(s.site.broker.images.find(s.owner, { search: "Hills in the morning" })[0]).toMatchObject(
      { filename: first, focus: { x: 90, y: 20 } },
    );

    // Moving on while a save is still on its way waits for it, and doesn't ask.
    await page.route("**/admin/media/*", async (route) => {
      if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 300));
      await route.continue();
    });
    const second = await details.getByRole("heading").first().textContent();
    await details.getByLabel("Description").fill("A field in rows");
    await details.getByRole("button", { name: "Save", exact: true }).click();
    await details.getByRole("button", { name: "Previous" }).click();
    await expect
      .poll(() => details.getByRole("heading").first().textContent(), { timeout: 5000 })
      .not.toBe(second);
    expect(await page.getByRole("dialog").count()).toBe(0);

    // Text copied from Word brings a picture of itself along. It's the text that's pasted.
    const before = s.site.broker.images.count(s.owner);
    const took = await details.getByLabel("Description").evaluate((box) => {
      const data = new DataTransfer();
      data.setData("text/plain", "Some words");
      data.items.add(new File(["x"], "image.png", { type: "image/png" }));
      const paste = new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      });
      box.dispatchEvent(paste);
      return paste.defaultPrevented;
    });
    expect(took).toBe(false);
    expect(s.site.broker.images.count(s.owner)).toBe(before);

    // Changes can be thrown away, but only by saying so.
    await details.getByLabel("Description").fill("Never mind");
    await details.getByRole("button", { name: "Close details" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    expect(await details.getByLabel("Description").inputValue()).toBe("Never mind");
    await details.getByRole("button", { name: "Close details" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Don't save" }).click();
    await details.waitFor({ state: "hidden" });
    expect(s.site.broker.images.count(s.owner, { search: "Never mind" })).toBe(0);
    await page.locator("a.tile").first().click();

    // Words you haven't saved are never dropped without asking.
    await details.getByLabel("Description").fill("Half a thought");
    await details.getByRole("button", { name: "Close details" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
    await details.waitFor({ state: "hidden" });
    expect(s.site.broker.images.count(s.owner, { search: "Half a thought" })).toBe(1);

    // With the keyboard: open one, arrow to the next, and Escape back to the wall.
    await page.locator("a.tile").first().focus();
    await page.keyboard.press("Enter");
    await details.getByRole("button", { name: "Previous" }).waitFor();
    const one = await details.getByRole("heading").first().textContent();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => details.getByRole("heading").first().textContent()).not.toBe(one);
    await shot(page, "library-details");
    await page.keyboard.press("Escape");
    await details.waitFor({ state: "hidden" });
    await shot(page, "library-wall");
  });

  it("picks a cover and adds a picture to the text from the same library", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/new/posts");
    await page.getByLabel("Title").first().fill("A walk");
    await page.locator(".rt-content").first().click();
    await page.getByRole("button", { name: "Image", exact: true }).click();
    const chooser = page.getByRole("dialog", { name: "Choose an image" });
    // Uploaded from here, it goes straight in.
    await chooser.getByLabel("Add images").setInputFiles(demoImage("winter-hills"));
    await page.locator(".rt-content img").waitFor();

    await section(page, "Details");
    await page.getByRole("button", { name: "Choose image" }).first().click();
    await chooser.locator("a.tile").first().waitFor();
    await shot(page, "chooser");
    await chooser.getByLabel("Search images").fill("winter");
    await chooser.locator("a.tile").first().click();
    await page.locator(".media-current").getByText("winter-hills.webp").waitFor();
    await expect
      .poll(
        () => {
          const post = s.site.broker
            .find(s.owner, "posts", { drafts: true })
            .find((p) => p.data.title === "A walk");
          return Boolean(post?.data.cover) && JSON.stringify(post?.data).includes("/media/");
        },
        { timeout: 10_000 },
      )
      .toBe(true);
  });

  it("links words to a PDF from the same library, and shows it as a file", async () => {
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/new/posts");
    await page.getByLabel("Title", { exact: true }).fill("Notes to print");
    await page.getByRole("textbox", { name: "Body" }).click();
    await page.getByRole("button", { name: "PDF", exact: true }).click();
    const pdf = { name: "Harvest Notes.pdf", mimeType: "application/pdf" };
    await page
      .getByRole("dialog", { name: "Choose a PDF" })
      .getByLabel("Add PDFs")
      .setInputFiles({ ...pdf, buffer: Buffer.from("%PDF-1.4\n%%EOF") });
    const link = page.locator(".rt-content a", { hasText: "harvest-notes.pdf" });
    expect(await link.getAttribute("href")).toMatch(/^\/media\/[^/]+\/harvest-notes\.pdf$/);
    await shot(page, "pdf-link");

    // A picture field offers no PDF, and the library shows one without a picture.
    await section(page, "Details");
    await page.getByRole("button", { name: "Choose image" }).first().click();
    const chooser = page.getByRole("dialog", { name: "Choose an image" });
    await chooser.locator(".chooser-body h2").first().waitFor();
    expect(await chooser.getByText("harvest-notes.pdf").count()).toBe(0);
    await page.goto("/admin/media");
    await page.locator("a.tile .sheet", { hasText: "harvest-notes.pdf" }).click();
    const details = page.getByRole("complementary", { name: "Details" });
    await details.getByLabel("Title").fill("Harvest notes");
    await details.getByRole("button", { name: "Save", exact: true }).click();
    await page.locator("a.tile .sheet", { hasText: "Harvest notes" }).waitFor();
    await shot(page, "library-pdf");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/admin/media");
    await shot(page, "library-pdf-phone");
  });

  it("puts a picture beside the text, smaller, and keeps it when it's cut and pasted", async () => {
    const page = await (await s.signedIn()).newPage();
    const keys = page.keyboard;
    const words = "The path goes up through the trees and over the hill to the sea. ".repeat(12);
    await page.goto("/admin/new/posts");
    await page.getByLabel("Title", { exact: true }).fill("Over the hill");
    await page.getByRole("textbox", { name: "Body" }).click();
    await page.getByRole("button", { name: "Image", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Choose an image" })
      .getByLabel("Add images")
      .setInputFiles(demoImage("winter-hills"));
    const image = page.locator(".rt-content .cf-image");
    const bar = page.getByRole("group", { name: "Image", exact: true });
    const choose = (name: string) => bar.getByRole("button", { name, exact: true });
    await image.waitFor();
    await page.locator(".ProseMirror-focused").waitFor();
    await keys.insertText(words);
    // Added again from the middle of the words, it goes before them instead of cutting them in two.
    await image.click();
    await choose("Remove image").click();
    await page.locator(".rt-content p").first().click();
    await page.getByRole("button", { name: "Image", exact: true }).click();
    await page.getByRole("dialog").locator("a.tile").first().click();
    await image.waitFor();
    expect(
      await page.locator(".rt-content > *").evaluateAll((all) => all.map((e) => e.textContent)),
    ).toEqual(["", words]);
    await image.click();
    expect(await choose("Full width").getAttribute("aria-pressed")).toBe("true");
    await choose("Right").click();
    // Beside text it can't be the full width, so it starts at half.
    expect(await choose("Medium").getAttribute("aria-pressed")).toBe("true");
    await choose("Small").click();
    expect(await image.getAttribute("data-align")).toBe("right");
    await shot(page, "image-beside-text");
    await page.locator(".ProseMirror-focused").waitFor();

    // Sent by hand, so the clipboard of whoever runs this stays theirs.
    await page.evaluate(() => {
      const text = document.querySelector(".rt-content");
      const clipboardData = new DataTransfer();
      const send = (type: string) =>
        text?.dispatchEvent(
          new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true }),
        );
      send("cut");
      if (document.querySelector(".rt-content .cf-image")) throw new Error("It wasn't cut.");
      send("paste");
    });
    await image.waitFor();

    await section(page, "Status");
    await page.getByRole("button", { name: "Publish now" }).click();
    await page.getByText("Over the hill").first().waitFor();
    const { text } = await visit("/blog/over-the-hill");
    expect(text).toMatch(/<figure class="image-right image-small"><img src="\/media\//);

    await page.goto("/blog/over-the-hill");
    const places = () =>
      page.evaluate(() => {
        const at = (css: string) => document.querySelector(css)?.getBoundingClientRect().toJSON();
        return { body: at(".rich-text"), image: at(".rich-text figure"), text: at(".rich-text p") };
      });
    const wide = await places();
    expect(wide.image.width / wide.body.width).toBeCloseTo(0.3, 1);
    expect(wide.image.right).toBeCloseTo(wide.body.right, 0);
    expect(wide.image.top).toBeLessThan(wide.text.bottom);
    await shot(page, "image-beside-text-live");
    await page.setViewportSize({ width: 390, height: 844 });
    const phone = await places();
    const overlap = phone.image.top < phone.text.bottom && phone.text.top < phone.image.bottom;
    expect(overlap).toBe(false);
  });
});

describe("what plugins do by themselves", () => {
  it("shows what one couldn't finish, and tries it again", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin");
    await page.getByText("The digest plugin couldn't finish something").waitFor();
    await page.goto("/admin/plugins");
    const card = page.locator("#plugin-digest");
    await card.getByText(/Runs next:/).waitFor();
    await card.scrollIntoViewIfNeeded();
    await shot(page, "plugin-jobs");
    await card.getByRole("button", { name: /Try again/ }).click();
    await page.getByText("Trying again now").waitFor();
    await s.site.runPluginJobs?.();
    await page.reload();
    expect(await card.getByText("couldn't finish").count()).toBe(0);
  });
});

describe("a plugin that contacts other services", () => {
  it("says where, takes the owner's key, and lists what it asked", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin");
    await page.getByText("digest needs a key for api.sender.example.").waitFor();
    await page.goto("/admin/plugins");
    const card = page.locator("#plugin-digest");
    await card.getByText("What it may do").click();
    await card.getByText(/^Contact api\.sender\.example\./).waitFor();
    await card.scrollIntoViewIfNeeded();
    await shot(page, "plugin-services-ask");
    await card.getByRole("link", { name: "Add it" }).click();
    await page.getByLabel("API key").fill("not-a-real-key");
    await page.getByRole("button", { name: "Save api.sender.example" }).click();
    await page.getByText("It still needs the address of its chat service.").waitFor();
    await page.getByLabel("Address").fill("localhost");
    await page.getByRole("button", { name: "Save chat" }).click();
    await page.getByText(/has to be one like api\.example\.com/).waitFor();
    await page.getByLabel("Address").fill("https://chat.example/hooks");
    await page.getByRole("button", { name: "Save chat" }).click();
    await page.getByText("digest has what it needs").waitFor();
    expect(await page.content()).not.toContain("not-a-real-key");
    await s.site.plugins.call("digest", "schedules/morning", {});
    await page.reload();
    await page.getByText("POST api.sender.example").waitFor();
    await page.getByText("Worked (200)").waitFor();
    await shot(page, "plugin-services");
  });
});

describe("a plugin that warns before publishing", () => {
  it("says why beside the draft and when publishing, and the owner can publish anyway", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    const { broker } = s.site;
    const { id } = broker.createDraft(s.owner, "posts", { title: "Unready", slug: "unready" });
    await page.goto(`/admin/edit/${id}`);
    expect(await page.getByText("Give it a better title.").count()).toBe(1);
    await section(page, "Status");
    await shot(page, "plugin-check");
    await page.getByRole("button", { name: "Publish now" }).click();
    await page.getByRole("heading", { name: "“Unready” isn't published yet" }).waitFor();
    await shot(page, "plugin-stop");
    await clickUntil(page, page.getByRole("button", { name: "Publish anyway" }), /done=published/);
    expect((await visit("/blog/unready")).status).toBe(200);
  });
});

describe("rules before publishing", () => {
  it("are chosen in Settings, shown beside the draft, and can't be skipped", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/rules");
    const pages = page.locator("section.card", {
      has: page.getByRole("heading", { name: "Pages" }),
    });
    await pages.getByLabel("There must be a summary.").selectOption("stop");
    await shot(page, "rules");
    await page.getByRole("button", { name: "Save rules" }).click();
    await page.getByText("Saved. This counts").waitFor();
    expect(await pages.getByLabel("There must be a summary.").inputValue()).toBe("stop");

    const { broker } = s.site;
    const { id } = broker.createDraft(s.owner, "pages", { title: "Bare", slug: "bare" });
    await page.goto(`/admin/edit/${id}`);
    await section(page, "Status");
    await page.getByText("Fix before publishing").waitFor();
    await shot(page, "rules-draft");
    await page.getByRole("button", { name: "Publish now" }).click();
    await page.getByRole("heading", { name: "“Bare” isn't published yet" }).waitFor();
    await shot(page, "rules-stop");
    expect(await page.getByRole("button", { name: "Publish anyway" }).count()).toBe(0);
    await page.getByRole("link", { name: "Change what's asked for" }).click();
    await pages.getByLabel("There must be a summary.").selectOption("warn");
    await page.getByRole("button", { name: "Save rules" }).click();
    await page.getByText("Saved. This counts").waitFor();
    await page.goto(`/admin/edit/${id}`);
    await section(page, "Status");
    await page.getByText("Look at this first").waitFor();
    await page.getByRole("button", { name: "Publish now" }).click();
    await clickUntil(page, page.getByRole("button", { name: "Publish anyway" }), /done=published/);
    broker.rules.set(s.owner, { "ready:pages:summary": "off" });
  });
});

describe("a rule put together by hand", () => {
  it("is built in plain words, stops publishing, and can be turned off and deleted", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/rules");
    await page.getByRole("link", { name: "Make a rule for pages" }).click();
    await page.getByLabel("Add something it must have").selectOption("Title");
    await page.getByLabel("Title", { exact: true }).first().selectOption("shorter");
    await page.getByRole("button", { name: "Save rule" }).click();
    await page.getByRole("heading", { name: "This rule isn't saved yet" }).waitFor();
    await page.getByLabel("Title: value").first().fill("5");
    await page.getByLabel("Add a condition").selectOption("Excerpt");
    await page.getByText("When “Excerpt” is").or(page.getByText("when “Excerpt” is")).waitFor();
    await shot(page, "own-rule");
    await page.getByRole("button", { name: "Save rule" }).click();
    const said = "When “Excerpt” is filled in, “Title” must be shorter than 5 letters.";
    await page.getByText(said).waitFor();
    await shot(page, "own-rules");

    const { broker } = s.site;
    const data = { title: "Too long", slug: "too-long", excerpt: "Hi" };
    const { id } = broker.createDraft(s.owner, "pages", data);
    expect(() => broker.publish(s.owner, id)).toThrow(/shorter than 5 letters/);
    await page.getByLabel(said, { exact: true }).selectOption("off");
    await page.getByRole("button", { name: "Save rules" }).click();
    await page.getByText("Saved. This counts").waitFor();
    broker.publish(s.owner, id);
    await page.getByRole("link", { name: `Change: ${said}` }).click();
    await page.getByRole("button", { name: "Delete rule" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await page.getByText(said).waitFor({ state: "detached" });
  });
});

describe("moving in from WordPress", () => {
  it("asks who wrote the old site's posts, and names them on the page", async () => {
    const item = (id: number, by: string, title: string) =>
      `<item><title>${title}</title><link>https://old.invalid/blog/${title.toLowerCase()}/</link><dc:creator>${by}</dc:creator><content:encoded>Text</content:encoded><wp:post_id>${id}</wp:post_id><wp:post_name>${title.toLowerCase()}</wp:post_name><wp:post_date_gmt>2024-03-0${id} 10:00:00</wp:post_date_gmt><wp:status>publish</wp:status><wp:post_type>post</wp:post_type></item>`;
    const person = (id: number, login: string, name: string) =>
      `<wp:author><wp:author_id>${id}</wp:author_id><wp:author_login>${login}</wp:author_login><wp:author_display_name>${name}</wp:author_display_name></wp:author>`;
    const xml = `<?xml version="1.0"?><rss xmlns:wp="http://wordpress.org/export/1.2/"><channel><title>Old</title><wp:base_blog_url>https://old.invalid</wp:base_blog_url>${person(4, "ann", "Ann Lee")}${person(5, "ben", "Ben")}${item(1, "ann", "Soup")}${item(2, "ann", "Bread")}${item(3, "ben", "Tea")}</channel></rss>`;
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/import");
    await page
      .getByLabel("Export file, ending in .xml")
      .setInputFiles({ name: "old.xml", mimeType: "text/xml", buffer: Buffer.from(xml) });
    await page.getByRole("button", { name: "Import the file" }).click();
    await page.getByRole("heading", { name: "Who wrote these?" }).waitFor();
    await shot(page, "who-wrote");
    await page.getByLabel("Ben").selectOption("Me");
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await page.getByRole("heading", { name: "Imported Old" }).waitFor();
    expect((await visit("/blog/soup")).text).toContain("By Ann Lee");
    expect((await visit("/blog/tea")).text).toContain("By Owner");
    await page.goto("/admin/staff");
    await page.getByRole("link", { name: "Ann Lee" }).click();
    await page.getByText("Not signed in anywhere").waitFor();
    await shot(page, "new-person");
  });
});

describe("custom fields from WordPress", () => {
  it("asks where each goes, and fills them in", async () => {
    const meta = (key: string, value: string) =>
      `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value>${value}</wp:meta_value></wp:postmeta>`;
    const xml = `<?xml version="1.0"?><rss xmlns:wp="http://wordpress.org/export/1.2/"><channel><title>Old</title><wp:base_blog_url>https://old.invalid</wp:base_blog_url><item><title>Pie</title><link>https://old.invalid/blog/pie/</link><content:encoded>Text</content:encoded><wp:post_id>1</wp:post_id><wp:post_name>pie</wp:post_name><wp:status>draft</wp:status><wp:post_type>post</wp:post_type>${meta("summary", "Sweet and quick")}${meta("baking_minutes", "40")}${meta("post_views_count", "9")}<category domain="course" nicename="dessert">Dessert</category></item><item><title>Emma</title><link>https://old.invalid/library/emma/</link><content:encoded>Clever</content:encoded><wp:post_id>2</wp:post_id><wp:post_name>emma</wp:post_name><wp:status>publish</wp:status><wp:post_type>books</wp:post_type>${meta("page_count", "474")}</item></channel></rss>`;
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/import");
    await page
      .getByLabel("Export file, ending in .xml")
      .setInputFiles({ name: "old.xml", mimeType: "text/xml", buffer: Buffer.from(xml) });
    await page.getByRole("button", { name: "Import the file" }).click();
    await page.getByRole("heading", { name: "What else did you write there?" }).waitFor();
    await page.getByLabel("What is one of them called?").fill("Post");
    await page.getByLabel("Books").selectOption("Leave them behind");
    expect(await page.getByLabel("What is one of them called?").isVisible()).toBe(false);
    await page.getByLabel("Books").selectOption("A new content type");
    await page.getByLabel("What is one of them called?").fill("Settings");
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByText("is already the name of a part of the site").waitFor();
    await page.getByLabel("What is one of them called?").fill("Book");
    await shot(page, "import-types");
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("heading", { name: "Where do your custom fields go?" }).waitFor();
    await page.getByLabel("Summary").selectOption("Excerpt");
    expect(await page.getByLabel("Baking minutes").inputValue()).toBe("new:number");
    // What a plugin sorted by becomes a list of its own, as it was there.
    expect(await page.getByLabel("Course").inputValue()).toBe("link");
    const one = page.getByLabel("What is one of them called?");
    expect(await one.inputValue()).toBe("Course");
    await page.getByLabel("Course").selectOption("new:choice");
    expect(await one.isVisible()).toBe(false);
    await page.getByLabel("Course").selectOption("link");
    await page.getByText("1 more that looks like a plugin's own notes").click();
    expect(await page.getByLabel("Post views count").inputValue()).toBe("");
    await shot(page, "import-fields");
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await page.getByRole("heading", { name: "Imported Old" }).waitFor();
    const { broker } = s.site;
    const pie = broker.find(s.owner, "posts", { query: { slug: "pie" }, drafts: true })[0];
    expect(pie?.data).toMatchObject({ excerpt: "Sweet and quick", baking_minutes: 40 });
    broker.fields.remove(s.owner, "posts", "baking_minutes");
    const dessert = broker.find(s.owner, "courses", {})[0];
    expect(dessert?.data.title).toBe("Dessert");
    expect(pie?.data.course).toEqual([dessert?.id]);
    const emma = broker.find(s.owner, "books", {})[0];
    expect(emma?.data).toMatchObject({ title: "Emma", page_count: 474 });
    expect((await visit("/library/emma")).text).toContain("Clever");
  });
});

describe("a richer rule", () => {
  it("measures, looks at the parent page, and takes either", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/rules/one?type=pages");
    const add = page.getByLabel("Add something it must have");
    await add.selectOption("Excerpt");
    await page.getByLabel("Excerpt", { exact: true }).first().selectOption("longer");
    await page.getByLabel("Excerpt: value").first().fill("2");
    await add.selectOption("Parent: Excerpt");
    await page.getByLabel("One of these is enough").check();
    const said =
      "“Excerpt” must be longer than 2 letters or “Parent”'s “Excerpt” must be filled in.";
    await page.getByText(said).waitFor();
    await shot(page, "richer-rule");
    await page.getByRole("button", { name: "Save rule" }).click();
    await page.getByRole("link", { name: `Change: ${said}` }).click();
    expect(await page.getByLabel("Excerpt: value").first().inputValue()).toBe("2");
    expect(await page.getByLabel("One of these is enough").isChecked()).toBe(true);
    const { broker } = s.site;
    for (const r of broker.rules.find(s.owner))
      if (!r.ready && r.level === "stop") broker.rules.remove(s.owner, r.id);
  });
});

describe("rules a plugin suggests", () => {
  it("are offered, turned on, filled in or turned down", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin");
    await page.getByText("2 rules for publishing are suggested.").waitFor();
    await page.goto("/admin/rules");
    await shot(page, "rule-ideas");
    await page.getByRole("button", { name: /^Turn on: Pages: “Title” must be shorter/ }).click();
    expect(await page.getByLabel(/^“Title” must be shorter/).inputValue()).toBe("stop");
    await page.getByRole("link", { name: /^Fill in: Posts: “Categories”/ }).click();
    await page.getByRole("heading", { name: "A rule for posts" }).waitFor();
    await page.goBack();
    await page.getByRole("button", { name: /^No thanks: Posts: “Categories”/ }).click();
    await page.getByText("It doesn't count: “Categories” needs a value.").waitFor();
    const { broker } = s.site;
    for (const r of broker.rules.find(s.owner))
      if (r.level === "stop") broker.rules.set(s.owner, { [r.id]: "off" });
  });
});

describe("replacing and deleting a picture", () => {
  it("swaps it on a live page, removes it everywhere, and brings it back from the trash", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    const { broker } = s.site;
    const [first] = broker.images.find(s.owner);
    const open = async (id = "") => {
      await page.goto("/admin/media");
      await page.locator(`a.tile[href="/admin/media/${id}"]`).click();
      await page.getByRole("link", { name: "Replace or delete" }).click();
    };
    await open(first?.id);
    await page.getByRole("button", { name: "Choose image" }).click();
    await page
      .getByRole("dialog")
      .getByLabel("Add images")
      .setInputFiles(demoImage("winter-hills"));
    await page.locator(".media-current").getByText("winter-hills.webp").waitFor();
    await shot(page, "image-change");
    await page.getByRole("button", { name: "Replace everywhere" }).click();
    await page.getByText("Replaced everywhere").waitFor();
    const second = broker.images.find(s.owner)[0];
    expect(second?.filename).toBe("winter-hills.webp");
    const live = await visit("/blog/planting-garlic");
    expect(live.text).toContain(second?.id);
    expect(live.text).not.toContain(first?.id);
    // The changes nobody has published yet still aren't.
    expect(live.text).not.toContain("in the fall</h1>");
    expect((await visit(first?.url ?? "")).status).toBe(404);

    await open(second?.id);
    await page.getByRole("button", { name: "Remove everywhere and delete" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Remove/ })
      .click();
    await page.getByText("Your pictures and PDFs go here").waitFor();
    expect((await visit("/blog/planting-garlic")).text).not.toContain(second?.id);

    await page.goto("/admin/trash");
    await shot(page, "image-trash");
    await page.getByRole("button", { name: "Restore winter-hills.webp" }).click();
    await page.getByRole("heading", { name: "winter-hills.webp" }).waitFor();
    expect(broker.images.count(s.owner)).toBe(1);
  });
});

describe("looking after the site", () => {
  it("brings a post back from the trash, adds an image, and restores a backup", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/trash");
    await page.getByRole("button", { name: "Restore Old idea" }).click();
    await page.goto("/admin/content/posts");
    await page.getByRole("link", { name: "Old idea" }).first().waitFor();

    await page.goto("/admin/media");
    // Choosing a file uploads it straight away, with no second button.
    await page
      .getByLabel("Add files")
      .setInputFiles(
        fileURLToPath(new URL("../../../examples/demo/images/bread-dawn.webp", import.meta.url)),
      );
    await page.getByText("bread-dawn.webp").first().waitFor();

    await page.goto("/admin/backups");
    await page.getByRole("button", { name: "Back up now" }).click();
    await page.getByRole("listitem").filter({ hasText: "Made by you" }).nth(1).waitFor();
    const { id } = s.site.broker.find(s.owner, "posts")[0] ?? { id: "" };
    s.site.broker.trash.put(s.owner, id);
    expect((await visit("/blog/planting-garlic")).status).toBe(404);
    await page
      .getByRole("listitem")
      .filter({ hasText: "Made by you" })
      .first()
      .getByRole("button", { name: "Restore" })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Restore|Replace/ })
      .click();
    await page.waitForURL(/\/admin\/backups\/restored/);
    expect((await visit("/blog/planting-garlic")).status).toBe(200);
  });
});

describe("quick edit", () => {
  it("changes a post's title and categories in the list, with the keyboard", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/content/posts");
    const row = page.getByRole("row").filter({ hasText: "Loop" });
    await row.getByRole("link", { name: /Quick edit/ }).focus();
    await page.keyboard.press("Enter");
    const title = page.getByRole("textbox", { name: "Title" });
    await title.waitFor();
    expect(await title.evaluate((e) => e === document.activeElement)).toBe(true);
    await shot(page, "quick-edit");
    await page.setViewportSize({ width: 390, height: 800 });
    await shot(page, "quick-edit-phone");
    await title.fill("Loop again");
    await page.keyboard.press("Enter");
    await page.getByRole("link", { name: "Loop again", exact: true }).waitFor();
    expect((await visit("/blog/loop")).text).toContain("Loop again");
    await shot(page, "quick-edit-done");
  });
});

describe("saved views", () => {
  it("keeps the filter that's open, and opens it again", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/content/posts");
    await page.getByLabel("Sort").selectOption("title");
    await page.getByText("Save this view").click();
    await page.getByLabel("Name").fill("By title");
    await page.getByRole("button", { name: "Save view" }).click();
    await page.getByText("View saved").waitFor();
    await shot(page, "saved-view");
    await page.goto("/admin/content/posts");
    await page.getByRole("link", { name: "By title" }).click();
    await page.getByRole("button", { name: "Remove this view" }).click();
    await page.getByText("View removed").waitFor();
    expect(await page.getByRole("link", { name: "By title" }).count()).toBe(0);
    expect(await page.getByLabel("Sort").inputValue()).toBe("title");
  });
});

describe("checks before publishing", () => {
  it("finds problems while you write, and a picture is described right there", async () => {
    await fill(s);
    const image = s.site.broker.images.find(s.owner, { limit: 1 })[0];
    const doc = s.site.broker.createDraft(s.owner, "posts", {
      title: "Garlic",
      slug: "garlic",
      body: {
        type: "doc",
        content: [
          { type: "image", attrs: { src: image?.url, alt: "" } },
          { type: "heading", attrs: { level: 4 }, content: [{ type: "text", text: "Planting" }] },
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "see this",
                marks: [{ type: "link", attrs: { href: "/nothing-here" } }],
              },
            ],
          },
        ],
      },
    });
    const page = await (await s.signedIn()).newPage();
    await page.goto(`/admin/edit/${doc.id}`);
    await section(page, "Status");
    await page.getByText("“see this” links to /nothing-here").waitFor();
    await page.getByText("The heading “Planting” skips a level").waitFor();
    if (process.env.CF_SHOTS) {
      await page.getByText("more ideas").click();
      await page.screenshot({ path: `${process.env.CF_SHOTS}/checks.png`, fullPage: true });
    }

    // Once it's saved by itself, the advice follows what's on the page now.
    await page.getByLabel("What does it show?").fill("Garlic in rows");
    await section(page, "Write");
    await page.locator(".rt-content h4").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" day");
    await page
      .locator("[data-autosave]")
      .getByText(/^Saved/)
      .waitFor();
    await section(page, "Status");
    await page.getByText("The heading “Planting day” skips a level").waitFor();
    expect(await page.getByText("This picture has no description").count()).toBe(0);
    await page.getByRole("button", { name: "Publish now" }).click();
    await page.getByText("Live. Everything saved is on the site.").waitFor({ state: "attached" });
    expect((await visit("/blog/garlic")).text).toContain('alt="Garlic in rows"');

    await page.goto("/admin/content/posts");
    await page.getByRole("link", { name: "Worth fixing" }).click();
    await page.getByText("A heading skips a level").waitFor();
    if (process.env.CF_SHOTS)
      await page.screenshot({ path: `${process.env.CF_SHOTS}/fixes.png`, fullPage: true });
    await page.getByRole("link", { name: "Fix Garlic" }).click();
    await page.getByLabel("Title", { exact: true }).waitFor();
  });
});

describe("plugins", () => {
  it("updates the contact form, adds and removes reactions, and gets a message", async () => {
    await fill(s);
    const page = await (await s.signedIn()).newPage();
    const shot = async (name: string) => {
      if (process.env.CF_SHOTS)
        await page.screenshot({ path: `${process.env.CF_SHOTS}/${name}.png`, fullPage: true });
    };
    await page.goto("/admin/plugins");
    await shot("plugins");
    await page.getByRole("link", { name: "See the update" }).click();
    await page.getByText("Send email to you, the site owner").waitFor();
    await shot("update");
    await page.getByRole("button", { name: "Allow and update" }).click();
    await page.getByRole("heading", { name: "Contact form is updated" }).waitFor();
    await shot("updated");

    await page.getByRole("link", { name: "Add Reactions" }).click();
    await shot("add");
    await page.getByRole("button", { name: "Add and turn on" }).click();
    await page.getByRole("heading", { name: "Reactions is on" }).waitFor();
    expect((await visit("/blog/planting-garlic")).text).toContain("cf-answers");

    await page.getByLabel("Name on npm").fill("contentflurry-plugin-nothing");
    await page.getByRole("button", { name: "Look it up" }).click();
    await page.getByText("its answer wasn't about that package").waitFor();
    await shot("npm-problem");
    expect(await page.getByLabel("Name on npm").inputValue()).toBe("contentflurry-plugin-nothing");
    await page.goto(`/admin/plugins/npm/look?package=${npmPlugin}`);
    await shot("npm-look");
    await page.getByRole("button", { name: "Add and turn on" }).click();
    await page.getByRole("heading", { name: /opening.hours is on/i }).waitFor();
    await shot("npm-added");
    expect((await visit("/")).text).toContain("Open every day from 9 to 5");

    await page.getByRole("link", { name: "Contact form settings" }).click();
    await page.getByLabel("Heading", { exact: true }).fill("Ask us anything");
    await page.getByLabel("Ask for a name").uncheck();
    await shot("settings");
    await page.getByRole("button", { name: "Save settings" }).click();
    await page.getByRole("heading", { name: "Settings saved" }).waitFor();
    await shot("settings-saved");

    const visitor = await (await s.visitor()).newPage();
    await visitor.goto("/contact");
    await visitor.getByRole("heading", { name: "Ask us anything" }).waitFor();
    expect(await visitor.getByLabel("Your name").count()).toBe(0);
    if (process.env.CF_SHOTS)
      await visitor.screenshot({ path: `${process.env.CF_SHOTS}/form.png`, fullPage: true });
    await visitor.getByLabel("Your email address").fill("ann@example.com");
    await visitor.getByLabel("Your message").fill("Do you sell garlic?");
    await visitor.getByRole("button", { name: "Send message" }).click();
    await visitor.getByText("Your message is on its way").waitFor();
    await page.goto("/admin/content/plugins.contact.message");
    await shot("messages");
    await page.getByText("Do you sell garlic?").waitFor();
    await page.getByRole("checkbox", { name: /ann@example.com/ }).check();
    await page.getByRole("button", { name: "Move selected to trash" }).click();
    await page.getByRole("listitem").filter({ hasText: "ann@example.com" }).waitFor();
    await page.getByRole("button", { name: /trash|confirm|yes|move/i }).click();
    await page.getByText("ann@example.com").waitFor({ state: "detached" });

    await page.goto("/admin/plugins");
    await page.getByRole("button", { name: "Remove Reactions" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await page.getByRole("heading", { name: "Reactions is removed" }).waitFor();
    expect((await visit("/blog/planting-garlic")).text).not.toContain("cf-answers");
  });
});

describe("comments", () => {
  it("are written before signing in, wait for approval, and get an answer", async () => {
    const { broker } = s.site;
    await fill(s);
    let code = "";
    // The code goes out by email, which nothing here sends.
    const ask = broker.members.askToSignIn.bind(broker.members);
    broker.members.askToSignIn = (address, ip) => {
      const asked = ask(address, ip);
      code = asked.mail.data.code ?? "";
      return asked;
    };
    const reader = await (await s.visitor()).newPage();
    await reader.goto("/blog/planting-garlic");
    await reader.getByLabel("Add a comment").fill("Can I plant it in pots?");
    await reader.getByLabel("Name to show").fill("Cleo");
    await reader.locator("#comments").scrollIntoViewIfNeeded();
    if (process.env.CF_SHOTS)
      await reader
        .locator("#comments")
        .screenshot({ path: `${process.env.CF_SHOTS}/comments.png` });
    await reader.getByRole("button", { name: "Post comment" }).click();
    await reader.getByText("Your comment is ready").waitFor();
    await reader.getByLabel("Email").fill("cleo@example.com");
    await shot(reader, "comment-sign-in");
    await reader.getByRole("button", { name: "Sign in by email" }).click();
    await reader.getByLabel("Code", { exact: true }).fill(code);
    await reader.getByRole("button", { name: "Continue" }).click();
    await reader.getByRole("heading", { name: "Post your comment?" }).waitFor();
    expect(await reader.getByLabel("Your comment").inputValue()).toBe("Can I plant it in pots?");
    await shot(reader, "comment-ready");
    await reader.getByRole("button", { name: "Post comment" }).click();
    await reader.getByText("Thanks, we got your comment").waitFor();
    await shot(reader, "comment-waiting");
    expect((await visit("/blog/planting-garlic")).text).not.toContain("in pots");

    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin");
    await page.getByText("comments are waiting").waitFor();
    await page.getByRole("link", { name: "Read them" }).click();
    const row = page.locator(".comment-row", { hasText: "in pots" });
    await row.getByText("Reply", { exact: true }).click();
    await row.getByLabel("Your reply").fill("Yes, if they're deep.");
    if (process.env.CF_SHOTS)
      await page.screenshot({ path: `${process.env.CF_SHOTS}/comments-admin.png`, fullPage: true });
    await row.getByRole("button", { name: "Approve and reply" }).click();
    await page.getByText("Your reply is on your site").waitFor();
    const { text } = await visit("/blog/planting-garlic");
    expect(text).toContain("Can I plant it in pots?");
    expect(text).toContain("Yes, if they're deep.");
    expect(text).not.toContain("cleo@example.com");

    // Answering someone, now that they're signed in and known.
    await reader.goto("/blog/planting-garlic");
    await reader
      .getByRole("link", { name: /^Reply to/ })
      .last()
      .click();
    await reader.getByLabel("Your reply").fill("I'll try that.");
    await shot(reader, "comment-reply");
    await reader.getByRole("button", { name: "Post reply" }).click();
    await reader.waitForURL(/planting-garlic#comment-/);
    await reader.getByText("I'll try that.").waitFor();
    await reader.goto("/account/comments");
    await shot(reader, "comments-own");
    await reader.getByRole("link", { name: "Edit your comment" }).first().click();
    await reader.getByLabel("Your comment").fill("Changed my mind.");
    await shot(reader, "comment-edit");
    await reader.getByRole("button", { name: "Save" }).click();
    await reader.getByText("Your comment is changed").waitFor();
    await reader.goto("/blog/planting-garlic#comments");
    await reader.getByText("Changed my mind.").waitFor();
    await reader.getByText("Edited", { exact: true }).scrollIntoViewIfNeeded();
    await shot(reader, "comment-edited");
    await reader.goto("/account/comments");
    await shot(reader, "comment-own");
    await page.goto("/admin/comments/settings");
    await shot(page, "comment-settings");
  });
});

describe("the admin's menu", () => {
  it("stays where it is from page to page, even before the page's script has loaded", async () => {
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin");
    const links = page.locator(".bar nav > a:not(.viewsite)");
    const pages = await links.evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href));
    const top = async () => {
      const search = await page.locator(".palette-open").boundingBox();
      const first = await links.first().boundingBox();
      return { search, first: first?.y };
    };
    const usual = await top();
    expect(usual.search).not.toBeNull();
    // As on a slow connection.
    await page.route("**/admin/admin.js", () => {});
    for (const href of pages) {
      await page.goto(href, { waitUntil: "commit" });
      await links.last().waitFor();
      expect({ href, ...(await top()) }).toEqual({ href, ...usual });
    }
  });
});

describe("on a phone", () => {
  it("writes and publishes a post", async () => {
    const page = await (
      await s.signedIn({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true })
    ).newPage();
    await page.goto("/admin/new/posts");
    await page.getByLabel("Title", { exact: true }).fill("From the bus");
    await page.getByRole("button", { name: "Save draft" }).tap();
    await page.waitForURL(/\/admin\/edit\//);
    await section(page, "Status");
    await page.getByRole("button", { name: /^(Save and )?publish/i }).tap();
    await expect.poll(async () => (await visit("/blog/from-the-bus")).status).toBe(200);
  });

  it("opens the menu over everything else on the page", async () => {
    const page = await (
      await s.signedIn({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true })
    ).newPage();
    /** What's drawn over the open menu, looked at every few pixels. */
    const over = async () => {
      await page.locator(".hamburger").tap();
      const menu = page.getByRole("navigation", { name: "Admin" });
      await expect.poll(async () => (await menu.boundingBox())?.x).toBe(0);
      return menu.evaluate((nav) => {
        const { width, height } = nav.getBoundingClientRect();
        const found = new Set<string>();
        for (let x = 5; x < width; x += 20)
          for (let y = 5; y < height; y += 10) {
            const at = document.elementFromPoint(x, y);
            if (at && !nav.contains(at)) found.add(at.className || at.tagName);
          }
        return [...found];
      });
    };
    const { id } = s.site.broker.createDraft(s.owner, "posts", { title: "Menu", slug: "menu" });
    await page.goto(`/admin/edit/${id}`);
    await page.locator(".rt-content").tap();
    expect(await over()).toEqual([]);
    await shot(page, "menu-over-editor-phone");

    // A list with something selected has buttons that stay at the bottom.
    await page.goto("/admin/content/posts");
    await page.getByRole("checkbox", { name: /Menu/ }).last().check();
    expect(await over()).toEqual([]);
  });
});

describe("the order of all posts", () => {
  it("is put by dragging, and with the keyboard, and a category follows it", async () => {
    const live = (type: string, data: Record<string, unknown>) =>
      s.site.broker.publish(s.owner, s.site.broker.createDraft(s.owner, type, data).id).id;
    const bread = live("categories", { name: "Bread", slug: "bread" });
    // The newest posts, so they lead the list until they're given a place.
    for (const [i, title] of ["Knead", "Bake", "Mix"].entries())
      live("posts", {
        title,
        slug: title.toLowerCase(),
        categories: [bread],
        publishedAt: `2030-01-0${i + 1}T00:00:00.000Z`,
      });
    const onSite = async () =>
      [...(await visit("/category/bread")).text.matchAll(/href="\/blog\/(knead|bake|mix)"/g)]
        .map((m) => m[1])
        .filter((slug, i, all) => all.indexOf(slug) === i);
    expect(await onSite()).toEqual(["mix", "bake", "knead"]);

    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/content/posts");
    await page.getByRole("link", { name: "Put all posts in order" }).click();
    const own = page.getByLabel("Use my own order");
    expect(await own.isChecked()).toBe(false);
    const titles = page.locator(".post-order [data-label]");
    const first = async () => (await titles.allTextContents()).slice(0, 3);
    expect(await first()).toEqual(["Mix", "Bake", "Knead"]);

    const handle = page.getByRole("button", { name: /^Move Knead/ });
    await handle.scrollIntoViewIfNeeded();
    const from = await handle.boundingBox();
    const to = await page.getByRole("button", { name: /^Move Mix/ }).boundingBox();
    if (!from || !to) throw new Error("The handles aren't there.");
    await page.mouse.move(from.x + 10, from.y + 10);
    await page.mouse.down();
    await page.mouse.move(from.x + 10, to.y + 10, { steps: 8 });
    await page.mouse.move(from.x + 10, to.y - 5);
    await shot(page, "post-order-dragging");
    await page.mouse.up();
    await expect.poll(first).toEqual(["Knead", "Mix", "Bake"]);
    await expect.poll(() => own.isChecked()).toBe(true);
    await page.getByRole("button", { name: /^Move Bake/ }).press("ArrowUp");
    await expect.poll(first).toEqual(["Knead", "Bake", "Mix"]);
    await shot(page, "post-order");
    await clickUntil(page, page.getByRole("button", { name: "Save" }), /done=updated/);
    expect(await first()).toEqual(["Knead", "Bake", "Mix"]);
    await expect.poll(onSite).toEqual(["knead", "bake", "mix"]);
    await page.getByRole("button", { name: /^Move Mix/ }).press("ArrowUp");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(onSite).toEqual(["knead", "mix", "bake"]);

    await page.getByLabel("Use my own order").uncheck();
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(onSite).toEqual(["mix", "bake", "knead"]);
  });
});

describe("a long list", () => {
  it("grows in place, also by its plain link", async () => {
    for (let n = 1; n <= 25; n++) {
      const post = s.site.broker.createDraft(s.owner, "posts", {
        title: `Post ${n}`,
        slug: `post-${n}`,
        publishedAt: new Date(Date.UTC(2026, 0, n)).toISOString(),
      });
      s.site.broker.publish(s.owner, post.id);
    }
    const page = await (await s.visitor()).newPage();
    await page.goto("/");
    const cards = page.locator("#articles > article");
    const started = await cards.count();
    const first = await cards.first().elementHandle();
    const more = page.getByRole("link", { name: "Show more" });
    await more.click();
    await expect.poll(() => cards.count()).toBe(18);
    expect(started).toBe(9);
    // The page is the same one, and the keyboard goes on from the first new article.
    expect(await first?.evaluate((x) => x.isConnected)).toBe(true);
    expect(page.url()).toBe(`${s.url}/`);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("articles-10");
    await more.press("Enter");
    await expect.poll(() => cards.count()).toBe(24);
    expect(await more.count()).toBe(0);
    const titles = await cards.locator("h3").allTextContents();
    expect(new Set(titles).size).toBe(24);

    const plain = await (await s.visitor({ javaScriptEnabled: false })).newPage();
    await plain.goto("/");
    await plain.getByRole("link", { name: "Show more" }).click();
    await plain.waitForURL("**/?more=articles-2#articles-10");
    expect(await plain.locator("#articles > article").count()).toBe(18);
  });
});

describe("counting readers", () => {
  it("says how long someone was there and how far they got, and stores nothing on their device", async () => {
    const paragraph = { type: "paragraph", content: [{ type: "text", text: "word ".repeat(80) }] };
    const post = s.site.broker.createDraft(s.owner, "posts", {
      title: "A long read",
      slug: "a-long-read",
      body: { type: "doc", content: Array.from({ length: 12 }, () => paragraph) },
    });
    s.site.broker.publish(s.owner, post.id);
    const admin = await (await s.signedIn()).newPage();
    await admin.goto("/admin/readers");
    await admin.getByRole("button", { name: "Count readers" }).click();
    await admin.getByText("Nothing yet").waitFor();

    const read = async (asks = false) => {
      const reader = await s.visitor({
        userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/140 Safari/537.36",
      });
      await reader.addInitScript(
        `Object.defineProperty(navigator,"webdriver",{get:()=>false});${asks ? 'Object.defineProperty(navigator,"globalPrivacyControl",{get:()=>true});' : ""}`,
      );
      const page = await reader.newPage();
      await page.clock.install();
      await page.goto("/blog/a-long-read");
      for (let i = 0; i < 12; i++) {
        await page.mouse.move(100 + i, 200);
        await page.mouse.wheel(0, 900);
        await page.clock.runFor(10_000);
      }
      // Away from the page for a while, which doesn't count.
      await page.clock.runFor(600_000);
      await page.goto("/");
      const kept = await page.evaluate(() => [localStorage.length, sessionStorage.length]);
      expect([...kept, (await reader.cookies()).length]).toEqual([0, 0, 0]);
    };
    await read(true);
    expect(s.site.broker.views.summary(s.owner).views).toBe(0);
    await read();
    await expect.poll(() => s.site.broker.views.summary(s.owner).reads).toBe(1);
    const { db } = s.site.broker as unknown as { db: { views: { all(): { seconds: number }[] } } };
    const [view] = db.views.all();
    expect(view).toMatchObject({ depth: 100, source: "direct", device: "computer" });
    expect(view?.seconds).toBeGreaterThan(115);
    expect(view?.seconds).toBeLessThan(180);
    await admin.reload();
    await admin.getByText("1 read of 1 view").waitFor();
    await shot(admin, "readers");
  });
});

describe("a theme's interactive parts", () => {
  it("work, fit their content, and can't reach the site or anywhere else", async () => {
    const b = await browserSite();
    try {
      const { broker, themes } = b.site;
      const sources = themes.sources();
      broker.npm.keep("theme", {
        package: npmTheme,
        version: "1.0.0",
        files: {
          ...sources,
          "theme.json": JSON.stringify({
            ...(JSON.parse(sources["theme.json"] ?? "") as object),
            id: "harbor",
            version: "1.0.0",
          }),
          "index.tsx": `${(sources["index.tsx"] ?? "").replace(/export default/, "const theme =")}
import { Interactive } from "@contentflurry/theme-sdk";
export default { ...theme, layouts: { ...theme.layouts, home: () => (
  <main><h1>Home</h1><Interactive part="savings" title="Savings" props={{ rate: 4 }} /></main>
) } };`,
          "interactive/savings.tsx": `import { useEffect, useState } from "preact/hooks";
const tries = {
  page: () => parent.document.title,
  cookies: () => document.cookie,
  storage: () => localStorage.length,
  admin: () => fetch("/admin"),
  outside: () => fetch("https://example.com/"),
};
export default function Savings({ rate }) {
  const [n, set] = useState(1);
  const [got, found] = useState("");
  useEffect(() => void (async () => {
    const reached = [];
    for (const [name, go] of Object.entries(tries)) try { await go(); reached.push(name); } catch {}
    found("Reached: " + (reached.join() || "nothing"));
  })(), []);
  return <div><button onClick={() => set(n + 1)}>{n * rate} saved</button>
    <div style={{ height: n * 400 + "px" }}>{got}</div><a href="/blog">More</a></div>;
}`,
        },
        fonts: {},
        about: {
          publisher: "ada",
          license: "MIT",
          repository: null,
          deprecated: null,
          releases: [],
          description: "",
        },
      });
      await themes.useFromNpm(b.owner, npmTheme, "1.0.0");
      const context = await b.signedIn();
      const page = await context.newPage();
      await page.goto("/");
      const part = page.frameLocator("iframe.cf-interactive");
      await part.getByText("Reached: nothing").waitFor();
      const height = async () =>
        (await page.locator("iframe.cf-interactive").boundingBox())?.height;
      await expect.poll(height).toBeGreaterThan(400);
      await part.getByRole("button", { name: "4 saved" }).click();
      await part.getByRole("button", { name: "8 saved" }).waitFor();
      await expect.poll(height).toBeGreaterThan(800);
      // The theme's styles reach it, though it counts as another website.
      expect(await part.locator("body").evaluate((el) => getComputedStyle(el).fontFamily)).toBe(
        await page.locator("body").evaluate((el) => getComputedStyle(el).fontFamily),
      );
      await part.getByRole("link", { name: "More" }).click();
      await page.waitForURL("**/blog");
    } finally {
      await b.close();
    }
  });
});

describe("a plugin's interactive parts", () => {
  it("work inside its piece, and can't send what a visitor types anywhere", async () => {
    // Somewhere outside the site, which notices what anyone sends it. Chrome connects before it finds
    // out that it may not open an address, but says nothing.
    const reached = new Set<string>();
    const web = createServer((socket) => {
      socket.on("data", () => reached.add("web")).on("error", () => {});
    });
    const calls = createSocket("udp4").on("message", () => void reached.add("calls"));
    await new Promise<void>((done) => web.listen(0, "127.0.0.1", done));
    await new Promise<void>((done) => calls.bind(0, "127.0.0.1", done));
    const outside = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;

    // A browser of its own, because this one complains about everything that's refused.
    const b = await browserSite();
    const { broker, plugins } = b.site;
    const made = broker.extensions.create(b.owner, "plugin", {
      name: "quiz",
      note: "Added",
      files: {
        "plugin.tsx": `import { definePlugin, Interactive } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "quiz", version: "1.0.0", description: "A quiz.",
  widgets: { quiz: { areas: ["article.end"], render: () =>
    <Interactive part="ask" title="Quiz" props={{ question: 'Is "tea" <hot>?' }}><p>Tea is hot.</p></Interactive> } },
});`,
        "interactive/ask.tsx": `import { useEffect, useState } from "preact/hooks";
import { right } from "./words.ts";
const link = (rel) => { const l = document.createElement("link"); l.rel = rel; l.href = "${outside}"; document.head.append(l); };
const tries = {
  page: () => parent.document.title,
  cookies: () => document.cookie,
  fetch: () => fetch("${outside}"),
  hint: () => { link("preconnect"); link("dns-prefetch"); link("prefetch"); throw 0; },
  call: async () => {
    const c = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${calls.address().port}" }] });
    c.createDataChannel("x"); await c.setLocalDescription(await c.createOffer());
  },
  top: () => { top.location.href = "${outside}"; },
};
export default function Ask({ question }) {
  const [said, say] = useState("");
  const [got, found] = useState("");
  useEffect(() => void (async () => {
    const reached = [];
    for (const [name, go] of Object.entries(tries)) try { await go(); reached.push(name); } catch {}
    found("Reached: " + (reached.join() || "nothing"));
  })(), []);
  return <div><p>{question}</p><button onClick={() => say(right)}>Yes</button><p>{said}</p><p>{got}</p>
    <button onClick={() => { location.href = "${outside}/?typed=secret"; }}>Leave</button></div>;
}`,
        "interactive/words.ts": `export const right: string = "That's right";`,
      },
    });
    await broker.extensions.use(b.owner, "plugin", "quiz", made.id);
    const asks = plugins.status("quiz").plugin.info.permissions;
    expect(asks).toEqual(["browser:parts"]);
    broker.plugins.approve(b.owner, "quiz", asks);
    try {
      const data = { title: "Cups", slug: "cups", body: markdownToDoc("Warm them.") };
      broker.publish(b.owner, broker.createDraft(b.owner, "posts", data).id);
      const page = await (await b.visitor()).newPage();
      await page.goto("/blog/cups");
      await leftAlone(page);
      expect([...reached]).toEqual([]);
      expect(page.url()).toContain("/blog/cups");
      const part = page.frameLocator("iframe.cf-interactive");
      await part.getByText('Is "tea" <hot>?').waitFor();
      await part.getByText("Reached: nothing").waitFor();
      await part.getByRole("button", { name: "Yes" }).click();
      await part.getByText("That's right").waitFor();
      await shot(page, "plugin-part");
      await part.getByRole("button", { name: "Leave" }).click();
      await page.waitForTimeout(1500);
      expect([...reached]).toEqual([]);
      expect(page.url()).toContain("/blog/cups");
      const html = await (await fetch(`${b.url}/blog/cups`)).text();
      expect(html).toContain("<noscript><p>Tea is hot.</p></noscript>");
    } finally {
      await b.close();
      web.close();
      calls.close();
    }
  });
});

describe("widgets that answer", () => {
  it("counts a heart in place, remembers it, and leads from one question to the next", async () => {
    const { broker, plugins, pluginVersions } = s.site;
    const all = (name: string) => plugins.status(name).plugin.info.permissions;
    await pluginVersions.add(s.owner, "reactions", []);
    broker.plugins.approve(s.owner, "reactions", all("reactions"));
    const helpful = new URL("../fixtures/helpful/plugin.tsx", import.meta.url);
    const made = broker.extensions.create(s.owner, "plugin", {
      name: "helpful",
      note: "Added",
      files: { "plugin.tsx": readFileSync(helpful, "utf8") },
    });
    await broker.extensions.use(s.owner, "plugin", "helpful", made.id);
    broker.plugins.approve(s.owner, "helpful", all("helpful"));
    for (const [title, text] of [
      ["Tea", "Warm the pot first."],
      ["Best", "::plugin reactions/best"],
    ] as const) {
      const type = title === "Tea" ? "posts" : "pages";
      const data = { title, slug: title.toLowerCase(), body: markdownToDoc(text) };
      broker.publish(s.owner, broker.createDraft(s.owner, type, data).id);
    }

    const page = await (await s.visitor()).newPage();
    await page.goto("/blog/tea");
    const heart = page.getByRole("button", { name: "Give this a heart" });
    expect(await heart.getAttribute("aria-pressed")).toBe("false");
    await page.evaluate(() => Object.assign(globalThis, { stayed: true }));
    await heart.press("Enter");
    await page.getByText("1 heart").waitFor();
    expect(await heart.getAttribute("aria-pressed")).toBe("true");
    expect(await heart.evaluate((x) => x === document.activeElement)).toBe(true);

    await page.getByRole("button", { name: "Yes" }).click();
    await shot(page, "answer-next");
    await page.getByRole("button", { name: "It was clear" }).click();
    await page.getByText("Thank you!").waitFor();
    expect(await page.evaluate(() => "stayed" in globalThis)).toBe(true);

    // The page is the same for everyone, and this browser asks for its own pieces.
    await page.reload();
    await page.getByText("Thank you!").waitFor();
    await page.locator('[aria-pressed="true"]').waitFor();
    await shot(page, "answer-back");
    const other = await (await s.visitor()).newPage();
    await other.goto("/blog/tea");
    await other.getByText("Did this help?").waitFor();
    expect(await other.locator('[aria-pressed="true"]').count()).toBe(0);
    await page.goto("/best");
    await page.locator(".cf-best a", { hasText: "Tea" }).waitFor();
    await shot(page, "answer-best");

    const plain = await (await s.visitor({ javaScriptEnabled: false })).newPage();
    await plain.goto("/blog/tea");
    await plain.getByRole("button", { name: "Yes" }).click();
    await plain.getByRole("button", { name: "I learned a lot" }).click();
    await plain.getByText("Thank you!").waitFor();
    await plain.getByRole("link", { name: "Go back" }).click();
    expect(new URL(plain.url()).pathname).toBe("/blog/tea");

    const admin = await (await s.signedIn()).newPage();
    await admin.goto("/admin/plugins/helpful/settings");
    await admin.getByText("clear: 1, new: 1").waitFor();
    await admin.goto("/admin/plugins/reactions/settings");
    await admin.locator("#counted form").last().scrollIntoViewIfNeeded();
    await shot(admin, "answer-admin");
    await admin.goto("/admin/places");
    await shot(admin, "answer-places");
  });

  it("shows a list of posts in two places, each with its own options", async () => {
    const { broker } = s.site;
    for (const title of ["Tea", "Soup"])
      broker.publish(
        s.owner,
        broker.createDraft(s.owner, "posts", { title, slug: title.toLowerCase() }).id,
      );
    const made = broker.extensions.create(s.owner, "plugin", {
      name: "latest",
      note: "Added",
      files: {
        "plugin.tsx": readFileSync(
          new URL("../plugins/latest/plugin.tsx", import.meta.url),
          "utf8",
        ),
      },
    });
    await broker.extensions.use(s.owner, "plugin", "latest", made.id);
    broker.plugins.approve(
      s.owner,
      "latest",
      s.site.plugins.status("latest").plugin.info.permissions,
    );
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/places");
    await page.getByRole("button", { name: /^Show latest: list once more/i }).click();
    await page.getByLabel("Heading").fill("Just one");
    await page.getByLabel("How many posts").fill("1");
    await shot(page, "widget-options");
    await page.getByRole("button", { name: "Save options" }).click();
    await page.getByRole("heading", { name: "Options saved" }).waitFor();
    await page.getByText("latest: List 2", { exact: true }).last().scrollIntoViewIfNeeded();
    await shot(page, "widget-places");
    const narrow = await (await s.signedIn({ viewport: { width: 390, height: 800 } })).newPage();
    await narrow.goto("/admin/places");
    await narrow.getByText("latest: List 2", { exact: true }).scrollIntoViewIfNeeded();
    await shot(narrow, "widget-places-phone");
    await page.goto("/");
    expect(await page.locator(".cf-latest h2").allTextContents()).toEqual(["New here", "Just one"]);
    const links = page.locator(".cf-latest").getByRole("link");
    expect(await links.allTextContents()).toHaveLength(3);
  });
});

describe("what a plugin may do", () => {
  it("is limited to a role from the Plugins page", async () => {
    const { broker, pluginVersions, plugins } = s.site;
    await pluginVersions.add(s.owner, "related-posts", []);
    const { permissions } = plugins.status("related-posts").plugin.info;
    broker.plugins.approve(s.owner, "related-posts", permissions);
    const { id } = broker.roles.create(s.owner, {
      name: "Titles only",
      permissions: [
        {
          can: ["see"],
          tables: ["posts"],
          fields: ["title"],
          whose: "any",
          if: { published: true },
        },
      ],
    });
    const page = await (await s.signedIn()).newPage();
    await page.goto("/admin/plugins");
    const card = page.locator("#plugin-related-posts");
    await card.getByText("Let it do less").click();
    await card.getByLabel("Limit Related posts to a role").selectOption("Titles only");
    await shot(page, "plugin-role");
    await card.getByRole("button", { name: "Save" }).click();
    await card.getByText("Limited to what the role “Titles only” may do").waitFor();
    expect(broker.plugins.state("related-posts").role).toBe(id);
    await page.setViewportSize({ width: 375, height: 800 });
    await card.getByText("Limited to what").click();
    await shot(page, "plugin-role-phone");
  });
});

describe("where plugins show", () => {
  it("is changed by dragging them between places and into an order", async () => {
    await fill(s);
    const { pluginVersions, plugins, broker } = s.site;
    await pluginVersions.add(s.owner, "related-posts", []);
    const { permissions } = plugins.status("related-posts").plugin.info;
    broker.plugins.approve(s.owner, "related-posts", permissions);
    const page = await (await s.signedIn({ viewport: { width: 1280, height: 1100 } })).newPage();
    await page.goto("/admin/places");
    const place = (name: string) =>
      page.locator(".place").filter({ has: page.getByRole("heading", { name, exact: true }) });
    const item = (label: string) => page.locator("li[data-widget]").filter({ hasText: label });
    const middle = async (of: ReturnType<typeof item>) => {
      const box = await of.boundingBox();
      if (!box) throw new Error("not on the page");
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, top: box.y };
    };
    /** Picks it up by its dots and holds it at this height. */
    const hold = async (label: string, y: number) => {
      const from = await middle(item(label).locator(".drag-handle"));
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x, y, { steps: 8 });
    };
    const namesIn = (name: string) => place(name).locator("li strong").allTextContents();
    const end = "End of every article";
    expect(await namesIn(end)).toEqual(["Related posts"]);

    await hold("digest", (await middle(item("Related posts"))).top + 5);
    await shot(page, "places-drag");
    await page.mouse.up();
    await page.getByText(`digest is now in “${end}”`).waitFor();
    expect(await namesIn(end)).toEqual(["digest", "Related posts"]);
    const saved = () => plugins.widgets.find().map((x) => [x.plugin, x.area]);
    expect(saved().filter(([, area]) => area === "article.end")).toEqual([
      ["digest", "article.end"],
      ["related-posts", "article.end"],
    ]);

    // The contact form doesn't fit in an article, so it stays where it was.
    const before = saved();
    await hold("Contact form", (await middle(item("Related posts"))).y);
    await page.mouse.up();
    expect(saved()).toEqual(before);

    // It can be picked up again without opening the page anew. Escape puts it back.
    await hold("digest", (await middle(place("Not showing"))).y);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(await namesIn(end)).toEqual(["digest", "Related posts"]);
    await hold("digest", (await middle(place("Not showing"))).y);
    await page.mouse.up();
    await page.getByText("digest is off your pages").waitFor();
    expect(await namesIn("Not showing")).toEqual(["digest"]);
    expect(saved()).toContainEqual(["digest", null]);

    await page.setViewportSize({ width: 375, height: 900 });
    await item("Related posts").scrollIntoViewIfNeeded();
    await shot(page, "places-phone");
  });
});
