import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLoginLink, ownerPrincipal as owner } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Letter } from "../src/background/mail.ts";
import { createSite } from "../src/index.ts";

const origin = "http://localhost";
let site: Awaited<ReturnType<typeof createSite>>;
let letters: Letter[];
let post: string;

beforeEach(async () => {
  letters = [];
  const dir = mkdtempSync(join(tmpdir(), "cf-comment-pages-"));
  writeFileSync(join(dir, "contentflurry.config.ts"), "export default {};\n");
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
  broker.members.saveSettings(owner, { join: "anyone", helpAddress: "", waitDays: 3 });
  broker.comments.saveSettings(owner, { types: ["posts"], approve: "first" });
  const doc = broker.createDraft(owner, "posts", { title: "Hello", slug: "hello" });
  broker.publish(owner, doc.id);
  post = doc.id;
});
afterEach(() => site.close());

class Browser {
  cookies = new Map<string, string>();
  async send(path: string, fields?: Record<string, string>, from: string | null = origin) {
    const res = await site.app.request(path, {
      ...(fields ? { method: "POST", body: new URLSearchParams(fields) } : {}),
      headers: {
        host: "localhost",
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(fields && from ? { origin: from } : {}),
      },
    });
    for (const set of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(set) ?? [];
      if (/max-age=0/i.test(set)) this.cookies.delete(name ?? "");
      else this.cookies.set(name ?? "", value ?? "");
    }
    return res;
  }
  text = async (path: string) => (await this.send(path)).text();
  async signIn(email: string, next = "/account") {
    await this.send("/account/code", { email, next });
    const code = /\b\d{8}\b/.exec(letters.at(-1)?.paragraphs.join(" ") ?? "")?.[0] ?? "";
    return this.send("/account/code/check", { code });
  }
}
const at = (res: Response) => res.headers.get("location") ?? "";
const path = () => site.broker.comments.writing(post).path;

describe("comments on the site", () => {
  it("lets a visitor write first, confirm their address, and then post", async () => {
    const sam = new Browser();
    const page = await sam.text(path());
    expect(page).toContain("Write the first comment");
    // No script of any kind, only the description for search engines.
    expect(page.replace(/<script type="application\/ld\+json">/g, "")).not.toContain("<script");
    const asked = await sam.send("/account/comment", {
      on: post,
      name: "Sam",
      text: "Lovely <i>post</i>",
    });
    expect(at(asked)).toBe(
      `/account/sign-in?next=${encodeURIComponent(`/account/comment?on=${post}`)}`,
    );
    // Nothing is kept until they've confirmed.
    expect(site.broker.comments.list(owner).counts.waiting).toBe(0);
    expect(await sam.text(at(asked))).toContain("Your comment is ready");
    await sam.signIn("sam@example.com", `/account/comment?on=${post}`);
    const ready = await sam.text(`/account/comment?on=${post}`);
    expect(ready).toContain("Post your comment?");
    expect(ready).toContain("Lovely &lt;i&gt;post&lt;/i&gt;");
    expect(ready).toContain('value="Sam"');
    const sent = await sam.send("/account/comment", {
      on: post,
      to: "",
      name: "Sam",
      text: "Lovely <i>post</i>",
    });
    expect(at(sent)).toBe(`/account/comment/waiting?on=${post}`);
    expect(await sam.text(at(sent))).toContain("once someone here has approved it");
    expect(await new Browser().text(path())).not.toContain("Lovely");

    site.broker.comments.approve(owner, site.broker.comments.list(owner).comments[0]?.id ?? "");
    const live = await new Browser().text(path());
    expect(live).toContain("Lovely &lt;i>post&lt;/i>");
    expect(live).toContain("Sam");
    expect(live).not.toContain("sam@example.com");

    const next = await sam.send("/account/comment", { on: post, name: "", text: "And another" });
    expect(at(next)).toMatch(new RegExp(`^${path()}#comment-`));
    expect(await new Browser().text(path())).toContain("Reader");
  });

  it("keeps what someone typed when it can't be posted, and says why", async () => {
    const sam = new Browser();
    const res = await sam.send("/account/comment", {
      on: post,
      name: "sam@example.com",
      text: "My long thoughts",
    });
    expect(res.status).toBe(422);
    const text = await res.text();
    expect(text).toContain("The name looks like an email address");
    expect(text).toContain("My long thoughts");
    // Whatever it answered is gone, but the page is still there.
    const orphan = await sam.send("/account/comment", {
      on: post,
      to: "nope",
      name: "",
      text: "Kept",
    });
    expect(await orphan.text()).toContain("Kept");
    expect((await sam.send("/account/comment?on=nope")).status).toBe(404);
  });

  it("takes forms from this site only", async () => {
    const sam = new Browser();
    await sam.signIn("sam@example.com");
    for (const from of ["https://evil.example", null])
      expect(
        (await sam.send("/account/comment", { on: post, name: "", text: "Hi" }, from)).status,
      ).toBe(403);
    expect(site.broker.comments.list(owner).counts.waiting).toBe(0);
  });

  it("doesn't give away the title of a page for members", async () => {
    site.broker.sharing.setAudience(owner, post, "members");
    const res = await new Browser().send(`/account/comment?on=${post}`);
    expect(at(res)).toContain("/account/sign-in");
  });

  it("lets a member see and delete their own", async () => {
    const sam = new Browser();
    await sam.signIn("sam@example.com");
    await sam.send("/account/comment", { on: post, name: "Sam", text: "Oops" });
    const list = await sam.text("/account/comments");
    expect(list).toContain("Waiting to be approved");
    const id = /delete\?id=([\w-]+)/.exec(list)?.[1] ?? "";
    const ask = await sam.text(`/account/comments/delete?id=${id}`);
    const _csrf = /name="_csrf" value="([^"]+)"/.exec(ask)?.[1] ?? "";
    expect((await sam.send("/account/comments/delete", { id })).status).toBe(403);
    expect(at(await sam.send("/account/comments/delete", { id, _csrf }))).toContain("done=deleted");
    expect(await sam.text("/account/comments")).toContain("You haven't written any");
  });
});

