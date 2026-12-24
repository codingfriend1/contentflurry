import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLoginLink, ownerPrincipal as owner } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Letter, letterBody } from "../src/background/mail.ts";
import { createSite } from "../src/index.ts";

let site: Awaited<ReturnType<typeof createSite>>;
let letters: Letter[];
let problem: string | null;
const on = {
  types: ["posts"],
  place: "footer",
  perDay: 100,
  heading: "News <by> email",
  intro: "",
  sendAt: "",
  opening: "",
  footer: "1 Main Street",
  color: "#2f6f5e",
  logo: true,
  pictures: true,
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "setTimeout"] });
  vi.setSystemTime("2026-06-01T10:00:00Z");
  letters = [];
  problem = null;
  const dir = mkdtempSync(join(tmpdir(), "cf-subscribe-pages-"));
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    'export default { site: { url: "https://example.com" } };\n',
  );
  site = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
    {
      backups: false,
      mail: async (_account, letter) => {
        letters.push(letter);
        return problem;
      },
    },
  );
  site.broker.principal(owner);
  site.broker.mail.save(owner, site.secret, {
    host: "smtp.example.com",
    port: 465,
    password: "pw",
    fromAddress: "site@example.com",
    topics: [],
  });
  site.broker.subscribers.saveSettings(owner, on);
});
afterEach(() => {
  site.close();
  vi.useRealTimers();
});

const send = (path: string, fields?: Record<string, string>, origin = "http://localhost") =>
  site.app.request(path, {
    ...(fields ? { method: "POST", body: new URLSearchParams(fields) } : {}),
    headers: { host: "localhost", ...(fields && origin ? { origin } : {}) },
  });
const text = async (path: string) => (await send(path)).text();
const pathOf = (url = "") => url.replace("https://example.com", "");
const pass = (minutes: number) => vi.advanceTimersByTimeAsync(minutes * 60_000);
const subscribe = async (email: string) => {
  await send("/subscribe", { email });
  await pass(1);
  await send(pathOf(letters.at(-1)?.link?.url), {});
};

it("takes someone from the form on a page to a post in their mailbox, and off again", async () => {
  expect(await text("/")).toContain("News &lt;by&gt; email");
  const asked = await send("/subscribe", { email: "sam@example.com" });
  expect(await asked.text()).toContain("Check your email");
  await pass(1);
  expect(letters).toMatchObject([{ to: "sam@example.com" }]);
  expect(letters[0]?.stop).toBeUndefined();

  const confirm = pathOf(letters[0]?.link?.url);
  // Mail scanners open every link, so opening it isn't enough.
  expect(await text(confirm)).toContain("One more step");
  expect(site.broker.subscribers.count()).toBe(0);
  expect(await (await send(confirm, {})).text()).toContain("You&#39;re on the list");

  const doc = site.broker.createDraft(owner, "posts", {
    title: "Hello",
    slug: "hello",
    excerpt: "What it's about",
  });
  site.broker.publish(owner, doc.id);
  await pass(9);
  expect(letters).toHaveLength(1);
  await pass(2);
  expect(letters[1]).toMatchObject({ to: "sam@example.com", subject: "Hello" });
  const body = letterBody(letters[1] as Letter).text;
  expect(body).toContain("What it's about");
  expect(body).toContain("https://example.com/blog/hello?utm_medium=email");
  expect(body).toContain("1 Main Street");
  expect(body).not.toContain("sam@");

  const stop = pathOf(letters[1]?.stop?.url);
  expect(await text(stop)).toContain("Stop these emails?");
  expect(site.broker.subscribers.count()).toBe(1);
  // As a mail app does it: from nowhere, with the words RFC 8058 gives it.
  site.broker.subscribers.turnOff(owner);
  const gone = await send(stop, { "List-Unsubscribe": "One-Click" }, "");
  expect(await gone.text()).toContain("won&#39;t get these emails any more");
  site.broker.subscribers.saveSettings(owner, on);
  expect(site.broker.subscribers.count()).toBe(0);
  expect((await send(confirm, {})).status).toBe(410);
});

it("says the same about an address on the list, so nobody can find out whose is", async () => {
  await subscribe("sam@example.com");
  const before = letters.length;
  const known = await (await send("/subscribe", { email: "sam@example.com" })).text();
  const fresh = await (await send("/subscribe", { email: "kim@example.com" })).text();
  expect(known.replace("sam@", "kim@")).toBe(fresh);
  await pass(1);
  expect(letters.length).toBe(before + 1);
});

