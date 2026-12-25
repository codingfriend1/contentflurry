import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, type MemberMailKind, readEnv } from "@contentflurry/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SoftAuthenticator } from "../../admin/test/soft-authenticator.ts";
import { type Letter, letterBody } from "../src/background/mail.ts";
import { createSite } from "../src/index.ts";
import { memberLetter } from "../src/members/member-letters.ts";
import { safeReturn } from "../src/members/member-pages.ts";
import { memberCss } from "../src/members/member-styles.ts";

const origin = "http://localhost";
const sam = "sam@example.com";
let site: Awaited<ReturnType<typeof createSite>>;
let letters: Letter[];
let failing: string | null;
const owner = ownerPrincipal;

beforeEach(async () => {
  // Before the site starts, so everything in it follows the same clock.
  vi.useFakeTimers({ toFake: ["Date"] });
  letters = [];
  failing = null;
  const dir = mkdtempSync(join(tmpdir(), "cf-member-pages-"));
  writeFileSync(join(dir, "contentflurry.config.ts"), "export default {};\n");
  site = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
    {
      backups: false,
      mail: async (_account, letter) => {
        if (!failing) letters.push(letter);
        return failing;
      },
    },
  );
  site.broker.principal(owner);
  site.broker.mail.save(owner, site.secret, {
    host: "smtp.example.com",
    port: 465,
    password: "pw",
    fromAddress: "site@example.com",
    topics: ["access"],
  });
  site.broker.members.saveSettings(owner, {
    join: "anyone",
    helpAddress: "help@example.com",
    waitDays: 3,
  });
});
afterEach(() => {
  vi.useRealTimers();
  site.close();
});

/** A browser: keeps its cookies, sends where its forms come from, and follows redirects when asked. */
class Visitor {
  cookies = new Map<string, string>();
  async send(path: string, init: RequestInit = {}) {
    const res = await site.app.request(path, {
      ...init,
      headers: {
        host: "localhost",
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(init.headers ?? {}),
      },
    });
    for (const set of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(set) ?? [];
      if (/max-age=0/i.test(set)) this.cookies.delete(name ?? "");
      else this.cookies.set(name ?? "", value ?? "");
    }
    return res;
  }
  get = (path: string) => this.send(path);
  text = async (path: string) => (await this.get(path)).text();
  async post(path: string, fields: Record<string, string> = {}, from: string | null = origin) {
    return this.send(path, {
      method: "POST",
      body: new URLSearchParams(fields),
      headers: from === null ? {} : { origin: from },
    });
  }
  /** Fill in the form on `page` that posts to `action`. */
  async submit(page: string, action: string, fields: Record<string, string> = {}) {
    const text = await this.text(page);
    const form = [...text.matchAll(/<form[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)].find(
      (m) => m[1] === action,
    );
    if (!form) throw new Error(`No form for ${action} on ${page}: ${text.slice(-1500)}`);
    const filled = Object.fromEntries(
      [...(form[2] ?? "").matchAll(/type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [
        m[1],
        m[2]?.replaceAll("&amp;", "&") ?? "",
      ]),
    );
    return this.post(action, { ...filled, ...fields });
  }
  async signIn(email = sam, next = "/account") {
    const asked = await this.post("/account/code", { email, next });
    expect(asked.headers.get("location")).toBe("/account/code");
    return this.post("/account/code/check", { code: lastCode() });
  }
  csrf = async (page = "/account") =>
    /name="_csrf" value="([^"]+)"/.exec(await this.text(page))?.[1] ?? "";
  async addPasskey(key: SoftAuthenticator) {
    const _csrf = await this.csrf();
    const { options } = await (
      await this.post("/account/passkey/register/options", { _csrf })
    ).json();
    return this.post("/account/passkey/register", {
      _csrf,
      name: "My phone",
      credential: JSON.stringify(key.create(options)),
    });
  }
  async usePasskey(key: SoftAuthenticator, purpose = "signin", next = "/account") {
    const { options } = await (await this.post(`/account/passkey/${purpose}/options`)).json();
    return this.post(`/account/passkey/${purpose}`, {
      next,
      credential: JSON.stringify(key.get(options)),
    });
  }
}
const lastCode = () =>
  /code is (\d{8})/.exec(letters.at(-1)?.paragraphs.join(" ") ?? "")?.[1] ?? "";
