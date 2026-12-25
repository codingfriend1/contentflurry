import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal, readAddresses } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const editor: Principal = { id: "user:ed", kind: "user", name: "Ed", roles: ["editor"] };
const claude: Principal = {
  id: "agent:claude",
  kind: "agent",
  name: "Claude",
  permissions: [
    {
      can: ["see", "write"],
      tables: ["all"],
      fields: ["all", "published"],
      whose: "any",
      if: true,
    },
  ],
};
const on = {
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
};
const refused = expect.objectContaining({ code: "CF-SUB001" });

let broker: Broker;
let db: ReturnType<typeof openDatabase>;
let clock: Date;
const minutes = (n: number) => {
  clock = new Date(clock.getTime() + n * 60_000);
};
const days = (n: number) => minutes(n * 1440);

beforeEach(() => {
  clock = new Date("2026-06-01T10:00:00.000Z");
  const dir = mkdtempSync(join(tmpdir(), "cf-subscribers-"));
  db = openDatabase(join(dir, "site.db"));
  broker = new Broker({
    db,
    mediaDir: join(dir, "media"),
    backupDir: join(dir, "backups"),
    clock: () => clock,
    confirmChanges: false,
  });
  for (const p of [owner, editor, claude]) broker.principal(p);
  broker.mail.save(owner, "secret", {
    host: "smtp.example.com",
    port: 465,
    password: "pw",
    fromAddress: "site@example.com",
    topics: [],
  });
  broker.subscribers.saveSettings(owner, on);
});

/** Take everything that can go out now, as if the mail server took it. */
const sendAll = (problem: string | null = null) => {
  const sent: { to: string; about: string | null; subscriber: string }[] = [];
  broker.subscribers.startDue();
  for (;;) {
    const mail = broker.subscribers.takeMail();
    if (!mail) return sent;
    broker.subscribers.recordMail(mail, problem);
    sent.push({ to: mail.to, about: mail.about?.join(" ") ?? null, subscriber: mail.subscriberId });
  }
};
const join_ = (email: string) => {
  broker.subscribers.ask(email);
  const id = sendAll().at(-1)?.subscriber ?? "";
  expect(broker.subscribers.confirm(id)).toBe(true);
  return id;
};
const publish = (title: string, data: object = {}, p = owner) => {
  const doc = broker.createDraft(p, "posts", { title, slug: title.toLowerCase(), ...data });
  broker.publish(p, doc.id);
  return doc.id;
};

describe("the list", () => {
  it("has someone on it only once they confirm, and keeps nothing after they stop", () => {
    broker.subscribers.ask("  Sam@Example.com ");
    expect(broker.subscribers.count()).toBe(0);
    const [mail] = sendAll();
    expect(mail).toMatchObject({ to: "sam@example.com", about: null });
    broker.subscribers.confirm(mail?.subscriber ?? "");
    expect(broker.subscribers.list(owner).subscribers).toMatchObject([
      { email: "sam@example.com" },
    ]);

    publish("Hello");
    minutes(11);
    broker.subscribers.startDue();
    broker.subscribers.stop(mail?.subscriber ?? "");
    expect(sendAll()).toEqual([]);
    expect(db.subscribers.all()).toEqual([]);
    expect(db.subscriberMail.all()).toEqual([]);
  });

  it("emails an address once, however often someone types it in", () => {
    broker.subscribers.ask("sam@example.com");
    broker.subscribers.ask("SAM@example.com");
    expect(sendAll()).toHaveLength(1);
    broker.subscribers.ask("sam@example.com");
    expect(sendAll()).toEqual([]);
    minutes(11);
    broker.subscribers.ask("sam@example.com");
    const [again] = sendAll();
    broker.subscribers.confirm(again?.subscriber ?? "");
    minutes(60);
    broker.subscribers.ask("sam@example.com");
    expect(sendAll()).toEqual([]);
  });

  it.each(["", "sam", "a@b", "a@b.co, c@d.co", "=1+1@example.com", "a@b.co\nBcc: x@y.co"])(
    "refuses %j",
    (email) => expect(() => broker.subscribers.ask(email)).toThrow(refused),
  );

  it("forgets who never confirms", () => {
    broker.subscribers.ask("sam@example.com");
    const [mail] = sendAll();
    join_("kim@example.com");
    days(4);
    broker.subscribers.prune();
    expect(db.subscribers.all().map((s) => s.email)).toEqual(["kim@example.com"]);
    expect(broker.subscribers.confirm(mail?.subscriber ?? "")).toBe(false);
  });

  it("is only for people who run the site", () => {
    const id = join_("sam@example.com");
    for (const p of [editor, claude]) {
      expect(() => broker.subscribers.list(p)).toThrow();
      expect(() => broker.subscribers.exported(p)).toThrow();
      expect(() => broker.subscribers.remove(p, id)).toThrow();
      expect(() => broker.subscribers.saveSettings(p, on)).toThrow();
      expect(() => broker.subscribers.turnOff(p)).toThrow();
    }
    expect(broker.subscribers.exported(owner)).toHaveLength(1);
    expect(JSON.stringify(db.auditLog.all())).not.toContain("sam@");
  });

  it("stays when a backup is restored, so nobody who stopped comes back", async () => {
    const id = join_("sam@example.com");
    const { name } = broker.backups.create(owner);
    broker.subscribers.stop(id);
    await broker.backups.restore(owner, name);
    expect(broker.subscribers.count()).toBe(0);
  });
});

