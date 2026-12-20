import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  Broker,
  type MemberMail,
  type MemberSettings,
  openDatabase,
  type Principal,
} from "../src/index.ts";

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
const editor: Principal = { id: "user:ed", kind: "user", name: "Ed", roles: ["editor"] };
const sam = "sam@example.com";
const ip = "203.0.113.9";

let dir: string;
let broker: Broker;
let clock: Date;
const minutes = (n: number) => {
  clock = new Date(clock.getTime() + n * 60_000);
};
const days = (n: number) => minutes(n * 1440);
const code = (c: string) => expect.objectContaining({ code: c });

const open = (folder = mkdtempSync(join(tmpdir(), "cf-members-"))) => {
  dir = folder;
  const b = new Broker({
    db: openDatabase(join(dir, "site.db")),
    clock: () => clock,
    mediaDir: join(dir, "media"),
    backupDir: join(dir, "backups"),
  });
  b.principal(owner);
  return b;
};
const mailOn = (b = broker) =>
  b.mail.save(owner, "secret", {
    host: "smtp.example.com",
    port: 465,
    password: "pw",
    fromAddress: "site@example.com",
    topics: ["access"],
  });
const on = (change: Partial<MemberSettings> = {}) =>
  broker.members.saveSettings(owner, {
    join: "anyone",
    helpAddress: "",
    waitDays: 3,
    ...change,
  });

beforeEach(() => {
  clock = new Date("2026-01-01T00:00:00Z");
  broker = open();
  mailOn();
  on();
});

const join1 = (email = sam) => {
  const { handle, mail } = broker.members.askToSignIn(email, ip);
  return broker.members.signInWithCode(handle, mail.data.code ?? "", "Safari on Mac", ip);
};
const key = (id: string) => ({ id, publicKey: "pk", counter: 0, name: "My phone" });
/** Every notice that's due, taken and marked as sent. */
const notices = () => {
  const all: MemberMail[] = [];
  for (let m = broker.members.takeMail(); m; m = broker.members.takeMail()) {
    all.push(m);
    broker.members.recordMail(m.id, null);
  }
  return all;
};
const kinds = () => notices().map((m) => `${m.to} ${m.kind}`);
/** Someone who only signs in with a passkey. */
const passkeyOnly = () => {
  const { session, member } = join1();
  broker.members.addPasskey(session, key("k1"));
  broker.members.setByEmail(session, false);
  notices();
  return { session, id: member.id };
};

describe("turning members on", () => {
  it("needs email, and someone who manages the site", () => {
    const b = open();
    const settings: MemberSettings = { join: "anyone", helpAddress: "", waitDays: 3 };
    expect(() => b.members.saveSettings(owner, settings)).toThrow(code("CF-MEM009"));
    expect(() => b.members.askToSignIn(sam, ip)).toThrow(code("CF-MEM006"));
    mailOn(b);
    for (const p of [claude, editor])
      expect(() => b.members.saveSettings(p, settings)).toThrow(code("CF-AUTH001"));
    expect(() => b.members.saveSettings({ ...owner, confirmed: false }, settings)).toThrow(
      code("CF-AUTH008"),
    );
    b.members.saveSettings(owner, settings);
    expect(b.members.settings()).toEqual(settings);
    // Codes are the way in, so email can't disappear from under them.
    expect(() => b.mail.remove(owner)).toThrow(/Turn members off first/);
  });

  it("signs everyone out when it's turned off, and keeps the accounts", () => {
    const { session } = join1();
    broker.members.turnOff(owner);
    expect(broker.members.session(session)).toBeNull();
    on();
    expect(broker.members.session(session)).toBeNull();
    expect(broker.members.list(owner).total).toBe(1);
  });
});