const settle = (subject: RegExp) =>
  vi.waitFor(() => expect(letters.map((l) => l.subject).join()).toMatch(subject));
const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);

describe("signing in", () => {
  it("offers a code and a passkey to everyone, and says the same to everyone", async () => {
    const page = await new Visitor().text("/account/sign-in");
    expect(page).toContain("Sign in by email");
    expect(page).toContain("Use a passkey");
    const known = new Visitor();
    await known.signIn();
    later(2);
    const answers = [];
    for (const email of [sam, "nobody@example.com"]) {
      const v = new Visitor();
      const res = await v.post("/account/code", { email });
      answers.push([res.status, (await v.text("/account/code")).replaceAll(email, "X")]);
    }
    expect(answers[0]).toEqual(answers[1]);
  });

  it("signs in with the code from the email, offers a passkey once, and goes where they were going", async () => {
    const v = new Visitor();
    const res = await v.signIn(sam, "/news?page=2");
    expect(res.headers.get("location")).toBe("/account/passkey?welcome&next=%2Fnews%3Fpage%3D2");
    expect(await v.text("/account/passkey?welcome&next=%2Fnews%3Fpage%3D2")).toMatch(
      /href="\/news\?page=2">Skip for now/,
    );
    expect(letters[0]).toMatchObject({ to: sam, replyTo: "help@example.com" });
    expect(await v.text("/account")).toContain(sam);
    expect(v.cookies.has("cf_member_code")).toBe(false);
  });

  it("signs in with the link from the email, on any device, only once its button is pressed", async () => {
    const asking = new Visitor();
    await asking.post("/account/code", { email: sam, next: "/news" });
    const url = new URL(letters.at(-1)?.link?.url ?? "");
    const there = url.pathname + url.search;
    const phone = new Visitor();
    for (const _ of [1, 2]) expect(await phone.text(there)).toContain(sam);
    expect((await phone.get("/account")).status).toBe(303);
    const fields = { token: url.searchParams.get("token") ?? "", next: "//evil.example" };
    expect((await phone.post("/account/link", fields, "https://evil.example")).status).toBe(403);
    const res = await phone.submit(there, "/account/link");
    expect(res.headers.get("location")).toBe("/news");
    expect(await phone.text("/account")).toContain(sam);
    // Opened again later, it goes where it went. Anywhere else, it has stopped working, and so has the code.
    expect((await phone.get(there)).headers.get("location")).toBe("/news");
    expect((await asking.get(there)).status).toBe(410);
    expect((await asking.post("/account/link", fields)).status).toBe(410);
    expect((await asking.post("/account/code/check", { code: lastCode() })).status).toBe(422);
  });

  it("sends redirects that nothing on the way may keep, or a guest's would loop a member", async () => {
    const guest = await new Visitor().get("/account");
    expect(guest.headers.get("location")).toBe("/account/sign-in?next=%2Faccount");
    const v = new Visitor();
    await v.signIn();
    const member = await v.get("/account/sign-in?next=%2Faccount");
    expect(member.headers.get("location")).toBe("/account");
    const link = new URL(createLoginLink(site.secret, origin));
    const admin = await new Visitor().get(link.pathname + link.search);
    for (const res of [guest, member, admin]) {
      expect(res.status).toBeLessThan(400);
      expect(res.status).toBeGreaterThanOrEqual(300);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("only works in the browser that asked, and never over a form from another site", async () => {
    const v = new Visitor();
    await v.post("/account/code", { email: sam });
    const thief = new Visitor();
    expect(
      (await thief.post("/account/code/check", { code: lastCode() })).headers.get("location"),
    ).toBe("/account/sign-in");
    for (const from of ["https://evil.example", "null", null])
      expect((await v.post("/account/code/check", { code: lastCode() }, from)).status).toBe(403);
    const wrong = await v.post("/account/code/check", { code: "1" });
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain('aria-invalid="true"');
  });

  it("says when the email couldn't be sent", async () => {
    failing = "refused";
    const res = await new Visitor().post("/account/code", { email: sam });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("The email couldn");
  });

  it("goes only to pages on this site", () => {
    for (const bad of [
      "//evil.example",
      "https://evil.example",
      "/\\evil",
      "x",
      "/account/sign-out",
      "/a b",
      undefined,
    ])
      expect(safeReturn(bad)).toBe("/account");
    expect(safeReturn("/private?x=1")).toBe("/private?x=1");
  });

  it("isn't there at all while members are off", async () => {
    site.broker.members.turnOff(owner);
    for (const path of ["/account", "/account/sign-in", "/account/style.css"])
      expect((await new Visitor().get(path)).status).toBe(404);
    expect((await new Visitor().post("/account/code", { email: sam })).status).toBe(404);
  });

  it("never opens the admin, and can't be framed, stored or reached by scripts", async () => {
    const v = new Visitor();
    const res = await v.signIn();
    const cookie = res.headers.getSetCookie().find((s) => s.startsWith("cf_member=")) ?? "";
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    v.cookies.set("cf_session", v.cookies.get("cf_member") ?? "");
    expect((await v.get("/admin")).status).not.toBe(200);
    const { headers } = await v.get("/account");
    expect(headers.get("cache-control")).toBe("no-store");
    expect(headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(headers.get("content-security-policy")).not.toContain("unsafe");
  });
});

describe("their account", () => {
  it("adds a passkey, signs in with it, and turns codes off and on", async () => {
    const v = new Visitor();
    await v.signIn();
    const key = new SoftAuthenticator();
    expect(await (await v.addPasskey(key)).json()).toEqual({ next: "/account?done=passkey" });
    expect((await v.submit("/account/by-email", "/account/by-email")).headers.get("location")).toBe(
      "/account?done=email-off",
    );
    const other = new Visitor();
    expect(await (await other.usePasskey(key, "signin", "/news")).json()).toEqual({
      next: "/news",
    });
    expect(await other.text("/account")).toContain('Sign in by email <span class="state">Off');
    // The last passkey stays while signing in by email is off.
    const id = encodeURIComponent(
      site.broker.members.passkeys({
        id: site.broker.members.list(owner).members[0]?.id ?? "",
      })[0]?.id ?? "",
    );
    const removed = await other.submit(
      `/account/passkey/remove?id=${id}`,
      "/account/passkey/remove",
    );
    expect(removed.status).toBe(422);
    await other.submit("/account/by-email", "/account/by-email");
    expect(
      (await other.submit(`/account/passkey/remove?id=${id}`, "/account/passkey/remove")).status,
    ).toBe(303);
    const stranger = await new Visitor().usePasskey(new SoftAuthenticator());
    expect(stranger.status).toBe(401);
  });

  it("asks them to confirm before a change, then brings them back to it", async () => {
    const v = new Visitor();
    await v.signIn();
    later(11);
    for (const path of [
      "/account/email",
      "/account/by-email",
      "/account/delete",
      "/account/data",
      "/account/passkey",
    ])
      expect((await v.get(path)).headers.get("location")).toBe(
        `/account/confirm?next=${encodeURIComponent(path)}`,
      );
    const _csrf = await v.csrf();
    expect((await v.post("/account/delete", { _csrf })).headers.get("location")).toContain(
      "/account/confirm",
    );
    await v.submit("/account/confirm?next=%2Faccount%2Femail", "/account/confirm");
    const ok = await v.post("/account/code/check", { code: lastCode() });
    expect(ok.headers.get("location")).toBe("/account/email");
    expect((await v.get("/account/email")).status).toBe(200);
  });

  it("names a passkey, and signs out everywhere but here", async () => {
    const [here, there] = [new Visitor(), new Visitor()];
    await here.signIn();
    later(2);
    await there.signIn();
    await here.addPasskey(new SoftAuthenticator());
    await here.submit("/account", "/account/passkey/rename", { name: "My <phone>" });
    expect(await here.text("/account")).toContain("My &lt;phone&gt;");
    expect((await there.get("/account")).status).toBe(200);
    await here.submit("/account", "/account/sign-out/others");
    expect((await here.get("/account")).status).toBe(200);
    expect((await there.get("/account")).headers.get("location")).toContain("/account/sign-in");
  });

  it("sends a new code when the first one doesn't arrive", async () => {
    const v = new Visitor();
    await v.post("/account/code", { email: sam, next: "/account" });
    const first = lastCode();
    const soon = await v.submit("/account/code", "/account/code/again");
    expect(await soon.text()).toContain("a minute");
    expect(letters).toHaveLength(1);
    later(2);
    await v.submit("/account/code", "/account/code/again");
    expect(letters).toHaveLength(2);
    expect(lastCode()).not.toBe(first);
    const old = await v.post("/account/code/check", { code: first });
    expect(old.status).toBe(422);
    expect((await v.post("/account/code/check", { code: lastCode() })).status).toBe(303);
  });

  it("confirms with a passkey too", async () => {
    const v = new Visitor();
    await v.signIn();
    const key = new SoftAuthenticator();
    await v.addPasskey(key);
    later(11);
    expect(await (await v.usePasskey(key, "confirm", "/account/delete")).json()).toEqual({
      next: "/account/delete",
    });
    expect((await v.get("/account/delete")).status).toBe(200);
  });

  it("moves to a new address with a code sent there, and tells the old one", async () => {
    const v = new Visitor();
    await v.signIn();
    await v.submit("/account/email", "/account/email", { email: "new@example.com" });
    expect(letters.at(-1)?.to).toBe("new@example.com");
    const res = await v.post("/account/code/check", { code: lastCode() });
    expect(res.headers.get("location")).toBe("/account?done=address");
    await settle(/new email address/);
    expect(letters.at(-1)?.to).toBe(sam);
    expect(await v.text("/account")).toContain("new@example.com");
  });

  it("refuses a form without its token", async () => {
    const v = new Visitor();
    await v.signIn();
    for (const path of [
      "/account/delete",
      "/account/by-email",
      "/account/sign-out",
      "/account/data",
    ])
      expect((await v.post(path, { _csrf: "nope" })).status).toBe(403);
    expect((await v.get("/account")).status).toBe(200);
  });

  it("downloads their data, signs out, and deletes the account", async () => {
    const v = new Visitor();
    await v.signIn();
    const file = await v.submit("/account/data", "/account/data");
    expect(file.headers.get("content-disposition")).toContain("my-account.json");
    expect((await file.json()).account.email).toBe(sam);
    expect((await v.submit("/account", "/account/sign-out")).headers.get("location")).toBe("/");
    expect((await v.get("/account")).headers.get("location")).toBe(
      "/account/sign-in?next=%2Faccount",
    );
    later(2);
    await v.signIn();
    const gone = await v.submit("/account/delete", "/account/delete");
    expect(await gone.text()).toContain("Your account is deleted");
    expect(v.cookies.has("cf_member")).toBe(false);
    expect(site.broker.members.list(owner).total).toBe(0);
  });
});

describe("a lost passkey", () => {
  it("looks the same on screen, and the email's button asks for help", async () => {
    const v = new Visitor();
    await v.signIn();
    await v.addPasskey(new SoftAuthenticator());
    await v.submit("/account/by-email", "/account/by-email");
    await settle(/Signing in by email is off/);
    later(2);
    const lost = new Visitor();
    await lost.post("/account/code", { email: sam });
    expect(await lost.text("/account/code")).toContain("Type in the code from it");
    const letter = letters.findLast((l) => l.link?.label === "I lost my passkey");
    expect(letter?.paragraphs.join(" ")).not.toMatch(/\d{8}/);
    const link = new URL(letter?.link?.url ?? "");
    const path = link.pathname + link.search;
    const id = link.searchParams.get("m") ?? "";
    const help = () => site.broker.members.get(owner, id)?.help;
    expect(await lost.text(path)).toContain("we wait 3 days");
    expect(help()).toBeNull();
    expect((await lost.get(path.replace(/t=./, "t=x"))).status).toBe(410);
    expect(await (await lost.submit(path, "/account/help")).text()).toContain(
      "We got your request",
    );
    expect(help()).not.toBeNull();
    // The real owner, still signed in somewhere, sees it and stops it.
    expect(await v.text("/account")).toContain("Someone asked for help getting in");
    await v.submit("/account", "/account/help/stop");
    expect(help()).toBeNull();
    later(25 * 60);
    expect((await lost.get(path)).status).toBe(410);
  });
});

describe("emails and looks", () => {
  it("has words for every kind of email", () => {
    const kinds: MemberMailKind[] = [
      "code",
      "confirm",
      "newAddress",
      "addressTaken",
      "noAccount",
      "signIn",
      "banned",
      "help",
      "added",
      "passkeyAdded",
      "passkeyRemoved",
      "passkeysRemovedByStaff",
      "addressChanged",
      "emailOff",
      "emailOn",
      "helpAsked",
      "helpCancelled",
      "helpAccepted",
      "helpRefused",
      "signedOutByStaff",
      "bannedNow",
      "unbanned",
      "deleted",
      "deletedByStaff",
      "answered",
    ];
    for (const kind of kinds) {
      const letter = memberLetter(
        {
          id: 1,
          attempts: 0,
          to: sam,
          kind,
          data: {
            code: "12345678",
            memberId: "m",
            newAddress: "n@example.com",
            readyAt: "2026-01-04T00:00:00.000Z",
            title: "Hello",
            path: "/hello#comment-1",
          },
        } as never,
        {
          name: "Garden",
          url: origin,
          waitDays: 3,
          helpUrl: (id) => `${origin}/account/help?m=${id}`,
          stopUrl: (id) => `${origin}/account/answers/stop?m=${id}`,
        },
      );
      const body = JSON.stringify(letterBody(letter));
      expect(`${letter.subject} ${body}`).toContain("Garden");
      expect(body).not.toMatch(/undefined|Invalid Date/);
    }
  });

  it("takes only colors and fonts from the theme", () => {
    const css = memberCss(
      ":root { --cf-color-text: #111; --measure: 4rem; --cf-font-ui: Arial; } input { display: none }",
      ":root{--cf-color-accent:#00f}\n",
    );
    expect(css).toMatch(/^:root\{--cf-color-text: #111;--cf-font-ui: Arial;\}/);
    expect(css).toContain("--cf-color-accent:#00f");
    expect(css).not.toContain("display: none");
    expect(css).not.toContain("--measure");
  });
});

describe("managing members in the admin", () => {
  /** Someone signed in to the admin: the owner, or a person with only the roles given. */
  const staff = async (roles?: Parameters<typeof site.broker.invites.create>[1]["roles"]) => {
    const v = new Visitor();
    if (roles) {
      const token = site.broker.invites.create(owner, { name: "Ana", roles, teams: [] });
      const res = await v.post(`/admin/invite/${token}`, { name: "Ana" });
      expect(res.headers.get("location")).toBe("/admin/account?welcome=1");
    } else {
      const link = new URL(createLoginLink(site.secret, origin));
      await v.get(link.pathname + link.search);
    }
    return v;
  };
  /** Emails waiting for the next round of sending. */
  const told = () => {
    const kinds: string[] = [];
    const { members } = site.broker;
    for (let m = members.takeMail(); m; m = members.takeMail()) kinds.push(m.kind);
    return kinds;
  };
  const memberId = () => site.broker.members.list(owner).members[0]?.id ?? "";

  it("turns members on and changes how they work", async () => {
    site.broker.members.turnOff(owner);
    const v = await staff();
    expect(await v.text("/admin/members")).toContain("Turn on members");
    const bad = await v.submit("/admin/members", "/admin/members/settings", {
      join: "added",
      wait: "7",
      help: "nope",
    });
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain("isn't an email address".replaceAll("'", "&#39;"));
    await v.submit("/admin/members", "/admin/members/settings", {
      join: "added",
      wait: "7",
      help: "",
    });
    expect(site.broker.members.settings()).toEqual({ join: "added", waitDays: 7, helpAddress: "" });
    expect(await v.text("/admin/members")).toContain("No members yet");
  });

  it("adds, finds, bans and deletes a member", async () => {
    const v = await staff();
    await v.submit("/admin/members/add", "/admin/members/add", { email: "Kim@example.com" });
    expect(told()).toEqual(["added"]);
    const twice = await v.submit("/admin/members/add", "/admin/members/add", {
      email: "kim@example.com",
    });
    expect(await twice.text()).toContain("already a member");
    expect(await v.text("/admin/members?q=kim")).toContain("kim@example.com");
    expect(await v.text("/admin/members?q=zoe")).toContain("Nobody matches");
    const at = `/admin/members/${memberId()}`;
    await v.submit(at, `${at}/ban`);
    expect(await v.text("/admin/members?show=banned")).toContain("kim@example.com");
    await v.submit(at, `${at}/unban`);
    expect((await (await v.submit(at, `${at}/data`)).json()).account.email).toBe("kim@example.com");
    await v.submit(at, `${at}/delete`);
    expect(site.broker.members.list(owner).total).toBe(0);
    expect((await v.get(at)).status).toBe(404);
  });

  it("shows a request for help, and lets them back in only after the wait", async () => {
    const sams = new Visitor();
    await sams.signIn();
    await sams.addPasskey(new SoftAuthenticator());
    await sams.submit("/account/by-email", "/account/by-email");
    const id = memberId();
    site.broker.members.askForHelp(id);
    const at = `/admin/members/${id}`;
    const v = await staff();
    expect(await v.text("/admin")).toContain("A member needs");
    const waiting = await v.text(at);
    expect(waiting).toContain("Waiting to be let back in");
    expect(waiting).not.toContain(`${at}/accept`);
    later(3 * 1440 + 1);
    const again = await staff();
    await again.submit(at, `${at}/accept`);
    expect(site.broker.members.get(owner, id)).toMatchObject({ byEmail: true, help: null });
    expect(told()).toContain("helpAccepted");
  });

  it("can be someone's whole job, and stays closed to everyone else", async () => {
    await new Visitor().signIn();
    const at = `/admin/members/${memberId()}`;
    const editor = await staff(["editor"]);
    expect(await editor.text("/admin")).not.toContain("/admin/members");
    for (const path of ["/admin/members", "/admin/members/add", at])
      expect((await editor.get(path)).status).toBe(403);

    const role = site.broker.roles.create(owner, {
      name: "Account manager",
      permissions: [
        {
          can: ["see", "create", "write", "delete"],
          tables: ["members"],
          fields: ["all"],
          whose: "any",
          if: true,
        },
      ],
    }).id;
    const manager = await staff([role]);
    const home = await manager.text("/admin");
    expect(home).toContain('href="/admin/members"');
    expect(home).not.toContain('href="/admin/staff"');
    expect(await manager.text("/admin/members")).not.toContain("/admin/members/settings");
    expect((await manager.get("/admin/staff")).status).toBe(403);
    await manager.submit(at, `${at}/signout`);
    expect(told()).toEqual(["signedOutByStaff"]);
    later(2);
    await manager.submit(at, `${at}/signin`);
    expect(told().at(-1)).toBe("signIn");
    const csrf = await manager.csrf("/admin/members/add");
    expect((await manager.post("/admin/members/off", { _csrf: csrf })).status).toBe(403);
  });
});

describe("pages only members can open", () => {
  const page = (slug: string, body: string, members = true, more = {}) => {
    const doc = site.broker.createDraft(owner, "posts", {
      title: `Title ${slug}`,
      slug,
      excerpt: body,
      ...more,
    });
    if (members) site.broker.sharing.setAudience(owner, doc.id, "members");
    site.broker.publish(owner, doc.id);
    return { id: doc.id, path: `/blog/${slug}` };
  };

  it("asks a visitor to sign in without saying what's there, then goes on to the page", async () => {
    const { path } = page("plans", "The quokka plan");
    const v = new Visitor();
    const res = await v.get(`${path}?x=1`);
    expect(res.status).toBe(303);
    const to = res.headers.get("location") ?? "";
    expect(to).toBe(`/account/sign-in?next=${encodeURIComponent(`${path}?x=1`)}`);
    expect(await v.text(to)).not.toMatch(/Title plans|quokka/);
    for (const open of ["/", "/blog", "/search?q=quokka", "/sitemap.xml", "/feed.xml"])
      expect(await v.text(open), open).not.toMatch(/Title plans|blog\/plans/);
    const signedIn = await v.signIn(sam, path);
    expect(signedIn.headers.get("location")).toContain(encodeURIComponent(path));
    const shown = await v.get(path);
    expect(shown.headers.get("cache-control")).toBe("private, no-store");
    expect(await shown.text()).toContain("Title plans");
    expect(await v.text("/")).toContain("Title plans");
    expect(await v.text("/search?q=quokka")).toContain("Title plans");
    // What a member was shown is never what the next visitor gets, or who it was.
    expect(await v.text("/")).not.toContain(sam);
    expect(await new Visitor().text("/")).not.toContain("Title plans");
  });

  it("closes as soon as it's made private, the member signs out or is banned", async () => {
    const { id, path } = page("news", "Hello", false);
    const guest = new Visitor();
    const before = await guest.get(path);
    expect(before.status).toBe(200);
    // The same for everyone, so a network in front may keep it a minute (D-203).
    expect(before.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=60");
    site.broker.sharing.setAudience(owner, id, "members");
    expect((await guest.get(path)).status).toBe(303);
    const v = new Visitor();
    await v.signIn();
    expect((await v.get(path)).status).toBe(200);
    const who = site.broker.members.list(owner).members[0]?.id ?? "";
    site.broker.members.ban(owner, who, true);
    expect((await v.get(path)).status).toBe(303);
  });

  it("looks like no page at all while members are off, and headers are as they were", async () => {
    const { path } = page("plans", "The quokka plan");
    const open = page("open", "Hello", false);
    site.broker.members.turnOff(owner);
    const res = await new Visitor().get(path);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toMatch(/Title plans|quokka/);
    expect((await new Visitor().get(open.path)).headers.get("cache-control")).toBe(
      "public, max-age=0, s-maxage=60",
    );
  });

  it("offers signing in on the site only where there are members", async () => {
    const v = new Visitor();
    expect(await v.text("/")).toMatch(/href="\/account"[^>]*>Sign in/);
    await v.signIn();
    expect(await v.text("/")).toMatch(/href="\/account"[^>]*>Your account/);
    site.broker.members.turnOff(owner);
    expect(await new Visitor().text("/")).not.toContain('href="/account"');
  });

  it("opens for people who work on the site, but a guest's preview doesn't show other private pages", async () => {
    const { path } = page("plans", "The quokka plan");
    const staff = new Visitor();
    const link = new URL(createLoginLink(site.secret, origin));
    await staff.get(link.pathname + link.search);
    const res = await staff.get(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect((await new Visitor().get(path)).status).toBe(303);

    const draft = site.broker.createDraft(owner, "posts", { title: "Draft", slug: "draft" });
    const edit = await staff.text(`/admin/edit/${draft.id}`);
    const preview = /\/_preview\/[^"]+/.exec(edit)?.[0].replaceAll("&amp;", "&") ?? "";
    const guest = new Visitor();
    expect((await guest.get(preview)).status).toBe(200);
    expect(await guest.text(`${preview}&path=${encodeURIComponent(path)}`)).not.toMatch(
      /Title plans|quokka/,
    );
  });

  it("shows its images to members only", async () => {
    const image = site.broker.images.create(owner, {
      bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1]),
      filename: "a.jpg",
    });
    page("plans", "x", true, { cover: image.id });
    expect((await new Visitor().get(image.url)).status).toBe(404);
    const v = new Visitor();
    await v.signIn();
    const res = await v.get(image.url);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("shows a page for the team to people who work here, and not found to anyone else", async () => {
    const { id, path } = page("plans", "The quokka plan", false);
    site.broker.sharing.setAudience(owner, id, "team");
    const guest = new Visitor();
    const none = await guest.get("/blog/nothing-here");
    const res = await guest.get(path);
    expect(res.status).toBe(404);
    const plain = (html: string) => html.replaceAll("plans", "nothing-here");
    expect(plain(await res.text())).toBe(await none.text());
    const sent = (r: Response) => [...r.headers].filter(([name]) => name !== "x-request-id");
    expect(sent(res)).toEqual(sent(none));
    const reader = new Visitor();
    await reader.signIn();
    expect((await reader.get(path)).status).toBe(404);
    for (const at of ["/", "/blog", "/search?q=quokka", "/sitemap.xml", "/feed.xml"])
      expect(await reader.text(at), at).not.toContain("Title plans");

    const staff = new Visitor();
    const link = new URL(createLoginLink(site.secret, origin));
    await staff.get(link.pathname + link.search);
    const shown = await staff.get(path);
    expect(shown.status).toBe(200);
    expect(shown.headers.get("cache-control")).toBe("private, no-store");
    expect(await shown.text()).toContain("Title plans");
    expect((await staff.get(`${path}/`)).status).toBe(200);
    expect((await guest.get(`${path}/`)).status).toBe(404);
    // Without members too, since it has nothing to do with them.
    site.broker.members.turnOff(owner);
    expect((await staff.get(path)).status).toBe(200);
    expect(await staff.text(`/admin/edit/${id}`)).toContain("Only my team.");
    expect(await staff.text("/admin/content/posts")).toContain(">Team</span>");
  });

  it("is chosen in the editor: with the draft before it's live, and with its own button after", async () => {
    const staff = new Visitor();
    const link = new URL(createLoginLink(site.secret, origin));
    await staff.get(link.pathname + link.search);
    const doc = site.broker.createDraft(owner, "posts", { title: "Plans", slug: "plans" });
    const at = `/admin/edit/${doc.id}`;
    expect(await staff.text(at)).toContain("Who can open it");
    const now = () => site.broker.get(owner, doc.id, { drafts: true });
    const save = { title: "Plans", slug: "plans", _audience: "members" };
    await staff.submit(at, "/admin/save/posts", { ...save, _then: "publish" });
    expect(now()).toMatchObject({ audience: "members", status: "published" });
    expect((await new Visitor().get("/blog/plans")).status).toBe(303);
    // A form left open from before it was live can't open it to everyone.
    const version = now().versionId;
    await staff.submit(at, "/admin/save/posts", {
      ...save,
      _version: version,
      _audience: "everyone",
      _audience_was: "members",
    });
    expect(now().audience).toBe("members");
    await staff.submit(at, "/admin/save/posts", {});
    const _csrf = /name="_csrf" value="([^"]+)"/.exec(await staff.text(at))?.[1] ?? "";
    await staff.post(`/admin/audience/${doc.id}/everyone`, { _csrf });
    expect(now().audience).toBe("everyone");
    expect(await staff.text("/admin/content/posts")).not.toContain(">Members</span>");
  });
});