describe("once a day", () => {
  beforeEach(() => {
    const site = broker.createDraft(owner, "branding", { title: "S", timezone: "Europe/Berlin" });
    broker.publish(owner, site.id);
    broker.subscribers.saveSettings(owner, { ...on, sendAt: "18:00" });
    join_("sam@example.com");
  });

  it("sends what's new in one email at that time, by the site's clock, and nothing on a quiet day", () => {
    const [a, b] = [publish("One"), publish("Two")];
    expect(broker.subscribers.mailing(a)?.startsAt).toBe("2026-06-01T16:00:00.000Z");
    minutes(5 * 60);
    expect(sendAll()).toEqual([]);
    minutes(61);
    expect(sendAll()).toMatchObject([{ about: `${a} ${b}` }]);
    expect(broker.subscribers.mailing(a)).toMatchObject({ status: "sent", sent: 1 });
    expect(broker.subscribers.mailing(b)).toMatchObject({ status: "sent", sent: 1 });
    days(1);
    expect(sendAll()).toEqual([]);
  });

  it("leaves time to stop it, so what's published right before waits a day", () => {
    clock = new Date("2026-06-01T15:55:00.000Z");
    const id = publish("Late");
    expect(broker.subscribers.mailing(id)?.startsAt).toBe("2026-06-02T16:00:00.000Z");
  });

  it("leaves out a page that's stopped or taken down, and sends nothing when none is left", () => {
    join_("kim@example.com");
    const [a, b] = [publish("One"), publish("Two")];
    minutes(7 * 60);
    broker.subscribers.startDue();
    const first = broker.subscribers.takeMail();
    expect(first?.about).toEqual([a, b]);
    if (first) broker.subscribers.recordMail(first, null);
    broker.subscribers.choose(owner, a, false);
    expect(broker.subscribers.takeMail()?.about).toEqual([b]);
    broker.unpublish(owner, b);
    expect(broker.subscribers.takeMail()).toBeNull();
    expect(broker.subscribers.mailing(a)).toMatchObject({ status: "sent", sent: 1, total: 2 });
  });

  it("goes by a new time for what waits already", () => {
    const id = publish("One");
    broker.subscribers.saveSettings(owner, { ...on, sendAt: "20:30" });
    expect(broker.subscribers.mailing(id)?.startsAt).toBe("2026-06-01T18:30:00.000Z");
    broker.subscribers.saveSettings(owner, on);
    expect(broker.subscribers.mailing(id)?.startsAt).toBe("2026-06-01T10:10:00.000Z");
  });

  it.each([{ sendAt: "24:00" }, { sendAt: "8" }, { color: "red" }, { color: "#fff;x" }])(
    "refuses %j",
    (wrong) =>
      expect(() => broker.subscribers.saveSettings(owner, { ...on, ...wrong })).toThrow(refused),
  );
});

