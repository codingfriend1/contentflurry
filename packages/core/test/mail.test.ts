import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isMailAddress } from "@contentflurry/mail";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, keepMailDays, mailTopics, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const claude: Principal = {
  id: "agent:claude",
  kind: "agent",
  name: "Claude",
  permissions: [
    {
      can: ["see", "create", "write", "delete", "share"],
      tables: ["all"],
      fields: ["all", "published"],
      whose: "any",
      if: true,
    },
  ],
};
const plugin: Principal = {
  id: "plugin:news",
  kind: "plugin",
  name: "news",
  permissions: [],
  people: ["email:owner"],
};
const secret = "the-site-secret";
const settings = {
  host: "smtp.example.com",
  port: 465,
  password: "hunter2-app-password",
  fromAddress: "me@example.com",
  fromName: "My site",
  topics: Object.keys(mailTopics),
};
const refused = (reason: RegExp) =>
  expect.objectContaining({ code: "CF-MAIL001", message: expect.stringMatching(reason) });

let broker: Broker;
let clock: Date;
let dir: string;
beforeEach(() => {
  clock = new Date("2026-01-01T00:00:00Z");
  dir = mkdtempSync(join(tmpdir(), "cf-mail-"));
  broker = new Broker({
    db: openDatabase(join(dir, "site.db")),
    clock: () => clock,
    mediaDir: join(dir, "media"),
    backupDir: join(dir, "backups"),
  });
  broker.principal(owner);
});
const later = (seconds: number) => {
  clock = new Date(clock.getTime() + seconds * 1000);
};
const tell = (from: Principal, subject: string, text: string) =>
  broker.staff.email(from, { role: "owner" }, { subject, text }) > 0;
const on = (change: Partial<typeof settings> = {}) =>
  broker.mail.save(owner, secret, { ...settings, ...change });

describe("the mail account", () => {
  it("keeps the password locked, out of the database, pages and the activity log", () => {
    on();
    expect(broker.mail.account(secret)).toMatchObject({ password: settings.password });
    expect(JSON.stringify(broker.mail.get(owner))).not.toContain("hunter2");
    const log = JSON.stringify(broker.activity.find(owner, {}));
    expect(log).toContain("Set up email");
    expect(log).not.toContain("me@");
    const raw = ["site.db", "site.db-wal"].map((f) =>
      readFileSync(join(dir, f)).toString("latin1"),
    );
    expect(raw.join("")).toContain("smtp.example.com");
    expect(raw.join("")).not.toContain("hunter2");
    expect(broker.mail.account("another-secret")).toHaveProperty("problem");
  });

  it("never sends a saved password to a server or user it wasn't typed for", () => {
    on();
    on({ password: "", fromName: "New name" });
    expect(broker.mail.account(secret)).toMatchObject({
      password: settings.password,
      fromName: "New name",
    });
    for (const change of [
      { host: "smtp.evil.example" },
      { port: 587 },
      { fromAddress: "else@example.com" },
    ])
      expect(() => on({ password: "", ...change })).toThrow(refused(/type the password again/));
  });

  it("belongs to people who manage the site and have confirmed it's them", () => {
    const editor: Principal = { id: "user:e", kind: "user", name: "E", roles: ["editor"] };
    for (const p of [editor, claude, plugin]) {
      expect(() => broker.mail.save(p, secret, settings)).toThrow();
      expect(() => broker.mail.get(p)).toThrow();
      expect(() => broker.mail.remove(p)).toThrow();
    }
    expect(() => broker.mail.save({ ...owner, confirmed: false }, secret, settings)).toThrow(
      expect.objectContaining({ code: "CF-AUTH008" }),
    );
    expect(broker.mail.get(owner)).toBeNull();
  });

  it("asks the settings like any collection: only people, and a passkey to set email up, not to turn it off", () => {
    expect(() => broker.asPerson(claude).content.settings.get()).toThrow();
    broker.mail.save(owner, secret, settings);
    expect(() => broker.mail.remove({ ...owner, confirmed: false })).not.toThrow();
    expect(broker.mail.get(owner)).toBeNull();
  });

  it("refuses servers and addresses that aren't one", () => {
    for (const host of [
      "",
      "localhost",
      "a b.example",
      "http://x.example",
      "x.example/path",
      "x.example\r\nQUIT",
    ])
      expect(() => on({ host })).toThrow(refused(/mail server/));
    expect(() => on({ port: 0 })).toThrow(refused(/port/));
    expect(() => on({ password: "" })).toThrow(refused(/needs the password/));
    for (const bad of [
      "a@b",
      "a@b.c, d@e.f",
      "a b@c.d",
      "<a@b.c>",
      "a@b.c\nBcc: d@e.f",
      "@b.c",
      "a@b@c.d",
      "",
    ])
      expect(isMailAddress(bad), bad).toBe(false);
    expect(isMailAddress("first.last+tag@mail.example.co.uk")).toBe(true);
  });

  it("stays as it is through a restore, and goes when it's turned off", async () => {
    const backup = broker.backups.create(owner);
    on();
    await broker.backups.restore(owner, backup.name);
    expect(broker.mail.get(owner)).toMatchObject({ host: settings.host });
    tell(plugin, "Hi", "a@b.example");
    broker.mail.remove(owner);
    expect(broker.mail.account(secret)).toBeNull();
    on();
    expect(broker.ownerMail.take()).toEqual([]);
  });
});

