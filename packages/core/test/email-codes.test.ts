import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
const smtp = {
  host: "smtp.example.com",
  port: "587",
  security: "starttls",
  user: "me",
  password: "app-pass",
  from: "Site <hi@example.com>",
};

let time: Date;
let broker: Broker;
let dir: string;
let sent: { to: string; subject: string; text: string }[];
const codeIn = (i = -1) => /\b(\d{6})\b/.exec(sent.at(i)?.subject ?? "")?.[1] ?? "";

beforeEach(() => {
  time = new Date("2026-12-14T12:00:00Z");
  dir = mkdtempSync(join(tmpdir(), "cf-mail-"));
  sent = [];
  broker = new Broker({
    db: openDatabase(join(dir, "site.db")),
    mailFile: join(dir, "mail.json"),
    backupDir: join(dir, "backups"),
    sendMail: async (_s, m) => {
      sent.push(m);
    },
    clock: () => time,
  });
  broker.principal(owner);
});

async function withEmail(p: Principal, email: string) {
  await broker.requestEmailChange(p, email);
  await broker.confirmEmail(p, codeIn());
}

describe("email settings", () => {
  it("keeps the password out of sight and in a private file", () => {
    expect(broker.canSendMail()).toBe(false);
    broker.setMailSettings(owner, smtp);
    expect(broker.mailSettings(owner)).toMatchObject({
      host: "smtp.example.com",
      port: 587,
      hasPassword: true,
    });
    expect(JSON.stringify(broker.mailSettings(owner))).not.toContain("app-pass");
    expect(statSync(join(dir, "mail.json")).mode & 0o777).toBe(0o600);
    broker.setMailSettings(owner, { ...smtp, password: "" });
    expect(readFileSync(join(dir, "mail.json"), "utf8")).toContain("app-pass");
    expect(() => broker.setMailSettings(owner, { ...smtp, host: "" })).toThrow(/missing or wrong/);
    const token = broker.createInvite(owner, { name: "Eve", role: "editor" });
    const { principal: editor } = broker.acceptInvite(token);
    expect(() => broker.mailSettings(editor)).toThrow(/not allowed/);
    expect(() => broker.setMailSettings(editor, smtp)).toThrow(/not allowed/);
  });
});