describe("a list from another service", () => {
  it("is read from MailPoet's file, without who stopped on any list", () => {
    const file = [
      '\uFEFFEmail,"First name","List status","Global status",List',
      'Ann@Example.com,"Ann, ""A""",subscribed,subscribed,News',
      "ann@example.com,Ann,subscribed,subscribed,Extra",
      "bo@example.com,,subscribed,unsubscribed,News",
      "cy@example.com,,subscribed,subscribed,News",
      "cy@example.com,,unsubscribed,subscribed,Extra",
      "di@example.com,,subscribed,inactive,News",
      "ed@example.com,,unconfirmed,unconfirmed,News",
      ",,subscribed,subscribed,News",
      "",
    ].join("\r\n");
    expect(readAddresses(file)).toEqual({
      emails: ["ann@example.com"],
      leftOut: { unsubscribed: 2, inactive: 1, unconfirmed: 1 },
      stopped: ["bo@example.com", "cy@example.com"],
      unreadable: 1,
    });
  });

  it.each([
    ["a plain list", "a@example.com\nb@example.com\n"],
    ["semicolons", "Name;E-Mail;State\nA;a@example.com;Texas\nB;b@example.com;Ohio"],
    ["tabs", "Email address\tStatus\na@example.com\tActive\nb@example.com\t"],
    [
      "when they stopped",
      "Referred by,Email Address,UNSUB_TIME\nz@example.com,a@example.com,\n,b@example.com,\n,c@example.com,2024-01-02 10:00:00",
    ],
  ])("is read with %s", (_, file) => {
    expect(readAddresses(file).emails).toEqual(["a@example.com", "b@example.com"]);
  });

  it("puts people on the list without an email, and only for who runs the site", () => {
    join_("ann@example.com");
    broker.subscribers.ask("bo@example.com");
    const all = ["ann@example.com", "bo@example.com", "cy@example.com", "nope", "cy@example.com"];
    for (const p of [editor, claude])
      expect(() => broker.subscribers.bringOver(p, { emails: all })).toThrow();
    expect(broker.subscribers.bringOver(owner, { emails: all })).toEqual({ added: 2, removed: 0 });
    expect(broker.subscribers.count()).toBe(3);
    broker.subscribers.prune();
    expect(sendAll().map((m) => m.to)).toEqual([]);
    expect(broker.subscribers.bringOver(owner, { emails: all })).toEqual({ added: 0, removed: 0 });
    const later = { emails: ["di@example.com"], stopped: ["cy@example.com", "ed@example.com"] };
    expect(broker.subscribers.bringOver(owner, later)).toEqual({ added: 1, removed: 1 });
    publish("Hello");
    minutes(11);
    expect(sendAll()).toHaveLength(3);
  });
});