it("refuses other sites, robots, links that were changed, and too many at once", async () => {
  expect((await send("/subscribe", { email: "a@example.com" }, "https://evil.test")).status).toBe(
    403,
  );
  await send("/subscribe", { email: "b@example.com", website: "spam" });
  expect((await send("/subscribe", { email: "nope" })).status).toBe(422);
  await pass(1);
  expect(letters).toEqual([]);
  await subscribe("sam@example.com");
  const id = site.broker.subscribers.list(owner).subscribers[0]?.id;
  expect((await send(`/subscribe/stop?s=${id}&t=x`, {})).status).toBe(400);
  expect(site.broker.subscribers.count()).toBe(1);
  for (let i = 0; i < 4; i++) await send("/subscribe", { email: `c${i}@example.com` });
  expect((await send("/subscribe", { email: "last@example.com" })).status).toBe(429);
});

it("rests when the mail account fails, and tells the owner only then", async () => {
  await subscribe("sam@example.com");
  for (const n of [1, 2, 3, 4]) await subscribe(`p${n}@example.com`);
  const doc = site.broker.createDraft(owner, "posts", { title: "Hello", slug: "hello" });
  site.broker.publish(owner, doc.id);
  problem = "The mail server asked to try again later";
  letters = [];
  await pass(12);
  expect(letters).toHaveLength(3);
  expect(site.broker.mail.get(owner)?.problem).toBe(problem);
  problem = null;
  await pass(60);
  expect(site.broker.subscribers.mailing(doc.id)).toMatchObject({ status: "sent", sent: 5 });
});

it("leaves the address to a page of the site, and is gone while it's off", async () => {
  expect(await text("/subscribe")).toContain("News &lt;by&gt; email");
  const page = site.broker.createDraft(owner, "pages", { title: "My own page", slug: "subscribe" });
  site.broker.publish(owner, page.id);
  expect(await text("/subscribe")).toContain("My own page");
  site.broker.subscribers.turnOff(owner);
  expect((await send("/subscribe", { email: "sam@example.com" })).status).toBe(404);
  expect(await text("/")).not.toContain("News &lt;by&gt; email");
});

const signIn = async () => {
  const link = createLoginLink(site.secret, "http://localhost");
  const entered = await send(new URL(link).pathname + new URL(link).search);
  const form = await entered.text();
  const token = /name="token" value="([^"]+)"/.exec(form)?.[1];
  const res = token ? await send("/admin/login", { token }) : entered;
  const cookie = res.headers.getSetCookie()[0]?.split(";")[0] ?? "";
  return {
    open: async (path: string) =>
      (await site.app.request(path, { headers: { host: "localhost", cookie } })).text(),
    post: async (path: string, body: FormData) =>
      site.app.request(path, {
        method: "POST",
        body,
        headers: { host: "localhost", origin: "http://localhost", cookie },
      }),
  };
};

it("shows the owner the list, what's going out, and how to stop it", async () => {
  const { open } = await signIn();
  await subscribe("sam@example.com");
  const doc = site.broker.createDraft(owner, "posts", { title: "Hello", slug: "hello" });
  expect(await open(`/admin/edit/${doc.id}`)).toContain(
    "The one person on your list gets an email",
  );
  site.broker.publish(owner, doc.id);
  const page = await open("/admin/subscribers");
  expect(page).toContain("sam@example.com");
  expect(page).toContain("Goes out at");
  // Readers have a menu of their own, apart from the team.
  const sub = /<div class="subnav" role="group" aria-label="([^"]+)">([\s\S]*?)<\/div>/.exec(page);
  expect(sub?.[1]).toBe("Audience");
  expect(sub?.[2]).toContain('href="/admin/members"');
  expect(sub?.[2]).not.toContain('href="/admin/staff"');
  expect(await open("/admin/subscribers/settings")).toContain("The most in 24 hours");
});