describe("codes", () => {
  it("makes an account only once the code is typed in, and keeps only the address", () => {
    const { handle, mail } = broker.members.askToSignIn(" Sam@Example.com ", ip);
    expect(mail).toMatchObject({ to: sam, kind: "code", data: { code: /^\d{8}$/ as never } });
    expect(broker.members.list(owner).total).toBe(0);
    const { session, isNew } = broker.members.signInWithCode(
      handle,
      mail.data.code?.replace(/(....)/, "$1 ") ?? "",
      "Safari",
      ip,
    );
    expect(isNew).toBe(true);
    expect(broker.members.session(session)).toMatchObject({
      fresh: true,
      member: { email: sam, byEmail: true, passkeys: 0 },
    });
    minutes(2);
    expect(join1().isNew).toBe(false);
  });

  it("leaves nothing in the database that could sign someone in", () => {
    const { handle, mail } = broker.members.askToSignIn(sam, ip);
    const { code: sent = "", link = "" } = mail.data;
    const files = () =>
      ["site.db", "site.db-wal"]
        .map((name) => join(dir, name))
        .filter((path) => existsSync(path))
        .map((path) => readFileSync(path).toString("latin1"))
        .join("");
    expect(files()).toContain(sam);
    for (const secret of [sent, link, handle]) expect(files()).not.toContain(secret);
    const { session } = broker.members.signInWithCode(handle, sent, "", ip);
    expect(files()).not.toContain(session);
  });

  it("works once, for ten minutes, and only with the browser that asked", () => {
    const { handle, mail } = broker.members.askToSignIn(sam, ip);
    const right = mail.data.code ?? "";
    expect(() => broker.members.signInWithCode("another", right, "", ip)).toThrow(
      code("CF-MEM002"),
    );
    broker.members.signInWithCode(handle, right, "", ip);
    expect(() => broker.members.signInWithCode(handle, right, "", ip)).toThrow(code("CF-MEM002"));
    minutes(2);
    const late = broker.members.askToSignIn(sam, ip);
    minutes(10);
    expect(() =>
      broker.members.signInWithCode(late.handle, late.mail.data.code ?? "", "", ip),
    ).toThrow(code("CF-MEM002"));
  });

  it("stops after five wrong tries, even if the next one is right", () => {
    const { handle, mail } = broker.members.askToSignIn(sam, ip);
    const right = mail.data.code ?? "";
    const wrong = right === "00000000" ? "11111111" : "00000000";
    for (const n of [1, 2, 3, 4, 5])
      expect(() => broker.members.signInWithCode(handle, wrong, "", ip)).toThrow(
        code(n < 5 ? "CF-MEM001" : "CF-MEM002"),
      );
    expect(() => broker.members.signInWithCode(handle, right, "", ip)).toThrow(code("CF-MEM002"));
  });

  it("limits how many go to one address and come from one place", () => {
    broker.members.askToSignIn(sam, ip);
    expect(() => broker.members.askToSignIn(sam, "198.51.100.1")).toThrow(code("CF-MEM003"));
    for (let i = 0; i < 4; i++) {
      minutes(2);
      broker.members.askToSignIn(sam, ip);
    }
    minutes(2);
    expect(() => broker.members.askToSignIn(sam, ip)).toThrow(/an hour|Too many/);
    for (let i = 0; i < 25; i++) broker.members.askToSignIn(`x${i}@example.com`, ip);
    expect(() => broker.members.askToSignIn("y@example.com", ip)).toThrow(code("CF-MEM003"));
    expect(broker.members.askToSignIn("y@example.com", "198.51.100.1").mail.kind).toBe("code");
  });

  it("never stores a code, a session or a typed address where they can be read", () => {
    const { handle, mail } = broker.members.askToSignIn(sam, ip);
    const right = mail.data.code ?? "";
    const { session } = broker.members.signInWithCode(handle, right, "", ip);
    minutes(2);
    const again = broker.members.askToSignIn(sam, ip);
    const raw = ["site.db", "site.db-wal"]
      .map((f) => readFileSync(join(dir, f)).toString("latin1"))
      .join("");
    const { code: unused = "", link = "" } = again.mail.data;
    for (const hidden of [right, handle, session, again.handle, unused, link])
      expect(raw).not.toContain(hidden);
    expect(JSON.stringify(broker.activity.find(owner, {}))).not.toContain("sam@");
  });

  it("comes with a link that works in any browser, instead of the code and only once", () => {
    const m = broker.members;
    const { handle, mail } = m.askToSignIn(sam, ip);
    const { code: right = "", link = "" } = mail.data;
    // Looking uses nothing up, because mail programs open links to check them.
    expect([m.linkFor(link), m.linkFor(link), m.linkFor(right)]).toEqual([sam, sam, null]);
    const { session, isNew } = m.signInWithLink(link, "Safari on iPhone");
    expect(isNew).toBe(true);
    // A link is easily passed on, so it isn't enough for changes that matter.
    expect(m.session(session)).toMatchObject({ fresh: false, member: { email: sam } });
    expect(() => m.deleteOwn(session)).toThrow(code("CF-MEM008"));
    expect(() => m.signInWithLink(link, "")).toThrow(code("CF-MEM002"));
    expect(() => m.signInWithCode(handle, right, "", ip)).toThrow(code("CF-MEM002"));

    minutes(2);
    const late = m.askToSignIn(sam, ip).mail.data.link ?? "";
    minutes(10);
    expect(m.linkFor(late)).toBeNull();
    expect(() => m.signInWithLink(late, "")).toThrow(code("CF-MEM002"));
  });

  it("has no link for anything but signing in, and one sent before a ban is worth nothing", () => {
    const m = broker.members;
    const { session, member } = join1();
    minutes(2);
    expect(m.askToConfirm(session, ip).mail.data).not.toHaveProperty("link");
    minutes(2);
    const link = m.askToSignIn(sam, ip).mail.data.link ?? "";
    m.ban(owner, member.id, true);
    expect(() => m.signInWithLink(link, "")).toThrow(code("CF-MEM002"));
  });

  it("answers the same whoever asks, and lets in nobody it shouldn't", () => {
    on({ join: "added" });
    const stranger = broker.members.askToSignIn("who@example.com", ip);
    expect(stranger.mail).toEqual({ to: "who@example.com", kind: "noAccount", data: {} });
    const added = broker.members.add(owner, "Kim@example.com");
    expect(added).toMatchObject({ email: "kim@example.com", joinedAt: null });
    expect(kinds()).toEqual(["kim@example.com added"]);
    expect(join1("kim@example.com").isNew).toBe(true);
    // A code sent before joining was closed.
    on({ join: "anyone" });
    const early = broker.members.askToSignIn("late@example.com", ip);
    on({ join: "added" });
    expect(() =>
      broker.members.signInWithCode(early.handle, early.mail.data.code ?? "", "", ip),
    ).toThrow(code("CF-MEM002"));
  });

  it("forgets someone who was added and never came", () => {
    broker.members.add(owner, "kim@example.com");
    join1();
    days(29);
    broker.pruneSignIns();
    expect(broker.members.list(owner).total).toBe(2);
    days(2);
    broker.pruneSignIns();
    expect(broker.members.list(owner).members.map((m) => m.email)).toEqual([sam]);
  });
});

