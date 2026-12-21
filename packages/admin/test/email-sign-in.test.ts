import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Broker, openDatabase, type Principal } from "@contentflurry/core";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { mountAdmin, ownerPrincipal, sessionCookie } from "../src/index.ts";

const site = "https://garden.example";
const sam = "sam@example.com";
let broker: Broker;
let app: Hono;
let time: number;
let owner: Principal;
let letters: { to: string; paragraphs: string[]; link?: { label: string; url: string } }[];

const mail = (signIn: boolean) =>
  broker.mail.save(owner, "s", {
    host: "smtp.example.com",
    port: 465,
    password: "p",
    fromAddress: "site@example.com",
    topics: [],
    signIn,
  });

beforeEach(() => {
  time = Date.now();
  letters = [];
  broker = new Broker({
    clock: () => new Date(time),
    db: openDatabase(":memory:"),
    mediaDir: mkdtempSync(join(tmpdir(), "cf-email-media-")),
  });
  owner = broker.principal(ownerPrincipal);
  app = new Hono();
  mountAdmin(app, {
    broker,
    secret: "s",
    agentId: "agent:claude-desktop",
    publicUrl: site,
    clock: () => time,
    sendMail: async (letter) => {
      letters.push(letter);
      return null;
    },
  });
  mail(true);
});

/** One browser. */
class Browser {
  session = "";
  async get(path: string) {
    return app.request(site + path, { headers: { cookie: this.session } });
  }
  async text(path: string) {
    return (await this.get(path)).text();
  }
  async send(path: string, fields: Record<string, string>, origin = site) {
    const res = await app.request(site + path, {
      method: "POST",
      body: new URLSearchParams(fields),
      headers: {
        cookie: this.session,
        "content-type": "application/x-www-form-urlencoded",
        origin,
        host: new URL(site).host,
      },
    });
    const set = res.headers.getSetCookie().find((s) => s.startsWith(`${sessionCookie}=`));
    if (set) this.session = set.split(";")[0] ?? "";
    return res;
  }
  async csrf() {
    return /name="_csrf" value="([^"]+)"/.exec(await this.text("/admin/account"))?.[1] ?? "";
  }
}
const handleIn = (text: string) => /name="handle" value="([^"]+)"/.exec(text)?.[1] ?? "";
const lastCode = () => /code is (\d{8})/.exec(letters.at(-1)?.paragraphs[0] ?? "")?.[1] ?? "";
const later = (minutes: number) => {
  time += minutes * 60_000;
};

/** The owner, signed in and confirmed, adds an address of their own. */
async function addAddress(email = sam) {
  const b = new Browser();
  b.session = `${sessionCookie}=${broker.sessions.start(owner.id)}`;
  const _csrf = await b.csrf();
  const asked = await (await b.send("/admin/account/email", { _csrf, email })).text();
  const res = await b.send("/admin/account/email/check", {
    _csrf,
    email,
    handle: handleIn(asked),
    code: lastCode(),
  });
  later(2);
  return { b, _csrf, res };
}
async function ask(b: Browser, email = sam) {
  const res = await b.send("/admin/sign-in/email", { email });
  return { status: res.status, text: await res.text() };
}