it("brings over a list from a file, after showing who would be added", async () => {
  const { open, post } = await signIn();
  const path = "/admin/subscribers/import";
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await open(path))?.[1] ?? "";
  const give = async (fields: Record<string, string | File>) => {
    const body = new FormData();
    for (const [k, v] of Object.entries({ _csrf: csrf, ...fields })) body.append(k, v);
    return post(path, body);
  };
  const file = (text: string, name = "list.csv") => ({ file: new File([text], name) });
  const list = "Email,Global status\nann@example.com,subscribed\nbo@example.com,unsubscribed\n";

  expect(await (await give(file("PK\u0003\u0004"))).text()).toContain("Excel or zip file");
  expect(await (await give(file("a,b\n1,2"))).text()).toContain("no email addresses");
  expect(await (await give(file(list, "unsubscribed_1.csv"))).text()).toContain("By its name");

  const shown = await (await give(file(list))).text();
  expect(shown).toContain("Add 1 person?");
  expect(shown).toContain("The file says “unsubscribed”");
  expect(site.broker.subscribers.count()).toBe(0);
  const _kept = /name="_kept" value="([^"]+)"/.exec(shown)?.[1] ?? "";
  expect((await give({ _kept })).status).toBe(422);
  expect((await give({ _kept, agreed: "1" })).status).toBe(303);
  expect(site.broker.subscribers.list(owner).subscribers).toMatchObject([
    { email: "ann@example.com" },
  ]);
  await pass(1);
  expect(letters).toEqual([]);

  // Again later, when someone stopped on the old site.
  const again = await (await give(file(list.replace("ann", "cy").replace("bo@", "ann@")))).text();
  expect(again).toContain("Take 1 person off your list here");
  const kept = /name="_kept" value="([^"]+)"/.exec(again)?.[1] ?? "";
  await give({ _kept: kept, agreed: "1", takeOff: "1" });
  expect(site.broker.subscribers.list(owner).subscribers).toMatchObject([
    { email: "cy@example.com" },
  ]);
});

/** A picture for a logo or a cover. */
const picture = (filename: string, alt: string) =>
  site.broker.images.create(owner, {
    bytes: new Uint8Array([
      ...Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
      // Two of the same would be kept as one.
      ...Buffer.from(filename),
    ]),
    filename,
    alt,
    width: 1,
    height: 1,
  }).id;

it("sends emails in the look the owner chose, and shows it first", async () => {
  const { open, post } = await signIn();
  const { broker } = site;
  await subscribe("sam@example.com");
  expect(await open("/admin/subscribers/preview")).toContain("Publish something first");
  const old = broker.find(owner, "branding", { limit: 1, drafts: true })[0];
  const look = { title: "Soup & Co", logo: picture("logo.png", "") };
  const info = old
    ? broker.updateDraft(owner, old.id, look, { baseVersionId: old.versionId })
    : broker.createDraft(owner, "branding", look);
  broker.publish(owner, info.id);
  const doc = broker.createDraft(owner, "posts", {
    title: "Leek <3",
    slug: "leek",
    excerpt: "Warm",
    cover: picture("leek.png", "A leek"),
  });
  broker.publish(owner, doc.id);

  const csrf = /name="_csrf" value="([^"]+)"/.exec(await open("/admin/subscribers/look"))?.[1];
  const give = (path: string, fields: Record<string, string>) => {
    const body = new FormData();
    for (const [k, v] of Object.entries({ _csrf: csrf ?? "", ...fields })) body.append(k, v);
    return post(path, body);
  };
  const chosen = { logo: "1", pictures: "1", color: "#ffcc00", opening: "Hi <all>", footer: "Bye" };
  expect((await give("/admin/subscribers/look", { ...chosen, color: "red" })).status).toBe(422);
  expect((await give("/admin/subscribers/look", chosen)).status).toBe(303);
  // The rest of the settings stay.
  expect(broker.subscribers.settings()).toMatchObject({ perDay: 100, opening: "Hi <all>" });

  const shown = await open("/admin/subscribers/preview");
  for (const part of [
    "/logo.png",
    'alt="Soup &amp; Co"',
    "/leek.png",
    "Leek &lt;3",
    "Hi &lt;all&gt;",
  ])
    expect(shown).toContain(part);
  // Dark words on a light button.
  expect(shown).toContain("background:#ffcc00;color:#1f2421");

  letters = [];
  expect(await (await give("/admin/subscribers/test", {})).text()).toContain("We sent it to");
  expect(letters).toMatchObject([{ subject: "Leek <3" }]);

  letters = [];
  await pass(11);
  const html = letterBody(letters[0] as Letter).html;
  expect(html).toContain('src="https://example.com/media/');
  expect(html).toContain("/subscribe/stop?s=");
  expect(html).not.toContain("stop?you");
  expect(html).not.toContain("sam@");
});