describe("a member's own account", () => {
  it("asks them to confirm it's them before anything that matters", () => {
    const { session } = join1();
    broker.members.addPasskey(session, key("k1"));
    minutes(11);
    const m = broker.members;
    for (const change of [
      () => m.addPasskey(session, key("k2")),
      () => m.removePasskey(session, "k1"),
      () => m.setByEmail(session, false),
      () => m.askToChangeAddress(session, "new@example.com", ip),
      () => m.exportOwn(session),
      () => m.deleteOwn(session),
    ])
      expect(change).toThrow(code("CF-MEM008"));
    const { handle, mail } = m.askToConfirm(session, ip);
    const next = m.confirmWithCode(session, handle, mail.data.code ?? "", ip);
    expect(m.session(session)).toBeNull();
    m.setByEmail(next, false);
    minutes(11);
    // With codes off, only a passkey will do.
    expect(() => m.askToConfirm(next, ip)).toThrow(code("CF-MEM009"));
    expect(m.session(m.confirmWithPasskey(next, "k1", 1))?.fresh).toBe(true);
  });

  it("can't be confirmed with someone else's passkey or code", () => {
    const { session } = join1();
    const other = join1("kim@example.com");
    broker.members.addPasskey(other.session, key("kim"));
    expect(() => broker.members.confirmWithPasskey(session, "kim", 1)).toThrow(code("CF-MEM002"));
    expect(() => broker.members.removePasskey(session, "kim")).toThrow(code("CF-DOC001"));
    minutes(2);
    const { handle, mail } = broker.members.askToConfirm(other.session, ip);
    expect(() => broker.members.confirmWithCode(session, handle, mail.data.code ?? "", ip)).toThrow(
      code("CF-MEM002"),
    );
  });

  it("turns codes off only when a passkey is left to sign in with", () => {
    const { session } = join1();
    expect(() => broker.members.setByEmail(session, false)).toThrow(/add a passkey first/);
    const before = (() => {
      minutes(2);
      return broker.members.askToSignIn(sam, ip);
    })();
    broker.members.addPasskey(session, key("k1"));
    broker.members.setByEmail(session, false);
    expect(() => broker.members.removePasskey(session, "k1")).toThrow(/your only passkey/);
    expect(() =>
      broker.members.signInWithCode(before.handle, before.mail.data.code ?? "", "", ip),
    ).toThrow(code("CF-MEM002"));
    broker.members.addPasskey(session, key("k2"));
    broker.members.removePasskey(session, "k1");
    expect(kinds()).toEqual([
      `${sam} passkeyAdded`,
      `${sam} emailOff`,
      `${sam} passkeyAdded`,
      `${sam} passkeyRemoved`,
    ]);
  });

  it("changes the address once a code sent to the new one is typed, and tells the old one", () => {
    const { session } = join1();
    minutes(2);
    const elsewhere = join1().session;
    const { handle, mail } = broker.members.askToChangeAddress(session, "New@example.com", ip);
    expect(mail).toMatchObject({ to: "new@example.com", kind: "newAddress" });
    expect(broker.members.session(session)?.member.email).toBe(sam);
    broker.members.changeAddress(session, handle, mail.data.code ?? "", ip);
    expect(broker.members.session(session)?.member.email).toBe("new@example.com");
    expect(broker.members.session(elsewhere)).toBeNull();
    expect(notices()).toMatchObject([
      { to: sam, kind: "addressChanged", data: { newAddress: "new@example.com" } },
    ]);
  });

  it("doesn't say that an address belongs to another member", () => {
    join1("kim@example.com");
    const { session } = join1();
    minutes(2);
    const { handle, mail } = broker.members.askToChangeAddress(session, "kim@example.com", ip);
    expect(mail).toEqual({ to: "kim@example.com", kind: "addressTaken", data: {} });
    expect(() => broker.members.changeAddress(session, handle, "12345678", ip)).toThrow();
    expect(broker.members.session(session)?.member.email).toBe(sam);
  });

  it("downloads their data, and deletes all of it", () => {
    const { session, member } = join1();
    broker.members.addPasskey(session, key("k1"));
    expect(broker.members.exportOwn(session)).toMatchObject({
      account: { email: sam, signInByEmail: true },
      passkeys: [{ name: "My phone" }],
      signIns: [{ device: "Safari on Mac" }],
      activity: [{ summary: "A member joined" }, { summary: "A member added a passkey" }],
    });
    notices();
    broker.members.deleteOwn(session);
    expect(broker.members.session(session)).toBeNull();
    expect(() => broker.members.member(owner, member.id)).toThrow(code("CF-DOC001"));
    expect(broker.members.passkeyForSignIn("k1")).toBeNull();
    // The address is kept only until they've been told.
    expect(kinds()).toEqual([`${sam} deleted`]);
    const db = openDatabase(join(dir, "site.db"));
    const left = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'member%'")
        .all() as { name: string }[]
    ).flatMap((t) => db.prepare(`SELECT * FROM ${t.name}`).all());
    expect(JSON.stringify(left)).not.toContain("sam@");
    db.close();
  });
});