describe("email codes", () => {
  beforeEach(() => broker.setMailSettings(owner, smtp));

  it("confirms a new address with a code sent to it, and tells the old one", async () => {
    await withEmail(owner, "Owner@Example.com");
    expect(broker.emailOf(owner.id)).toBe("owner@example.com");
    await broker.requestEmailChange(owner, "new@example.com");
    expect(sent.at(-1)?.to).toBe("new@example.com");
    expect(broker.emailOf(owner.id)).toBe("owner@example.com");
    await broker.confirmEmail(owner, codeIn());
    expect(broker.emailOf(owner.id)).toBe("new@example.com");
    expect(sent.at(-1)).toMatchObject({
      to: "owner@example.com",
      subject: "Your email address was changed",
    });
  });

  it("each person needs their own address", async () => {
    await withEmail(owner, "owner@example.com");
    const { principal: eve } = broker.acceptInvite(
      broker.createInvite(owner, { name: "Eve", role: "editor" }),
    );
    await expect(broker.requestEmailChange(eve, "owner@example.com")).rejects.toThrow(
      /can't be used/,
    );
    await expect(broker.requestEmailChange(eve, "not an email")).rejects.toThrow(/can't be used/);
  });

  it("signs in with a code once, and says nothing about unknown addresses", async () => {
    await withEmail(owner, "owner@example.com");
    const before = sent.length;
    await broker.sendSignInCode("nobody@example.com");
    expect(sent.length).toBe(before);
    await broker.sendSignInCode("owner@example.com");
    const code = codeIn();
    expect(code).toMatch(/^\d{6}$/);
    const session = broker.signInWithCode("OWNER@example.com", code, "Safari on Mac");
    expect(broker.sessionPrincipal(session)?.id).toBe(owner.id);
    expect(broker.sessionIsFresh(session)).toBe(true);
    expect(() => broker.signInWithCode("owner@example.com", code)).toThrow(/wrong or has expired/);
  });

  it("five wrong tries or ten minutes use a code up", async () => {
    await withEmail(owner, "owner@example.com");
    await broker.sendSignInCode("owner@example.com");
    const code = codeIn();
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++)
      expect(() => broker.signInWithCode("owner@example.com", wrong)).toThrow();
    expect(() => broker.signInWithCode("owner@example.com", code)).toThrow(/wrong or has expired/);

    time = new Date(time.getTime() + 20 * 60_000);
    await broker.sendSignInCode("owner@example.com");
    const late = codeIn();
    time = new Date(time.getTime() + 11 * 60_000);
    expect(() => broker.signInWithCode("owner@example.com", late)).toThrow(/wrong or has expired/);
  });

  it("a newer code replaces an older one, and at most three go out in 15 minutes", async () => {
    await withEmail(owner, "owner@example.com");
    time = new Date(time.getTime() + 20 * 60_000);
    await broker.sendSignInCode("owner@example.com");
    const first = codeIn();
    await broker.sendSignInCode("owner@example.com");
    await broker.sendSignInCode("owner@example.com");
    const count = sent.length;
    await broker.sendSignInCode("owner@example.com");
    expect(sent.length).toBe(count);
    if (first !== codeIn())
      expect(() => broker.signInWithCode("owner@example.com", first)).toThrow();
    expect(broker.signInWithCode("owner@example.com", codeIn())).toBeTruthy();
  });

  it("a removed person gets no codes", async () => {
    const { principal: eve } = broker.acceptInvite(
      broker.createInvite(owner, { name: "Eve", role: "editor" }),
    );
    await withEmail(eve, "eve@example.com");
    broker.removePerson(owner, eve.id);
    const count = sent.length;
    await broker.sendSignInCode("eve@example.com");
    expect(sent.length).toBe(count);
  });

  it("stores only hashes of codes", async () => {
    await withEmail(owner, "owner@example.com");
    await broker.sendSignInCode("owner@example.com");
    const dump = JSON.stringify(
      openDatabase(join(dir, "site.db")).prepare("SELECT * FROM email_codes").all(),
    );
    expect(dump).not.toContain(codeIn());
  });

  it("asks nobody for a name: people are shown by email, or by role until they add one", async () => {
    const { principal: eve } = broker.acceptInvite(broker.createInvite(owner, { role: "editor" }));
    expect(eve.name).toBe("Editor without an email yet");
    await withEmail(eve, "eve@example.com");
    expect(broker.principal(eve).name).toBe("eve@example.com");
    broker.renameSelf(broker.principal(eve), "Eve L.");
    expect(broker.people(owner).find((p) => p.id === eve.id)?.name).toBe("Eve L.");
    broker.renameSelf(broker.principal(eve), "");
    expect(broker.principal(eve).name).toBe("eve@example.com");
  });

  it("codes are only for people without a passkey; a reset turns them back on", async () => {
    const { principal: admin } = broker.acceptInvite(broker.createInvite(owner, { role: "admin" }));
    const { principal: eve, session } = broker.acceptInvite(
      broker.createInvite(owner, { role: "editor" }),
    );
    await withEmail(eve, "eve@example.com");
    broker.addPasskey(eve, { id: "eve-key", publicKey: "pk", counter: 0, name: "Phone" });
    expect(sent.at(-1)?.subject).toBe("A passkey was added to your account");

    // With a passkey, asking for a code sends a note without one, and no code signs in.
    await broker.sendSignInCode("eve@example.com");
    expect(sent.at(-1)?.subject).toBe("Signing in to your site");
    expect(sent.at(-1)?.text).not.toMatch(/\b\d{6}\b/);
    expect(() => broker.signInWithCode("eve@example.com", "123456")).toThrow();

    // Only someone who manages people can reset, never their own, and the owner's only by the owner.
    await expect(broker.resetPasskeys(eve, admin.id)).rejects.toThrow(/not allowed/);
    await expect(broker.resetPasskeys(admin, admin.id)).rejects.toThrow();
    await expect(broker.resetPasskeys(admin, owner.id)).rejects.toThrow(/only the owner/);
    await broker.resetPasskeys(admin, eve.id);
    expect(broker.passkeys(owner, eve.id)).toHaveLength(0);
    expect(broker.sessionPrincipal(session)).toBeNull();
    expect(sent.at(-1)).toMatchObject({
      to: "eve@example.com",
      subject: "Your passkeys were reset",
    });

    // Now a code works, but only as a "code" session until a passkey is added.
    time = new Date(time.getTime() + 20 * 60_000);
    await broker.sendSignInCode("eve@example.com");
    const codeSession = broker.signInWithCode("eve@example.com", codeIn(), "Phone");
    expect(broker.sessionMethod(codeSession)).toBe("code");
    broker.upgradeCodeSession(broker.principal(eve), codeSession);
    expect(broker.sessionMethod(codeSession)).toBe("code");
    broker.addPasskey(broker.principal(eve), {
      id: "eve-key-2",
      publicKey: "pk",
      counter: 0,
      name: "New phone",
    });
    broker.upgradeCodeSession(broker.principal(eve), codeSession);
    expect(broker.sessionMethod(codeSession)).toBe("passkey");
  });
});
