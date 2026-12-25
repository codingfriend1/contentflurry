import type { AddressInfo } from "node:net";
import { createLoginLink } from "@contentflurry/admin";
import type { Principal } from "@contentflurry/core";
import type { Site, SiteOptions } from "@contentflurry/server";
import { serve } from "@hono/node-server";
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Locator,
  type Page,
} from "playwright-core";
import { testSite } from "../test-site.ts";

export interface BrowserSite {
  site: Site;
  owner: Principal;
  url: string;
  browser: Browser;
  /** A new window with no cookies. Anything that goes wrong in its pages ends up in `problems`. */
  visitor(options?: Parameters<Browser["newContext"]>[0]): Promise<BrowserContext>;
  /** A new window, signed in as the owner. */
  signedIn(options?: Parameters<Browser["newContext"]>[0]): Promise<BrowserContext>;
  /** Scripts that failed and things the page's security rules blocked, with the page they were on. */
  problems: string[];
  close(): Promise<void>;
}

/** The Chrome that's installed, on this computer or on GitHub's, so no browser is downloaded. */
const chrome = () => chromium.launch({ channel: "chrome" });

/** A site of its own, served on this computer, and a browser to open it with. */
export async function browserSite(
  options: { theme?: string; site?: SiteOptions } = {},
): Promise<BrowserSite> {
  const { site, owner, close } = await testSite(options);
  const server = serve({ fetch: site.app.fetch, port: 0, hostname: "127.0.0.1" });
  await new Promise((ready) => server.once("listening", ready));
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  const browser = await chrome();
  const problems: string[] = [];

  const visitor: BrowserSite["visitor"] = async (context = {}) => {
    const made = await browser.newContext({
      baseURL: url,
      // So nothing is looked at halfway through fading in.
      reducedMotion: "reduce",
      ...context,
    });
    made.on("page", (page) => {
      const note = (what: string) => problems.push(`${new URL(page.url()).pathname}: ${what}`);
      page.on("pageerror", (err) => note(err.message));
      page.on("console", (m) => {
        // A refused page is a result to check for, not a broken script.
        if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) note(m.text());
      });
    });
    return made;
  };
  return {
    site,
    owner,
    url,
    browser,
    problems,
    visitor,
    async signedIn(context) {
      const made = await visitor(context);
      const page = await made.newPage();
      await page.goto(createLoginLink(site.secret, url));
      await page.close();
      return made;
    },
    async close() {
      await browser.close();
      await new Promise((done) => {
        server.close(done);
        if ("closeAllConnections" in server) server.closeAllConnections();
      });
      close();
    },
  };
}

export { fill, npmPlugin, npmTheme } from "../test-site.ts";
export type { Page };

/**
 * Click something that ends at an address, such as `/done=published/`. It's watched from before the
 * click, since the page takes `done` out again once it has shown its message.
 */
export async function clickUntil(page: Page, button: Locator, address: RegExp): Promise<void> {
  await Promise.all([page.waitForURL(address), button.click()]);
}