describe("a lost passkey", () => {
  it("sends help instead of a code, waits, and only then can codes be turned back on", () => {
    const { id, session } = passkeyOnly();
    minutes(61);
    const asked = broker.members.askToSignIn(sam, ip);
    expect(asked.mail).toEqual({ to: sam, kind: "help", data: { memberId: id } });
    expect(() => broker.members.signInWithCode(asked.handle, "00000000", "", ip)).toThrow();
    const ready = broker.members.askForHelp(id)?.readyAt;
    expect(ready).toBe(new Date(clock.getTime() + 3 * 86_400_000).toISOString());
    // Asking again doesn't start the wait over.
    days(1);
    expect(broker.members.askForHelp(id)?.readyAt).toBe(ready);
    expect(kinds()).toEqual([`${sam} helpAsked`]);
    expect(broker.ownerMail.take().map((m) => m.subject)).toContain(
      "A member needs help signing in",
    );
    expect(() => broker.members.acceptHelp(owner, id)).toThrow(/isn't over yet/);
    // Choosing a shorter wait now doesn't shorten this one.
    on({ waitDays: 1 });
    days(1.5);
    expect(() => broker.members.acceptHelp(owner, id)).toThrow(/isn't over yet/);
    days(0.5);
    expect(() => broker.members.acceptHelp({ ...owner, confirmed: false }, id)).toThrow(
      code("CF-AUTH008"),
    );
    broker.members.acceptHelp(owner, id);
    expect(broker.members.session(session)).toBeNull();
    expect(kinds()).toEqual([`${sam} helpAccepted`]);
    expect(join1().member).toMatchObject({ id, byEmail: true, help: null });
  });

  it("ends when the real owner signs in with the passkey", () => {
    const { id } = passkeyOnly();
    broker.members.askForHelp(id);
    notices();
    broker.members.signInWithPasskey("k1", 1, "Safari");
    expect(kinds()).toEqual([`${sam} helpCancelled`]);
    days(4);
    expect(() => broker.members.acceptHelp(owner, id)).toThrow(code("CF-MEM005"));
  });

  it("waits just as long when someone who manages members starts it", () => {
    const { id, session } = passkeyOnly();
    broker.members.startHelp(owner, id);
    expect(() => broker.members.acceptHelp(owner, id)).toThrow(/isn't over yet/);
    broker.members.cancelHelp(session);
    expect(broker.members.member(owner, id).help).toBeNull();
    broker.members.startHelp(owner, id);
    broker.members.refuseHelp(owner, id);
    expect(kinds()).toEqual([
      `${sam} helpAsked`,
      `${sam} helpCancelled`,
      `${sam} helpAsked`,
      `${sam} helpRefused`,
    ]);
    expect(broker.members.member(owner, id).byEmail).toBe(false);
  });

  it("isn't for an account that codes still open", () => {
    const { member } = join1();
    expect(() => broker.members.askForHelp(member.id)).toThrow(code("CF-MEM005"));
    expect(() => broker.members.startHelp(owner, member.id)).toThrow(/already sign in by email/);
  });
});

describe("managing members", () => {
  it("is for people who may, never for Claude, and asks for a passkey", () => {
    const { member } = join1();
    const m = broker.members;
    const id = member.id;
    const unsure = { ...owner, confirmed: false };
    for (const act of [
      (p: Principal) => m.add(p, "kim@example.com"),
      (p: Principal) => m.ban(p, id, true),
      (p: Principal) => m.remove(p, id),
      (p: Principal) => m.removePasskeys(p, id),
      (p: Principal) => m.startHelp(p, id),
      (p: Principal) => m.exportFor(p, id),
    ]) {
      for (const p of [claude, editor]) expect(() => act(p)).toThrow(/not allowed|can't delete/);
      expect(() => act(unsure)).toThrow(code("CF-AUTH008"));
    }
    for (const p of [claude, editor]) {
      expect(() => m.list(p)).toThrow(code("CF-AUTH001"));
      expect(() => m.member(p, id)).toThrow(code("CF-AUTH001"));
      expect(() => m.signOutMember(p, id)).toThrow(code("CF-AUTH001"));
    }
  });

  it("bans someone at once, says so, and can lift it", () => {
    const { session, member } = join1();
    broker.members.addPasskey(session, key("k1"));
    notices();
    broker.members.ban(owner, member.id, true);
    expect(broker.members.session(session)).toBeNull();
    expect(() => broker.members.signInWithPasskey("k1", 1, "")).toThrow(code("CF-MEM004"));
    minutes(2);
    expect(broker.members.askToSignIn(sam, ip).mail.kind).toBe("banned");
    expect(broker.members.list(owner, { show: "banned" }).total).toBe(1);
    broker.members.ban(owner, member.id, false);
    expect(kinds()).toEqual([`${sam} bannedNow`, `${sam} unbanned`]);
    minutes(2);
    expect(join1().member.id).toBe(member.id);
  });

  it("removes passkeys, signs them out, and deletes the account, telling them each time", () => {
    const { id, session } = passkeyOnly();
    broker.members.removePasskeys(owner, id);
    expect(broker.members.session(session)).toBeNull();
    expect(broker.members.member(owner, id)).toMatchObject({ passkeys: 0, byEmail: false });
    broker.members.signOutMember(owner, id);
    broker.members.remove(owner, id);
    // Waiting notices go with the account; the last one says everything that still matters.
    expect(kinds()).toEqual([`${sam} deletedByStaff`]);
    expect(broker.members.list(owner).total).toBe(0);
  });

  it("finds members by address, a page at a time, with requests for help first", () => {
    const { id } = passkeyOnly();
    minutes(5);
    for (const n of [1, 2, 3]) {
      minutes(1);
      broker.members.add(owner, `p${n}_%@example.com`);
    }
    broker.members.startHelp(owner, id);
    const emails = (o = {}) => broker.members.list(owner, o).members.map((m) => m.email);
    expect(emails()).toEqual([sam, "p3_%@example.com", "p2_%@example.com", "p1_%@example.com"]);
    expect(emails({ q: "P2_%" })).toEqual(["p2_%@example.com"]);
    expect(emails({ limit: 2, skip: 2 })).toEqual(["p2_%@example.com", "p1_%@example.com"]);
    expect(broker.members.list(owner, { show: "help" })).toMatchObject({ total: 1 });
  });
});

describe("notices and backups", () => {
  it("tries a notice again later, and gives up after three days", () => {
    const { session } = join1();
    broker.members.addPasskey(session, key("k1"));
    const mail = broker.members.takeMail();
    expect(mail).toMatchObject({ to: sam, kind: "passkeyAdded" });
    expect(broker.members.takeMail()).toBeNull();
    broker.members.recordMail(mail?.id ?? "", "The mail server didn't answer");
    minutes(3);
    expect(broker.members.takeMail()?.id).toBe(mail?.id);
    days(4);
    broker.tidyQueues();
    expect(broker.members.takeMail()).toBeNull();
  });

  it("keeps members as they are when a backup is restored", async () => {
    const { member, session } = join1();
    const backup = broker.backups.create(owner);
    broker.members.deleteOwn(session);
    const kim = join1("kim@example.com").member;
    broker.members.ban(owner, kim.id, true);
    await broker.backups.restore(owner, backup.name);
    const { members } = broker.members.list(owner);
    expect(members.map((m) => [m.email, Boolean(m.bannedAt)])).toEqual([["kim@example.com", true]]);
    expect(members.some((m) => m.id === member.id)).toBe(false);
  });

  it("brings members back on a new server, signed out", async () => {
    const { session } = join1();
    broker.members.addPasskey(session, key("k1"));
    const backup = broker.backups.create(owner);
    const { cpSync } = await import("node:fs");
    const from = dir;
    const fresh = open();
    cpSync(join(from, "backups"), join(dir, "backups"), { recursive: true });
    await fresh.backups.restore(owner, backup.name);
    expect(fresh.members.list(owner).members).toMatchObject([{ email: sam, passkeys: 1 }]);
    expect(fresh.members.settings()).not.toBeNull();
    expect(fresh.members.session(session)).toBeNull();
    expect(fresh.members.takeMail()).toBeNull();
  });
});