describe("answers and changes", () => {
  const formOn = async (b: Browser, page: string) =>
    /name="_csrf" value="([^"]+)"/.exec(await b.text(page))?.[1] ?? "";

  it("emails about an answer, with a link that stops it without signing in", async () => {
    const { broker } = site;
    const ann = new Browser();
    await ann.signIn("ann@example.com");
    await ann.send("/account/comment", { on: post, name: "Ann", text: "A question" });
    const id = broker.comments.list(owner).comments[0]?.id ?? "";
    broker.comments.approve(owner, id);
    const sam = new Browser();
    await sam.signIn("sam@example.com");
    await sam.send("/account/comment", { on: post, name: "Sam", text: "Hi" });
    broker.comments.approve(owner, broker.comments.list(owner).comments[0]?.id ?? "");
    await sam.send("/account/comment", { on: post, to: id, name: "Sam", text: "The answer" });
    const letter = await vi.waitFor(() => {
      const last = letters.at(-1);
      expect(last?.stop).toBeDefined();
      return last;
    });
    expect(letter).toMatchObject({
      to: "ann@example.com",
      subject: "Sam answered your comment on “Hello”",
      link: { url: expect.stringMatching(/\/blog\/hello#comment-/) },
    });
    expect(JSON.stringify(letter)).not.toContain("The answer");

    const url = new URL(letter?.stop?.url ?? "");
    const stop = url.pathname + url.search;
    const anyone = new Browser();
    expect(await anyone.text(stop)).toContain("Stop emails about answers?");
    const hears = () => broker.members.list(owner, { q: "ann@" }).members[0]?.answers;
    expect(hears()).toBe(true);
    expect((await anyone.send(stop.replace(/t=./, "t=x"), {})).status).toBe(410);
    expect(hears()).toBe(true);
    // A mail app's own button sends no origin.
    const pressed = await anyone.send(stop, { "List-Unsubscribe": "One-Click" }, null);
    expect(pressed.status).toBe(200);
    expect(hears()).toBe(false);
    const _csrf = await formOn(ann, "/account/comments");
    await ann.send("/account/comments/answers", { _csrf, on: "1" });
    expect(hears()).toBe(true);
  });

  it("lets a member change their own, and keeps what they typed when it can't be", async () => {
    const sam = new Browser();
    await sam.signIn("sam@example.com");
    await sam.send("/account/comment", { on: post, name: "Sam", text: "Helo" });
    const id = site.broker.comments.list(owner).comments[0]?.id ?? "";
    site.broker.comments.approve(owner, id);
    const edit = `/account/comments/edit?id=${id}`;
    expect(await sam.text(edit)).toContain("Helo");
    const _csrf = await formOn(sam, edit);
    const save = (text: string, name = "Sam") =>
      sam.send("/account/comments/edit", { _csrf, id, name, text });
    const wrong = await save("Hello there", "sam@example.com");
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain("Hello there");
    expect(at(await save("Hello"))).toBe("/account/comments?done=edited");
    expect(await sam.text(path())).toMatch(/comment-edited">Edited/);
    expect(at(await save("See www.example.com"))).toBe("/account/comments?done=waiting");
    expect(await sam.text(path())).not.toContain("www.example.com");
  });
});

describe("comments in the admin", () => {
  const admin = async () => {
    const b = new Browser();
    const link = createLoginLink(site.secret, "");
    await b.send(link.startsWith("http") ? new URL(link).pathname + new URL(link).search : link);
    return b;
  };
  const press = async (
    b: Browser,
    page: string,
    action: string,
    fields: Record<string, string> = {},
  ) => {
    const _csrf = /name="_csrf" value="([^"]+)"/.exec(await b.text(page))?.[1] ?? "";
    return b.send(action, { _csrf, ...fields });
  };
  const write = async (text: string, name = "Sam") => {
    const sam = new Browser();
    await sam.signIn("sam@example.com");
    await sam.send("/account/comment", { on: post, name, text });
    return site.broker.comments.list(owner).comments[0]?.id ?? "";
  };

  it("shows what waits, approves it, answers it and removes it", async () => {
    const b = await admin();
    const id = await write("Is <b>this</b> on?");
    expect(await b.text("/admin")).toContain("A comment is waiting");
    const list = await b.text("/admin/comments");
    expect(list).toContain("Is &lt;b&gt;this&lt;/b&gt; on?");
    expect(list).toContain("First comment");
    expect(list).not.toContain("sam@example.com");
    expect(at(await press(b, "/admin/comments", `/admin/comments/${id}/approve`))).toContain(
      "/admin/comments",
    );
    expect(await b.text(path())).toContain("Is &lt;b>this&lt;/b> on?");
    await press(b, "/admin/comments", `/admin/comments/${id}/reply`, { text: "It is." });
    const live = await b.text(path());
    expect(live).toContain("It is.");
    expect(live).toContain('<span class="comment-badge">Author</span>');
    await press(b, "/admin/comments", `/admin/comments/${id}/remove`);
    expect(await b.text(path())).toContain("This comment was removed.");
    expect(await b.text("/admin/comments?show=removed")).toContain("Put back");
  });

  it("shows the name someone chose for themselves, on posts and replies", async () => {
    const b = await admin();
    const id = await write("Who wrote this?");
    await press(b, "/admin/comments", `/admin/comments/${id}/reply`, { text: "Me." });
    const before = await b.text(path());
    expect(before).toContain("By Owner");
    expect(before).not.toContain('"author":');
    expect(
      at(await press(b, "/admin/account", "/admin/account/name", { publicName: "Riya <Rao>" })),
    ).toContain("done=public-name");
    const live = await b.text(path());
    expect(live).toContain("By Riya &lt;Rao>");
    expect(live).toContain('"author":{"@type":"Person","name":"Riya \\u003cRao>"}');
    expect(live).toContain('<strong class="comment-name">Riya &lt;Rao></strong>');
    const long = await press(b, "/admin/account", "/admin/account/name", {
      publicName: "x".repeat(61),
    });
    expect(long.status).toBe(422);
  });

  it("is set up on a page that says what it does", async () => {
    site.broker.comments.turnOff(owner);
    const b = await admin();
    expect(await b.text("/admin/comments")).toContain("Turn on comments");
    const wrong = await press(b, "/admin/comments", "/admin/comments/settings", {
      approve: "every",
    });
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain("at least one kind of page");
    await press(b, "/admin/comments", "/admin/comments/settings", {
      type: "posts",
      approve: "every",
    });
    expect(site.broker.comments.settings()).toEqual({ types: ["posts"], approve: "every" });
  });

  it("closes comments on one page from its editor", async () => {
    const b = await admin();
    expect(await b.text(`/admin/edit/${post}`)).toContain("Stop new comments");
    const live = path();
    await press(b, `/admin/edit/${post}`, `/admin/comments-on/${post}/close`);
    expect(await b.text(live)).not.toContain('action="/account/comment"');
    expect(await b.text(`/admin/edit/${post}`)).toContain("Take comments again");
  });

  it("deletes what someone wrote on the old site when they ask", async () => {
    const row = { on: post, to: null, name: "", at: "2020-01-01T00:00:00.000Z", role: null };
    const old = (key: string) => ({ ...row, key, text: key, email: `${key}@example.com` });
    site.broker.comments.bringIn(owner, "old.example", [old("ann"), old("sam")]);
    const b = await admin();
    const settings = "/admin/comments/settings";
    expect(await b.text(settings)).toContain("2 comments still have the email address");
    const done = await press(b, settings, "/admin/comments/addresses", {
      address: "ann@example.com",
    });
    expect(await b.text(at(done))).toContain("1 old comment was deleted");
    expect(at(await press(b, settings, "/admin/comments/addresses/all"))).toContain("forgotten");
    expect(await b.text(settings)).not.toContain("Addresses from your old site");
  });
});