describe("signing in to the admin by email", () => {
  it("isn't there until someone turns it on", async () => {
    mail(false);
    const b = new Browser();
    expect(await b.text("/admin")).not.toContain("/admin/sign-in/email");
    expect((await ask(b)).status).toBe(404);
    expect((await b.get("/admin/sign-in/link?token=x")).status).toBe(404);
  });

  it("works with the code, for someone who added their address", async () => {
    const { res } = await addAddress(" Sam@Example.com");
    expect(res.headers.get("location")).toBe("/admin/account?done=email#email");
    const b = new Browser();
    expect(await b.text("/admin")).toContain("/admin/sign-in/email");
    const { text } = await ask(b);
    const wrong = await b.send("/admin/sign-in/code", {
      email: sam,
      handle: handleIn(text),
      code: "1",
    });
    expect([wrong.status, b.session]).toEqual([422, ""]);
    // Another browser with the code alone gets nowhere.
    const thief = new Browser();
    await thief.send("/admin/sign-in/code", { email: sam, handle: "x", code: lastCode() });
    expect(thief.session).toBe("");
    const handle = handleIn(await wrong.text());
    const ok = await b.send("/admin/sign-in/code", { email: sam, handle, code: lastCode() });
    expect(ok.headers.get("location")).toBe("/admin");
    expect(await b.text("/admin/account")).toContain(`You can sign in with <strong>${sam}`);
  });

  it("works with the link, only once its button is pressed, from the site's own address", async () => {
    await addAddress();
    await ask(new Browser());
    const url = new URL(letters.at(-1)?.link?.url ?? "");
    expect(url.origin).toBe(site);
    const phone = new Browser();
    for (const _ of [1, 2]) expect(await phone.text(url.pathname + url.search)).toContain(sam);
    const token = url.searchParams.get("token") ?? "";
    await phone.send("/admin/sign-in/link", { token }, "https://evil.example");
    expect(phone.session).toBe("");
    await phone.send("/admin/sign-in/link", { token });
    expect((await phone.get("/admin")).status).toBe(200);
    expect((await new Browser().send("/admin/sign-in/link", { token })).status).toBe(410);
  });

  it("never counts as confirming it's them", async () => {
    await addAddress();
    await ask(new Browser());
    const token = new URL(letters.at(-1)?.link?.url ?? "").searchParams.get("token") ?? "";
    const b = new Browser();
    await b.send("/admin/sign-in/link", { token });
    const p = broker.sessions.who(b.session.split("=")[1] ?? "");
    expect(p?.confirmed).toBe(false);
    // So a mailbox isn't enough to put another address in its place.
    const sent = letters.length;
    const _csrf = await b.csrf();
    const res = await b.send("/admin/account/email", { _csrf, email: "thief@example.com" });
    expect([res.status, letters.length]).toEqual([403, sent]);
  });

  it("says the same to everyone, and emails only who can sign in", async () => {
    await addAddress();
    const sent = letters.length;
    const same = async (email: string) => {
      const { status, text } = await ask(new Browser(), email);
      return [status, text.replaceAll(email, "X").replace(/name="handle" value="[^"]+"/, "")];
    };
    const known = await same(sam);
    expect(await same("nobody@example.com")).toEqual(known);
    expect(letters.slice(sent).map((l) => l.to)).toEqual([sam]);
    expect((await ask(new Browser(), "nonsense")).status).toBe(422);
  });

  it("doesn't let in someone who is paused or was removed", async () => {
    const made = broker.invites.create(owner, { name: "Kim", roles: ["editor"] });
    const { principal: kim } = broker.invites.accept(made);
    const { handle, mail: letter } = broker.emailSignIn.askToAdd(kim, "kim@example.com", "local");
    broker.emailSignIn.add(kim, handle, letter.code, "local");
    later(2);
    const early = broker.emailSignIn.ask("kim@example.com", "local");
    broker.staff.pause(owner, kim.id);
    const b = new Browser();
    const res = await b.send("/admin/sign-in/link", { token: early.mail?.link ?? "" });
    expect([res.status, b.session]).toEqual([403, ""]);
    later(2);
    expect(broker.emailSignIn.ask("kim@example.com", "local").mail).toBeNull();
    broker.staff.remove(owner, kim.id);
    expect(broker.emailSignIn.address(kim)).toBeNull();
  });

  it("keeps one person to an address, and says so only to who has the mailbox", async () => {
    await addAddress();
    const made = broker.invites.create(owner, { name: "Kim", roles: ["editor"] });
    const { principal: kim } = broker.invites.accept(made);
    const { handle, mail: letter } = broker.emailSignIn.askToAdd(kim, sam, "local");
    expect(() => broker.emailSignIn.add(owner, handle, letter.code, "local")).toThrow();
    later(2);
    const again = broker.emailSignIn.askToAdd(kim, sam, "local");
    expect(() => broker.emailSignIn.add(kim, again.handle, again.mail.code, "local")).toThrow(
      /already signs in/,
    );
  });

  it("deletes the address when they stop, or when it's turned off, and never logs it", async () => {
    const { b, _csrf } = await addAddress();
    expect(broker.staff.export(owner, owner.id).account.signInEmail).toBe(sam);
    await b.send("/admin/account/email/stop", { _csrf });
    expect(broker.emailSignIn.address(owner)).toBeNull();
    await addAddress();
    expect(broker.emailSignIn.address(owner)).toBe(sam);
    mail(false);
    expect(broker.emailSignIn.address(owner)).toBeNull();
    mail(true);
    later(60);
    await addAddress();
    broker.mail.remove(owner);
    expect(broker.emailSignIn.address(owner)).toBeNull();
    expect(JSON.stringify(broker.activity.find(owner, {}))).not.toContain(sam);
  });
});

it("gives the subscribers in a file that every WordPress email plugin reads", async () => {
  const me = new Browser();
  me.session = `${sessionCookie}=${broker.sessions.start(owner.id)}`;
  expect(await me.text("/admin/export")).not.toContain("Download subscribers");
  broker.subscribers.saveSettings(owner, {
    types: ["posts"],
    place: "footer",
    perDay: 100,
    heading: "New posts by email",
    intro: "",
    sendAt: "",
    opening: "",
    footer: "",
    color: "#2f6f5e",
    logo: true,
    pictures: true,
  });
  broker.subscribers.bringOver(owner, { emails: ["ben@example.com", "cy@example.com"] });
  const page = await me.text("/admin/export");
  expect(page).toContain("Your 2 email subscribers");
  const res = await me.send("/admin/export/subscribers", { _csrf: await me.csrf() });
  expect(res.headers.get("content-disposition")).toContain("subscribers-for-wordpress.csv");
  expect((await res.text()).trim().split("\n").sort()).toEqual([
    "Email",
    "ben@example.com",
    "cy@example.com",
  ]);
});

it("shows only the path before an address in the editor, not the site's name", async () => {
  const me = new Browser();
  me.session = `${sessionCookie}=${broker.sessions.start(owner.id)}`;
  const { id } = broker.createDraft(owner, "posts", { title: "Garlic", slug: "garlic" });
  expect(await me.text(`/admin/edit/${id}`)).toContain(
    '<span id="f-slug-before">/blog/</span><input id="f-slug"',
  );
});