describe("messages for the owner", () => {
  const subjects = () => broker.ownerMail.take().map((m) => m.subject);

  it("tells them what they asked to hear about, and only that", () => {
    const draft = (title: string) =>
      broker.createDraft(claude, "posts", {
        title,
        slug: title.toLowerCase().replaceAll(" ", "-"),
      });
    draft("before-email-was-on");
    on();
    const doc = draft("Opening hours");
    broker.updateDraft(
      claude,
      doc.id,
      { title: "Opening hours!", slug: "opening-hours" },
      {
        baseVersionId: doc.versionId,
      },
    );
    broker.createDraft(owner, "posts", { title: "Mine", slug: "mine" });
    tell(plugin, "New\r\nBcc: x@y.example signup", "a@b.example subscribed.");
    const person = broker.invites.accept(
      broker.invites.create(owner, { name: "Sam Example", roles: ["writer"] }),
    );
    broker.invites.create(owner, { name: "Sam Example", principalId: person.principal.id });
    const sent = broker.ownerMail.take();
    expect(sent.map((m) => m.subject)).toEqual([
      "A draft is waiting for you: Opening hours",
      "news: New Bcc: x@y.example signup",
      "Someone joined your site",
      "Someone was made a new sign-in link",
    ]);
    expect(sent[0]?.path).toBe(`/admin/edit/${doc.id}`);
    // A waiting message would outlive someone who is erased, so it doesn't name them.
    expect(JSON.stringify(sent)).not.toContain("Sam");
    broker.ownerMail.sent(
      sent.map((m) => m.id),
      null,
    );
    on({ topics: ["plugin"] });
    draft("quiet");
    expect(broker.ownerMail.take()).toEqual([]);
  });

  it("only lets a plugin write with permission", () => {
    on();
    const message = { subject: "Hi", text: "There" };
    const ask = (people: string[], which: { role?: string }) => () =>
      broker.staff.email({ ...plugin, people }, which, message);
    expect(ask([], { role: "owner" })).toThrow('{ can: ["email"], tables: ["staff"] }');
    expect(ask(["email:owner"], {})).toThrow('{ can: ["email"], tables: ["staff"] }');
    expect(ask(["email:owner"], { role: "editor" })).toThrow(
      '{ can: ["email"], tables: ["staff"] }',
    );
    expect(broker.ownerMail.take()).toEqual([]);
  });

  it("says once that the daily backup fails", () => {
    on();
    rmSync(join(dir, "backups"), { recursive: true, force: true });
    writeFileSync(join(dir, "backups"), "in the way");
    expect(() => broker.backups.createDue()).toThrow();
    expect(() => broker.backups.createDue()).toThrow();
    expect(subjects()).toEqual(["The daily backup didn't work"]);
  });

  it("holds what comes soon after and sends it together", () => {
    on();
    tell(plugin, "One", "");
    const first = broker.ownerMail.take();
    expect(first).toHaveLength(1);
    expect(broker.ownerMail.take()).toEqual([]);
    broker.ownerMail.sent(
      first.map((m) => m.id),
      null,
    );
    tell(plugin, "Two", "");
    tell(plugin, "Three", "");
    later(299);
    expect(broker.ownerMail.take()).toEqual([]);
    later(2);
    expect(subjects()).toEqual(["news: Two", "news: Three"]);
  });

  it("starts fresh when the account is saved again", () => {
    on();
    tell(plugin, "One", "");
    const sent = broker.ownerMail.take().map((m) => m.id);
    broker.ownerMail.sent(sent, "The mail server didn't answer");
    on();
    expect(broker.mail.get(owner)?.problem).toBeNull();
    expect(subjects()).toEqual(["news: One"]);
  });

  it("tries again with longer gaps, then gives up after a few days", () => {
    on();
    tell(plugin, "One", "");
    for (const wait of [7, 360, 2000]) {
      const sent = broker.ownerMail.take();
      expect(sent).toHaveLength(1);
      broker.ownerMail.sent(
        sent.map((m) => m.id),
        "The mail server didn't answer",
      );
      expect(broker.ownerMail.take()).toEqual([]);
      later(wait);
    }
    expect(broker.mail.get(owner)?.problem).toBe("The mail server didn't answer");
    later(keepMailDays * 86_400);
    expect(broker.tidyQueues()).toBe(1);
    broker.mail.sent(null);
    expect(broker.mail.get(owner)).toMatchObject({
      problem: null,
      sentAt: clock.toISOString(),
    });
  });

  it("can't be flooded", () => {
    on();
    let kept = 0;
    for (let i = 0; i < 300; i++) if (tell(plugin, `${i}`, "")) kept++;
    expect(kept).toBe(200);
    expect(broker.ownerMail.take()).toHaveLength(20);
  });
});
