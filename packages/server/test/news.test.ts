import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownerPrincipal as owner } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, expect, it, vi } from "vitest";
import type { Letter } from "../src/background/mail.ts";
import { createSite } from "../src/index.ts";

let site: Awaited<ReturnType<typeof createSite>>;
let letters: Letter[];

/** A site whose theme has this `email.tsx`, with someone on the list and a page about to go out. */
async function siteWith(email: string) {
  const dir = mkdtempSync(join(tmpdir(), "cf-news-"));
  cpSync(new URL("../../../themes/starter", import.meta.url).pathname, join(dir, "theme"), {
    recursive: true,
    filter: (path) => !path.includes("node_modules"),
  });
  writeFileSync(join(dir, "theme/email.tsx"), email);
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    'export default { theme: "./theme", site: { url: "https://example.com" } };\n',
  );
  letters = [];
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "setTimeout"] });
  site = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
    {
      backups: false,
      mail: async (_account, letter) => {
        letters.push(letter);
        return null;
      },
    },
  );
  const { broker } = site;
  broker.principal(owner);
  broker.mail.save(owner, site.secret, {
    host: "smtp.example.com",
    port: 465,
    password: "pw",
    fromAddress: "site@example.com",
    topics: [],
  });
  broker.subscribers.saveSettings(owner, {
    types: ["posts"],
    place: "",
    perDay: 100,
    heading: "News",
    intro: "",
    sendAt: "",
    opening: "Hello",
    footer: "",
    color: "#2f6f5e",
    logo: true,
    pictures: true,
  });
  broker.subscribers.bringOver(owner, { emails: ["sam@example.com", "kim@example.com"] });
  const doc = broker.createDraft(owner, "posts", { title: "Soup", slug: "soup" });
  broker.publish(owner, doc.id);
  return site;
}
afterEach(() => {
  site.close();
  vi.useRealTimers();
});

it("lets the theme draw the email, and gives each person their own link to stop", async () => {
  await siteWith(`import type { EmailProps } from "@contentflurry/theme-sdk";
export default async ({ content, posts, opening, stopUrl }: EmailProps) => (
  <html><body><b>{opening}</b>{posts.map((p) => <a href={p.url}>{p.title}</a>)}
  <i>{await content.posts.find().count()}</i><a href={stopUrl}>Enough</a></body></html>
);`);
  await vi.advanceTimersByTimeAsync(11 * 60_000);
  // The page is drawn in its own thread, which fake time doesn't hurry.
  await vi.waitFor(() => expect(letters).toHaveLength(2));
  const [a = "", b = ""] = letters.map((l) => l.html);
  expect(a).toMatch(/^<!doctype html><html><body><b>Hello<\/b>/);
  expect(a).toContain(
    'href="https://example.com/blog/soup?utm_medium=email&amp;utm_source=subscribers">Soup',
  );
  const stop = (html: string) => /href="([^"]*\/subscribe\/stop\?s=[^"]*)">Enough/.exec(html)?.[1];
  expect(stop(a)).toBeTruthy();
  expect(stop(a)).not.toBe(stop(b));
  expect(a).not.toContain("Stop these emails");
});

it("adds a way to stop when the theme forgot it", async () => {
  await siteWith("export default () => <p>Hi</p>;");
  await vi.advanceTimersByTimeAsync(11 * 60_000);
  await vi.waitFor(() => expect(letters).toHaveLength(2));
  expect(letters[0]?.html).toContain("/subscribe/stop?s=");
});

it("sends its own look when the theme can't draw one", async () => {
  await siteWith('export default () => { throw new Error("no"); };');
  await vi.advanceTimersByTimeAsync(11 * 60_000);
  // The page is drawn in its own thread, which fake time doesn't hurry.
  await vi.waitFor(() => expect(letters).toHaveLength(2));
  expect(letters[0]?.html).toContain("Read it");
});