describe("a new page", () => {
  beforeEach(() => void join_("sam@example.com"));

  it("goes to everyone once, a while after it's published", () => {
    const id = publish("Hello");
    expect(sendAll()).toEqual([]);
    minutes(11);
    expect(sendAll()).toMatchObject([{ to: "sam@example.com", about: id }]);
    expect(broker.subscribers.mailing(id)).toMatchObject({ status: "sent", sent: 1, total: 1 });

    const { versionId } = broker.get(owner, id, { drafts: true });
    broker.updateDraft(owner, id, { title: "Hello again" }, { baseVersionId: versionId });
    broker.publish(owner, id);
    broker.unpublish(owner, id);
    broker.publish(owner, id);
    minutes(11);
    expect(sendAll()).toEqual([]);
  });

  it("goes out when it's published on schedule too", () => {
    const doc = broker.createDraft(owner, "posts", { title: "Later", slug: "later" });
    broker.schedule.publishAt(owner, doc.id, new Date(clock.getTime() + 3_600_000));
    minutes(61);
    broker.schedule.publishDue();
    minutes(11);
    expect(sendAll()).toMatchObject([{ about: doc.id }]);
  });

  it.each([
    ["an old one", () => publish("Old", { publishedAt: "2020-01-01T00:00:00.000Z" })],
    [
      "another kind",
      () => {
        const page = broker.createDraft(owner, "pages", { title: "About", slug: "about" });
        broker.publish(owner, page.id);
        return page.id;
      },
    ],
    [
      "one for the team",
      () => {
        const doc = broker.createDraft(owner, "posts", { title: "Inside", slug: "inside" });
        broker.sharing.setAudience(owner, doc.id, "team");
        broker.publish(owner, doc.id);
        return doc.id;
      },
    ],
    [
      "an imported one",
      () => {
        const doc = broker.createDraft(owner, "posts", { title: "Moved", slug: "moved" });
        broker.imports.record(owner, "old.example", "post:1", doc.id);
        broker.publish(owner, doc.id);
        return doc.id;
      },
    ],
  ])("isn't sent by itself when it's %s", (_, make) => {
    expect(broker.subscribers.mailing(make())).toBeNull();
    minutes(11);
    expect(sendAll()).toEqual([]);
  });

  it("can be stopped while it waits, and sent after all", () => {
    const id = publish("Hello");
    broker.subscribers.choose(editor, id, false);
    minutes(11);
    expect(sendAll()).toEqual([]);
    broker.subscribers.choose(editor, id, true);
    minutes(11);
    expect(sendAll()).toHaveLength(1);
    expect(() => broker.subscribers.choose(editor, id, true)).toThrow(refused);
    expect(() => broker.subscribers.choose(claude, id, false)).toThrow();
  });

  it("can be left out before it's published", () => {
    const doc = broker.createDraft(owner, "posts", { title: "Quiet", slug: "quiet" });
    broker.subscribers.choose(owner, doc.id, false);
    broker.publish(owner, doc.id);
    minutes(11);
    expect(sendAll()).toEqual([]);
  });

  it("isn't sent once it's taken down", () => {
    const id = publish("Oops");
    broker.unpublish(owner, id);
    minutes(11);
    expect(sendAll()).toEqual([]);
    expect(broker.subscribers.mailing(id)?.status).toBe("off");
  });

  it("stops halfway when it's taken down or closed", () => {
    join_("kim@example.com");
    const id = publish("Oops");
    minutes(11);
    broker.subscribers.startDue();
    const mail = broker.subscribers.takeMail();
    if (mail) broker.subscribers.recordMail(mail, null);
    broker.sharing.setAudience(owner, id, "members");
    expect(sendAll()).toEqual([]);
    expect(broker.subscribers.mailing(id)).toMatchObject({ status: "sent", sent: 1, total: 2 });
  });

  it("keeps to the limit of 24 hours, and goes on after it", () => {
    for (let i = 0; i < 14; i++) join_(`p${i}@example.com`);
    days(2);
    broker.subscribers.saveSettings(owner, { ...on, perDay: 10 });
    const id = publish("Hello");
    minutes(11);
    const first = sendAll();
    expect(first).toHaveLength(10);
    minutes(23 * 60);
    expect(sendAll()).toEqual([]);
    expect(broker.subscribers.mailing(id)).toMatchObject({ status: "sending", sent: 10 });
    minutes(180);
    const rest = sendAll();
    expect(new Set([...first, ...rest].map((m) => m.to)).size).toBe(15);
    expect(broker.subscribers.mailing(id)).toMatchObject({ status: "sent", sent: 15 });
  });

  it("tries an address again that didn't work, and then gives up", () => {
    const id = publish("Hello");
    minutes(11);
    for (let i = 0; i < 5; i++) {
      expect(sendAll("No such person")).toHaveLength(1);
      days(2);
    }
    expect(sendAll()).toEqual([]);
    expect(broker.subscribers.mailing(id)).toMatchObject({ status: "sent", sent: 0, total: 1 });
  });

  it("goes nowhere while subscribers are off, and email can't be turned off under them", () => {
    publish("Hello");
    expect(() => broker.mail.remove(owner)).toThrow(/Turn subscribers off first/);
    broker.subscribers.turnOff(owner);
    expect(() => broker.subscribers.ask("kim@example.com")).toThrow(refused);
    minutes(11);
    broker.subscribers.saveSettings(owner, on);
    expect(sendAll()).toEqual([]);
    expect(broker.subscribers.count()).toBe(1);
  });
});
