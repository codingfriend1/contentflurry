import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { Principal } from "../access/principal.ts";
import type { Verb } from "../access/role.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { NewPasskey, PasskeyInfo } from "./broker/types.ts";
import type { Comments } from "./comments.ts";
import type { DatabaseSync } from "./database.ts";
import { isMailAddress, keepMailDays } from "./mail.ts";

/**
 * Members (D-087): visitors with an account on the public site. They're kept apart from the people
 * who run it. A member is never a principal, so no session or passkey of theirs can open the admin,
 * whatever else goes wrong. The only personal detail kept is an email address.
 *
 * They sign in with a code sent to that address, or with a passkey. Someone with a passkey can turn
 * codes off, and then getting into their mailbox isn't enough to get into their account. If they lose
 * their passkeys, they ask for help: a waiting period starts, they're told by email, and only then can
 * someone who manages members turn codes back on.
 *
 * Every notice is saved in the same step as the change it's about, so none can be lost in between.
 */

/** How long a code works, and how many wrong tries it allows. */
export const codeMinutes = 10;
const codeTries = 5;
/** Eight digits: with the limits on tries and on codes, guessing one isn't practical. */
export const codeLength = 8;
/** How recently a member must have proved who they are before changing how they sign in. */
export const memberConfirmMinutes = 10;
export const memberSessionDays = 30;
/** Someone who was added but never signed in is forgotten after this long. */
export const unjoinedDays = 30;
export const helpWaitChoices = [1, 3, 7, 14] as const;
const maxPasskeys = 20;

export interface MemberSettings {
  /** Who can become a member: anyone with an email address, or only people who are added. */
  join: "anyone" | "added";
  /** Where replies to members' emails go. Empty: the address the site sends from. */
  helpAddress: string;
  /** How long a request for help with a lost passkey waits before it can be accepted. */
  waitDays: number;
}

export interface Member {
  id: string;
  email: string;
  /** Whether a code sent to their address can sign them in. */
  codes: boolean;
  addedAt: string;
  /** Null until they first sign in. */
  joinedAt: string | null;
  bannedAt: string | null;
  passkeys: number;
  /** An open request for help with a lost passkey. */
  help: { askedAt: string; readyAt: string; byMember: boolean } | null;
  /** The last time they were here, as far as their open sign-ins show. */
  lastSeenAt: string | null;
}

export interface MemberSession {
  member: Member;
  /** Whether they proved who they are in the last few minutes. */
  fresh: boolean;
  /** Names the session without giving away its token, for checking forms. */
  name: string;
}

export interface MemberDevice {
  device: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

/** What an email to a member says. The words are written when it's sent. */
export type MemberMailKind =
  | "code"
  | "confirm"
  | "newAddress"
  | "addressTaken"
  | "noAccount"
  | "banned"
  | "help"
  | "added"
  | "passkeyAdded"
  | "passkeyRemoved"
  | "passkeysRemovedByStaff"
  | "addressChanged"
  | "codesOff"
  | "codesOn"
  | "helpAsked"
  | "helpCancelled"
  | "helpAccepted"
  | "helpRefused"
  | "signedOutByStaff"
  | "bannedNow"
  | "unbanned"
  | "deleted"
  | "deletedByStaff";

export interface MemberMail {
  to: string;
  kind: MemberMailKind;
  data: {
    code?: string;
    memberId?: string;
    newAddress?: string;
    readyAt?: string;
    byStaff?: boolean;
  };
}

/** A notice waiting to go out. */
export interface WaitingMemberMail extends MemberMail {
  id: string;
  attempts: number;
}

export interface MemberExport {
  exportedAt: string;
  account: {
    id: string;
    email: string;
    signInWithCodes: boolean;
    addedAt: string;
    joinedAt: string | null;
    bannedAt: string | null;
  };
  passkeys: { name: string; createdAt: string; lastUsedAt: string | null }[];
  signIns: { device: string; createdAt: string; lastSeenAt: string; expiresAt: string }[];
  helpRequest: { askedAt: string; readyAt: string } | null;
  comments: { at: string; name: string; text: string; status: string; page: string }[];
  activity: { at: string; summary: string }[];
}

type Purpose = "signin" | "confirm" | "address";

/** What the broker lends: its database, clock, permission checks and activity log. */
export interface BrokerHost {
  db: DatabaseSync;
  now(): string;
  tx(fn: () => void): void;
  require(p: Principal, verb: Verb, on: string, action: string): void;
  confirmed(p: Principal, action: string): void;
  audit(p: Principal, action: string, target: string, summary: string): void;
}

/** What members need from the broker besides. */
export interface MemberHost extends BrokerHost {
  record(event: {
    action: string;
    summary: string;
    principalId?: string;
    target?: string;
    ip?: string;
  }): void;
  tellOwner(message: { subject: string; text: string; path: string }): void;
  mailIsOn(): boolean;
  /** What members wrote under pages. */
  comments(): Comments;
  /** Members were turned on or off, so pages that offer signing in have to be drawn again. */
  changed(): void;
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
/** Codes are short, so they're hashed with the browser's own secret, which the database doesn't hold. */
const hashCode = (handle: string, code: string) =>
  createHmac("sha256", handle).update(code).digest("hex");
const same = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** One address, one account: capital letters don't make a different mailbox. */
const cleanAddress = (text: string): string => text.trim().toLowerCase();
/** How members are named in the activity log. Never by their address, which the log would outlive. */
export const memberPrefix = "member:";

interface MemberRow {
  id: string;
  email: string;
  codes: number;
  added_at: string;
  joined_at: string | null;
  banned_at: string | null;
  passkeys: number;
  asked_at: string | null;
  ready_at: string | null;
  by_member: number | null;
  last_seen_at: string | null;
}

const select = `SELECT m.id, m.email, m.codes, m.added_at, m.joined_at, m.banned_at, h.asked_at, h.ready_at, h.by_member,
  (SELECT count(*) FROM member_passkeys k WHERE k.member_id = m.id) AS passkeys,
  (SELECT max(s.last_seen_at) FROM member_sessions s WHERE s.member_id = m.id) AS last_seen_at
  FROM members m LEFT JOIN member_help h ON h.member_id = m.id`;

const toMember = (r: MemberRow): Member => ({
  id: r.id,
  email: r.email,
  codes: r.codes === 1,
  addedAt: r.added_at,
  joinedAt: r.joined_at,
  bannedAt: r.banned_at,
  passkeys: r.passkeys,
  help:
    r.asked_at && r.ready_at
      ? { askedAt: r.asked_at, readyAt: r.ready_at, byMember: r.by_member === 1 }
      : null,
  lastSeenAt: r.last_seen_at,
});

/** Counts tries in memory, so addresses people typed are never stored just to limit them. */
class Limits {
  private readonly seen = new Map<string, number[]>();

  /** Count one more, unless there were already `max` in the last `minutes`. */
  take(key: string, max: number, minutes: number, now: number): boolean {
    const recent = this.recent(key, minutes, now);
    if (recent.length >= max) return false;
    this.seen.set(key, [...recent, now]);
    if (this.seen.size > 10_000) this.tidy(now);
    return true;
  }

  full(key: string, max: number, minutes: number, now: number): boolean {
    return this.recent(key, minutes, now).length >= max;
  }

  private recent(key: string, minutes: number, now: number): number[] {
    return (this.seen.get(key) ?? []).filter((t) => now - t < minutes * 60_000);
  }

  private tidy(now: number): void {
    for (const [key, times] of this.seen)
      if (!times.some((t) => now - t < 86_400_000)) this.seen.delete(key);
  }
}

export class Members {
  private readonly limits = new Limits();
  private readonly host: MemberHost;

  constructor(host: MemberHost) {
    this.host = host;
  }

  private get db(): DatabaseSync {
    return this.host.db;
  }

  // ---------- settings ----------

  /** How members work on this site, or null while they're off. */
  settings(): MemberSettings | null {
    const row = this.db
      .prepare("SELECT join_by, help_address, wait_days FROM member_settings WHERE id = 1")
      .get() as { join_by: string; help_address: string; wait_days: number } | undefined;
    return row
      ? {
          join: row.join_by === "anyone" ? "anyone" : "added",
          helpAddress: row.help_address,
          waitDays: row.wait_days,
        }
      : null;
  }

  /** Turn members on, or change how they work. Codes and notices go by email, so email has to be on. */
  saveSettings(p: Principal, input: MemberSettings): void {
    this.manage(p, "set up members", true);
    this.host.require(p, "manage", "settings", "set up members");
    const helpAddress = input.helpAddress.trim();
    if (!this.host.mailIsOn())
      throw refused("email has to be set up first, because codes are sent by email");
    if (helpAddress && !isMailAddress(helpAddress))
      throw refused("the address for replies isn't an email address");
    if (!(helpWaitChoices as readonly number[]).includes(input.waitDays))
      throw refused("choose one of the waiting times listed");
    const before = this.settings();
    this.host.tx(() => {
      this.db
        .prepare(
          "INSERT OR REPLACE INTO member_settings (id, join_by, help_address, wait_days) VALUES (1, ?, ?, ?)",
        )
        .run(input.join, helpAddress, input.waitDays);
      this.host.audit(
        p,
        "member.settings",
        "members",
        `${before ? "Changed how members work" : "Turned members on"}: ${input.join === "anyone" ? "anyone can join" : "only people who are added"}, lost passkeys wait ${input.waitDays} ${input.waitDays === 1 ? "day" : "days"}`,
      );
    });
    if (!before) this.host.changed();
  }

  /** Nobody can sign in while members are off. Accounts stay, so turning it on again brings them back. */
  turnOff(p: Principal): void {
    this.manage(p, "turn members off");
    this.host.require(p, "manage", "settings", "turn members off");
    this.host.tx(() => {
      this.db.exec(
        "DELETE FROM member_settings; DELETE FROM member_sessions; DELETE FROM member_codes",
      );
      this.host.audit(p, "member.settings", "members", "Turned members off");
    });
    this.host.changed();
  }

  // ---------- signing in ----------

  /**
   * Someone asked for a code. The answer is the same whoever asks, and an email goes out in every
   * case, so nobody can find out who has an account here. `handle` goes to the browser: the code only
   * works together with it, so it can't be used from anywhere else.
   */
  askForCode(address: string, ip: string): { handle: string; mail: MemberMail } {
    const settings = this.mustBeOn();
    const email = this.address(address);
    this.limitCodes(email, ip);
    const member = this.byEmail(email);
    if (!member && !this.limits.take("new", 200, 60, this.ms()))
      throw new ContentFlurryError("CF-MEM003", { wait: "an hour" });
    const { handle, code } = this.newCode("signin", email, null);
    const mail = (
      kind: MemberMailKind,
      data: MemberMail["data"] = {},
    ): { handle: string; mail: MemberMail } => ({ handle, mail: { to: email, kind, data } });
    // In the other cases nobody is told the code, so it can't sign anyone in.
    if (member?.bannedAt) return mail("banned");
    if (member && !member.codes) return mail("help", { memberId: member.id });
    if (!member && settings.join !== "anyone") return mail("noAccount");
    return mail("code", { code });
  }

  /** Check a code. A new address becomes a member here, once they've shown that it's theirs. */
  signInWithCode(
    handle: string,
    code: string,
    device: string,
    ip: string,
  ): { session: string; member: Member; isNew: boolean } {
    const settings = this.mustBeOn();
    const row = this.useCode(handle, code, "signin", ip);
    let member = this.byEmail(row.email);
    // Their account may have changed since the code was sent.
    if (member?.bannedAt || (member && !member.codes) || (!member && settings.join !== "anyone"))
      throw new ContentFlurryError("CF-MEM002", {});
    const isNew = !member?.joinedAt;
    let session = "";
    this.host.tx(() => {
      const now = this.host.now();
      if (!member) {
        // Random, because it's shared with their passkey provider and shouldn't say when they joined.
        const id = randomUUID();
        this.db
          .prepare(
            "INSERT INTO members (id, email, codes, added_at, joined_at) VALUES (?, ?, 1, ?, ?)",
          )
          .run(id, row.email, now, now);
        member = this.byId(id);
      } else if (isNew)
        this.db.prepare("UPDATE members SET joined_at = ? WHERE id = ?").run(now, member.id);
      session = this.startSession(member.id, device);
      if (isNew) this.did(member.id, "member.join", "A member joined");
    });
    return { session, member: this.byId((member as unknown as Member).id), isNew };
  }

  /** The stored key for a sign-in attempt, with only what checking its signature needs. */
  passkeyForSignIn(
    id: string,
  ): { principalId: string; publicKey: string; counter: number; transports: string[] } | null {
    const row = this.db
      .prepare(
        "SELECT member_id, public_key, counter, transports FROM member_passkeys WHERE id = ?",
      )
      .get(id) as
      | { member_id: string; public_key: string; counter: number; transports: string }
      | undefined;
    return row
      ? {
          principalId: row.member_id,
          publicKey: row.public_key,
          counter: row.counter,
          transports: JSON.parse(row.transports) as string[],
        }
      : null;
  }

  /**
   * After a verified passkey signature. It also ends an open request for help: whoever has the
   * passkey hasn't lost it, so someone else asked.
   */
  signInWithPasskey(id: string, counter: number, device: string): string {
    this.mustBeOn();
    const member = this.ownerOf(id);
    if (member.bannedAt) throw new ContentFlurryError("CF-MEM004", {});
    let session = "";
    this.host.tx(() => {
      this.usedPasskey(id, counter);
      session = this.startSession(member.id, device);
      this.endHelp(
        member,
        "helpCancelled",
        "A request for help ended, because they signed in with a passkey",
      );
    });
    return session;
  }

  /** Whose session this is, or null when it has ended, they were banned, or members are off. */
  session(token: string): MemberSession | null {
    if (!token || !this.settings()) return null;
    const row = this.db
      .prepare(
        "SELECT id, member_id, created_at, last_seen_at, verified_at FROM member_sessions WHERE id = ? AND expires_at > ?",
      )
      .get(hash(token), this.host.now()) as
      | {
          id: string;
          member_id: string;
          created_at: string;
          last_seen_at: string;
          verified_at: string;
        }
      | undefined;
    if (!row) return null;
    const member = this.byId(row.member_id);
    if (member.bannedAt) return null;
    if (this.ms() - Date.parse(row.last_seen_at) > 5 * 60_000)
      this.db
        .prepare("UPDATE member_sessions SET last_seen_at = ? WHERE id = ?")
        .run(this.host.now(), row.id);
    return {
      member,
      fresh: this.ms() - Date.parse(row.verified_at) < memberConfirmMinutes * 60_000,
      name: `${row.member_id}:${row.created_at}`,
    };
  }

  signOut(token: string): void {
    this.db.prepare("DELETE FROM member_sessions WHERE id = ?").run(hash(token));
  }

  /** Sign out on every other device. */
  signOutOthers(token: string): void {
    const { member } = this.mine(token);
    this.db
      .prepare("DELETE FROM member_sessions WHERE member_id = ? AND id != ?")
      .run(member.id, hash(token));
  }

  devices(token: string): MemberDevice[] {
    const { member } = this.mine(token);
    const rows = this.db
      .prepare(
        "SELECT id, device, created_at, last_seen_at FROM member_sessions WHERE member_id = ? AND expires_at > ? ORDER BY last_seen_at DESC",
      )
      .all(member.id, this.host.now()) as {
      id: string;
      device: string;
      created_at: string;
      last_seen_at: string;
    }[];
    return rows.map((r) => ({
      device: r.device,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      current: r.id === hash(token),
    }));
  }

  // ---------- proving it's you again ----------

  /** A code to the address they already have. Not while codes are off: then only a passkey will do. */
  askToConfirm(token: string, ip: string): { handle: string; mail: MemberMail } {
    const { member } = this.mine(token);
    if (!member.codes) throw refused("codes are turned off for your account. Use your passkey");
    this.limitCodes(member.email, ip);
    const { handle, code } = this.newCode("confirm", member.email, member.id);
    return { handle, mail: { to: member.email, kind: "confirm", data: { code } } };
  }

  /** Returns the session's new token: the old one stops working, so a stolen copy doesn't become confirmed too. */
  confirmWithCode(token: string, handle: string, code: string, ip: string): string {
    const { member } = this.mine(token);
    const row = this.useCode(handle, code, "confirm", ip);
    if (row.member_id !== member.id || !member.codes) throw new ContentFlurryError("CF-MEM002", {});
    return this.refresh(token);
  }

  confirmWithPasskey(token: string, passkeyId: string, counter: number): string {
    const { member } = this.mine(token);
    if (this.ownerOf(passkeyId).id !== member.id) throw new ContentFlurryError("CF-MEM002", {});
    let next = "";
    this.host.tx(() => {
      this.usedPasskey(passkeyId, counter);
      next = this.refresh(token);
      this.endHelp(
        member,
        "helpCancelled",
        "A request for help ended, because they used a passkey",
      );
    });
    return next;
  }

  // ---------- a member's own account ----------

  passkeys(member: { id: string }): PasskeyInfo[] {
    const rows = this.db
      .prepare(
        "SELECT id, name, created_at, last_used_at FROM member_passkeys WHERE member_id = ? ORDER BY created_at",
      )
      .all(member.id) as {
      id: string;
      name: string;
      created_at: string;
      last_used_at: string | null;
    }[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
    }));
  }

  addPasskey(token: string, key: NewPasskey): void {
    const member = this.sure(token);
    if (member.passkeys >= maxPasskeys)
      throw refused(`an account can have ${maxPasskeys} passkeys. Remove one you don't use first`);
    this.host.tx(() => {
      this.db
        .prepare(
          "INSERT INTO member_passkeys (id, member_id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          key.id,
          member.id,
          key.publicKey,
          key.counter,
          JSON.stringify(key.transports ?? []),
          nameOf(key.name),
          this.host.now(),
        );
      this.tell(member.email, "passkeyAdded");
      this.did(member.id, "member.passkey.add", "A member added a passkey");
    });
  }

  renamePasskey(token: string, id: string, name: string): void {
    const { member } = this.mine(token);
    this.db
      .prepare("UPDATE member_passkeys SET name = ? WHERE id = ? AND member_id = ?")
      .run(nameOf(name), id, member.id);
  }

  removePasskey(token: string, id: string): void {
    const member = this.sure(token);
    if (this.ownerOf(id).id !== member.id)
      throw new ContentFlurryError("CF-DOC001", { what: "passkey", id });
    if (!member.codes && member.passkeys <= 1)
      throw refused(
        "this is your only passkey, and codes are turned off, so you couldn't sign in again. Add another passkey first, or turn codes back on",
      );
    this.host.tx(() => {
      this.db.prepare("DELETE FROM member_passkeys WHERE id = ?").run(id);
      this.tell(member.email, "passkeyRemoved");
      this.did(member.id, "member.passkey.remove", "A member removed a passkey");
    });
  }

  /** Choose whether codes sent to their address can sign in. Off needs a passkey, or they'd be locked out. */
  setCodes(token: string, on: boolean): void {
    const member = this.sure(token);
    if (member.codes === on) return;
    if (!on && !member.passkeys) throw refused("add a passkey first, so you can still sign in");
    this.host.tx(() => {
      this.db.prepare("UPDATE members SET codes = ? WHERE id = ?").run(on ? 1 : 0, member.id);
      this.db.prepare("DELETE FROM member_codes WHERE email = ?").run(member.email);
      this.db.prepare("DELETE FROM member_help WHERE member_id = ?").run(member.id);
      this.tell(member.email, on ? "codesOn" : "codesOff");
      this.did(member.id, "member.codes", `A member turned sign-in codes ${on ? "on" : "off"}`);
    });
  }

  /** A code to the new address, to show that it's theirs. Nothing changes until it's typed in. */
  askToChangeAddress(
    token: string,
    address: string,
    ip: string,
  ): { handle: string; mail: MemberMail } {
    const member = this.sure(token);
    const email = this.address(address);
    if (email === member.email) throw refused("that's already your address");
    this.limitCodes(email, ip);
    const { handle, code } = this.newCode("address", email, member.id);
    // Whoever has that account is told, rather than whoever is asking.
    return {
      handle,
      mail: this.byEmail(email)
        ? { to: email, kind: "addressTaken", data: {} }
        : { to: email, kind: "newAddress", data: { code } },
    };
  }

  changeAddress(token: string, handle: string, code: string, ip: string): string {
    const member = this.sure(token);
    const row = this.useCode(handle, code, "address", ip);
    if (row.member_id !== member.id || this.byEmail(row.email))
      throw new ContentFlurryError("CF-MEM002", {});
    this.host.tx(() => {
      this.db.prepare("UPDATE members SET email = ? WHERE id = ?").run(row.email, member.id);
      this.db.prepare("DELETE FROM member_codes WHERE email = ?").run(member.email);
      this.db
        .prepare("DELETE FROM member_sessions WHERE member_id = ? AND id != ?")
        .run(member.id, hash(token));
      // The old address hears about it, in case this wasn't them.
      this.tell(member.email, "addressChanged", { newAddress: row.email });
      this.did(member.id, "member.address", "A member changed their email address");
    });
    return row.email;
  }

  /** Everything kept about a member. Their own, or anyone's for someone who manages members. */
  exportOwn(token: string): MemberExport {
    return this.exported(this.sure(token));
  }

  deleteOwn(token: string): void {
    const member = this.sure(token);
    this.host.tx(() => {
      this.forget(member.id);
      this.tell(member.email, "deleted");
      this.did(member.id, "member.delete", "A member deleted their account");
    });
  }

  // ---------- a lost passkey ----------

  /** From the link in the email they get instead of a code. That shows it's their mailbox, and no more. */
  askForHelp(id: string): Member["help"] {
    this.mustBeOn();
    const member = this.find(id);
    if (!member || member.bannedAt || member.codes) throw new ContentFlurryError("CF-MEM005", {});
    if (!member.help)
      this.openHelp(member, true, () =>
        this.did(member.id, "member.help", "A member asked for help with a lost passkey"),
      );
    return this.byId(id).help;
  }

  /** The member says it wasn't them. */
  cancelHelp(token: string): void {
    const { member } = this.mine(token);
    this.host.tx(() =>
      this.endHelp(member, "helpCancelled", "A member cancelled a request for help"),
    );
  }

  // ---------- managing members ----------

  list(
    p: Principal,
    options: { q?: string; show?: "all" | "help" | "banned"; limit?: number; skip?: number } = {},
  ): { members: Member[]; total: number } {
    this.manage(p, "see members");
    const where = ["1 = 1"];
    const params: string[] = [];
    const q = cleanAddress(options.q ?? "");
    if (q) {
      where.push("instr(m.email, ?) > 0");
      params.push(q);
    }
    if (options.show === "help") where.push("h.member_id IS NOT NULL");
    if (options.show === "banned") where.push("m.banned_at IS NOT NULL");
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
    const rows = this.db
      .prepare(
        `${select} WHERE ${where.join(" AND ")} ORDER BY h.asked_at IS NULL, m.added_at DESC, m.id LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, Math.max(options.skip ?? 0, 0)) as unknown as MemberRow[];
    const { n } = this.db
      .prepare(
        `SELECT count(*) AS n FROM members m LEFT JOIN member_help h ON h.member_id = m.id WHERE ${where.join(" AND ")}`,
      )
      .get(...params) as { n: number };
    return { members: rows.map(toMember), total: n };
  }

  member(
    p: Principal,
    id: string,
  ): Member & { keys: PasskeyInfo[]; devices: Omit<MemberDevice, "current">[] } {
    this.manage(p, "see members");
    const member = this.byId(id);
    const devices = this.db
      .prepare(
        "SELECT device, created_at, last_seen_at FROM member_sessions WHERE member_id = ? AND expires_at > ? ORDER BY last_seen_at DESC",
      )
      .all(id, this.host.now()) as { device: string; created_at: string; last_seen_at: string }[];
    return {
      ...member,
      keys: this.passkeys(member),
      devices: devices.map((d) => ({
        device: d.device,
        createdAt: d.created_at,
        lastSeenAt: d.last_seen_at,
      })),
    };
  }

  /** How many wait for an answer, for the menu. Zero for anyone who can't see members. */
  waitingForHelp(): number {
    return (this.db.prepare("SELECT count(*) AS n FROM member_help").get() as { n: number }).n;
  }

  /** Let someone in by their address. They're told by email, and forgotten if they never sign in. */
  add(p: Principal, address: string): Member {
    this.manage(p, "add a member", true);
    this.mustBeOn();
    const email = this.address(address);
    if (this.byEmail(email)) throw refused("there's already a member with that address");
    const id = randomUUID();
    this.host.tx(() => {
      this.db
        .prepare("INSERT INTO members (id, email, codes, added_at) VALUES (?, ?, 1, ?)")
        .run(id, email, this.host.now());
      this.tell(email, "added");
      this.host.audit(p, "member.add", memberPrefix + id, "Added a member");
    });
    return this.byId(id);
  }

  /** For a member who replied to the email instead of using its link. The same wait applies. */
  startHelp(p: Principal, id: string): void {
    this.manage(p, "start helping a member back in", true);
    const member = this.byId(id);
    if (member.codes)
      throw refused(
        "codes already work for this member, so they can sign in with their email address",
      );
    if (member.bannedAt) throw refused("this member is banned. Lift the ban first");
    if (!member.help)
      this.openHelp(member, false, () =>
        this.host.audit(
          p,
          "member.help",
          memberPrefix + id,
          "Started helping a member who lost their passkey",
        ),
      );
  }

  /**
   * Turn codes back on for someone who lost their passkeys. Never before the wait is over, whoever
   * asks: that time is the real owner's only chance to notice and stop it.
   */
  acceptHelp(p: Principal, id: string): void {
    this.manage(p, "let a member sign in with codes again", true);
    const member = this.byId(id);
    if (!member.help) throw new ContentFlurryError("CF-MEM005", {});
    if (member.help.readyAt > this.host.now())
      throw refused(
        "the waiting time isn't over yet. It gives the member time to stop a request that isn't theirs",
      );
    if (member.bannedAt) throw refused("this member is banned. Lift the ban first");
    this.host.tx(() => {
      this.db.prepare("UPDATE members SET codes = 1 WHERE id = ?").run(id);
      this.db.prepare("DELETE FROM member_help WHERE member_id = ?").run(id);
      this.db.prepare("DELETE FROM member_sessions WHERE member_id = ?").run(id);
      this.tell(member.email, "helpAccepted");
      this.host.audit(
        p,
        "member.help.accept",
        memberPrefix + id,
        "Let a member sign in with codes again",
      );
    });
  }

  refuseHelp(p: Principal, id: string): void {
    this.manage(p, "refuse a request for help");
    const member = this.byId(id);
    if (!member.help) return;
    this.host.tx(() => {
      this.db.prepare("DELETE FROM member_help WHERE member_id = ?").run(id);
      this.tell(member.email, "helpRefused");
      this.host.audit(
        p,
        "member.help.refuse",
        memberPrefix + id,
        "Refused a member's request for help",
      );
    });
  }

  /** Remove one passkey, or all of them, such as from a stolen phone. Signs them out everywhere too. */
  removePasskeys(p: Principal, id: string, passkeyId?: string): void {
    this.manage(p, "remove a member's passkeys", true);
    const member = this.byId(id);
    this.host.tx(() => {
      this.db
        .prepare("DELETE FROM member_passkeys WHERE member_id = ?1 AND (?2 IS NULL OR id = ?2)")
        .run(id, passkeyId ?? null);
      this.db.prepare("DELETE FROM member_sessions WHERE member_id = ?").run(id);
      this.tell(member.email, "passkeysRemovedByStaff");
      this.host.audit(
        p,
        "member.passkey.remove",
        memberPrefix + id,
        `Removed ${passkeyId ? "a member's passkey" : "all of a member's passkeys"}`,
      );
    });
  }

  signOutMember(p: Principal, id: string): void {
    this.manage(p, "sign a member out");
    const member = this.byId(id);
    this.host.tx(() => {
      this.db.prepare("DELETE FROM member_sessions WHERE member_id = ?").run(id);
      this.tell(member.email, "signedOutByStaff");
      this.host.audit(p, "member.signOut", memberPrefix + id, "Signed a member out everywhere");
    });
  }

  ban(p: Principal, id: string, banned: boolean): void {
    this.manage(p, banned ? "ban a member" : "lift a member's ban", true);
    const member = this.byId(id);
    if (Boolean(member.bannedAt) === banned) return;
    this.host.tx(() => {
      this.db
        .prepare("UPDATE members SET banned_at = ? WHERE id = ?")
        .run(banned ? this.host.now() : null, id);
      this.db.prepare("DELETE FROM member_sessions WHERE member_id = ?").run(id);
      this.db.prepare("DELETE FROM member_codes WHERE email = ?").run(member.email);
      this.db.prepare("DELETE FROM member_help WHERE member_id = ?").run(id);
      if (banned) this.host.comments().banned(id);
      this.tell(member.email, banned ? "bannedNow" : "unbanned");
      this.host.audit(
        p,
        banned ? "member.ban" : "member.unban",
        memberPrefix + id,
        banned ? "Banned a member" : "Lifted a member's ban",
      );
    });
  }

  remove(p: Principal, id: string): void {
    this.manage(p, "delete a member's account", true);
    const member = this.byId(id);
    this.host.tx(() => {
      this.forget(id);
      this.tell(member.email, "deletedByStaff");
      this.host.audit(p, "member.delete", memberPrefix + id, "Deleted a member's account");
    });
  }

  exportFor(p: Principal, id: string): MemberExport {
    this.manage(p, "download a member's data", true);
    const data = this.exported(this.byId(id));
    this.host.audit(p, "member.export", memberPrefix + id, "Downloaded a member's data");
    return data;
  }

  // ---------- notices ----------

  /** Notices that are due, oldest first. Taking one puts its next try ahead, so it isn't sent twice. */
  takeMail(limit = 10): WaitingMemberMail[] {
    const now = this.host.now();
    const rows = this.db
      .prepare(
        "SELECT id, email, kind, data, attempts FROM member_mail WHERE next_at <= ? ORDER BY rowid LIMIT ?",
      )
      .all(now, limit) as {
      id: string;
      email: string;
      kind: MemberMailKind;
      data: string;
      attempts: number;
    }[];
    return rows.map((r) => {
      // Two minutes, ten, fifty, then every four hours until it's too old.
      const wait = Math.min(2 * 5 ** r.attempts, 240);
      this.db
        .prepare("UPDATE member_mail SET attempts = attempts + 1, next_at = ? WHERE id = ?")
        .run(this.at(wait * 60_000), r.id);
      return {
        id: r.id,
        to: r.email,
        kind: r.kind,
        data: JSON.parse(r.data) as MemberMail["data"],
        attempts: r.attempts,
      };
    });
  }

  sentMail(id: string): void {
    this.db.prepare("DELETE FROM member_mail WHERE id = ?").run(id);
  }

  /** Forget what has run out: codes, sign-ins, notices that never went out, and people who never came. */
  prune(): number {
    const now = this.host.now();
    const gone = (sql: string, at: string) => Number(this.db.prepare(sql).run(at).changes);
    return (
      gone("DELETE FROM member_codes WHERE expires_at <= ?", now) +
      gone("DELETE FROM member_sessions WHERE expires_at <= ?", now) +
      gone("DELETE FROM member_mail WHERE at < ?", this.at(-keepMailDays * 86_400_000)) +
      gone(
        "DELETE FROM members WHERE joined_at IS NULL AND banned_at IS NULL AND added_at < ?",
        this.at(-unjoinedDays * 86_400_000),
      )
    );
  }

  // ---------- inside ----------

  /** People only: no tool, plugin or Claude can see or change who the members are. */
  private manage(p: Principal, action: string, confirm = false): void {
    this.host.require(p, "manage", "members", action);
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action,
        permission: "a person's account",
      });
    if (confirm) this.host.confirmed(p, action);
  }

  private mustBeOn(): MemberSettings {
    const settings = this.settings();
    if (!settings) throw new ContentFlurryError("CF-MEM006", {});
    return settings;
  }

  private address(text: string): string {
    const email = cleanAddress(text);
    if (!isMailAddress(email))
      throw refused("that doesn't look like an email address. It should be like name@example.com");
    return email;
  }

  /** One a minute and five an hour for an address, so nobody can fill a stranger's mailbox from here. */
  private limitCodes(email: string, ip: string): void {
    const now = this.ms();
    // Only its hash, so what people typed isn't kept even in memory.
    const key = `to:${hash(email)}`;
    if (this.limits.full(`${key}:minute`, 1, 1, now))
      throw new ContentFlurryError("CF-MEM003", { wait: "a minute" });
    if (this.limits.full(key, 5, 60, now))
      throw new ContentFlurryError("CF-MEM003", { wait: "an hour" });
    if (this.limits.full(`${key}:day`, 15, 1440, now))
      throw new ContentFlurryError("CF-MEM003", { wait: "a day" });
    // Without a visitor's address, everyone would share one limit, so there's none.
    if (ip !== "local" && !this.limits.take(`from:${ip}`, 30, 60, now))
      throw new ContentFlurryError("CF-MEM003", { wait: "an hour" });
    this.limits.take(`${key}:minute`, 1, 1, now);
    this.limits.take(key, 5, 60, now);
    this.limits.take(`${key}:day`, 15, 1440, now);
  }

  private newCode(
    purpose: Purpose,
    email: string,
    memberId: string | null,
  ): { handle: string; code: string } {
    const handle = randomBytes(32).toString("base64url");
    const code = String(randomInt(10 ** codeLength)).padStart(codeLength, "0");
    // A new code replaces the one before, so only the latest email works.
    this.db.prepare("DELETE FROM member_codes WHERE email = ? AND purpose = ?").run(email, purpose);
    this.db
      .prepare(
        "INSERT INTO member_codes (id, purpose, email, member_id, code, tries, expires_at) VALUES (?, ?, ?, ?, ?, 0, ?)",
      )
      .run(
        hash(handle),
        purpose,
        email,
        memberId,
        hashCode(handle, code),
        this.at(codeMinutes * 60_000),
      );
    return { handle, code };
  }

  /** Check a code and use it up. Wrong ones count, and the last one allowed ends it. */
  private useCode(
    handle: string,
    typed: string,
    purpose: Purpose,
    ip: string,
  ): { email: string; member_id: string | null } {
    const code = typed.replace(/\D/g, "");
    const id = hash(handle);
    const row = this.db
      .prepare(
        "SELECT email, member_id, code, tries FROM member_codes WHERE id = ? AND purpose = ? AND expires_at > ?",
      )
      .get(id, purpose, this.host.now()) as
      | { email: string; member_id: string | null; code: string; tries: number }
      | undefined;
    if (!row) throw new ContentFlurryError("CF-MEM002", {});
    if (!same(row.code, hashCode(handle, code))) {
      if (row.tries + 1 >= codeTries) {
        this.db.prepare("DELETE FROM member_codes WHERE id = ?").run(id);
        this.host.record({
          action: "member.codes.wrong",
          summary: "Too many wrong sign-in codes in a row",
          ip,
        });
        throw new ContentFlurryError("CF-MEM002", {});
      }
      this.db.prepare("UPDATE member_codes SET tries = tries + 1 WHERE id = ?").run(id);
      throw new ContentFlurryError("CF-MEM001", {});
    }
    this.db.prepare("DELETE FROM member_codes WHERE id = ?").run(id);
    return row;
  }

  private startSession(memberId: string, device: string): string {
    const token = randomBytes(32).toString("base64url");
    const now = this.host.now();
    this.db
      .prepare(
        "INSERT INTO member_sessions (id, member_id, device, created_at, last_seen_at, verified_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        hash(token),
        memberId,
        device.slice(0, 200),
        now,
        now,
        now,
        this.at(memberSessionDays * 86_400_000),
      );
    return token;
  }

  private refresh(token: string): string {
    const next = randomBytes(32).toString("base64url");
    this.db
      .prepare("UPDATE member_sessions SET id = ?, verified_at = ? WHERE id = ?")
      .run(hash(next), this.host.now(), hash(token));
    return next;
  }

  private mine(token: string): MemberSession {
    const session = this.session(token);
    if (!session) throw new ContentFlurryError("CF-MEM007", {});
    return session;
  }

  /** Their account, if they proved who they are in the last few minutes. */
  private sure(token: string): Member {
    const session = this.mine(token);
    if (!session.fresh) throw new ContentFlurryError("CF-MEM008", {});
    return session.member;
  }

  private openHelp(member: Member, byMember: boolean, log: () => void): void {
    const days = this.settings()?.waitDays ?? 3;
    const readyAt = this.at(days * 86_400_000);
    this.host.tx(() => {
      this.db
        .prepare(
          "INSERT INTO member_help (member_id, asked_at, ready_at, by_member) VALUES (?, ?, ?, ?)",
        )
        .run(member.id, this.host.now(), readyAt, byMember ? 1 : 0);
      this.tell(member.email, "helpAsked", { readyAt, byStaff: !byMember });
      log();
      if (byMember)
        this.host.tellOwner({
          subject: "A member needs help signing in",
          text: `Someone says they lost their passkey. You can let them sign in with codes again in ${days} ${days === 1 ? "day" : "days"}, once you're satisfied it's really them.`,
          path: `/admin/members/${member.id}`,
        });
    });
  }

  private endHelp(member: Member, kind: MemberMailKind, summary: string): void {
    if (!member.help) return;
    this.db.prepare("DELETE FROM member_help WHERE member_id = ?").run(member.id);
    this.tell(member.email, kind);
    this.did(member.id, "member.help.cancel", summary);
  }

  private exported(member: Member): MemberExport {
    const all = <T>(sql: string) => this.db.prepare(sql).all(member.id) as T[];
    const key = memberPrefix + member.id;
    return {
      exportedAt: this.host.now(),
      account: {
        id: member.id,
        email: member.email,
        signInWithCodes: member.codes,
        addedAt: member.addedAt,
        joinedAt: member.joinedAt,
        bannedAt: member.bannedAt,
      },
      passkeys: this.passkeys(member).map(({ name, createdAt, lastUsedAt }) => ({
        name,
        createdAt,
        lastUsedAt,
      })),
      signIns: all<{
        device: string;
        created_at: string;
        last_seen_at: string;
        expires_at: string;
      }>(
        "SELECT device, created_at, last_seen_at, expires_at FROM member_sessions WHERE member_id = ? ORDER BY created_at",
      ).map((s) => ({
        device: s.device,
        createdAt: s.created_at,
        lastSeenAt: s.last_seen_at,
        expiresAt: s.expires_at,
      })),
      helpRequest: member.help
        ? { askedAt: member.help.askedAt, readyAt: member.help.readyAt }
        : null,
      comments: this.host.comments().exported(member.id),
      activity: this.db
        .prepare(
          "SELECT at, summary FROM audit_log WHERE principal_id = ?1 OR target = ?1 ORDER BY at",
        )
        .all(key) as { at: string; summary: string }[],
    };
  }

  /** Remove everything about a member. The activity log only ever had a random id for them. */
  private forget(id: string): void {
    const { email } = this.byId(id);
    this.db.prepare("DELETE FROM member_codes WHERE email = ?1 OR member_id = ?2").run(email, id);
    this.db.prepare("DELETE FROM member_mail WHERE email = ?").run(email);
    for (const table of ["member_passkeys", "member_sessions", "member_help"])
      this.db.prepare(`DELETE FROM ${table} WHERE member_id = ?`).run(id);
    this.host.comments().forget(id);
    this.db.prepare("DELETE FROM members WHERE id = ?").run(id);
  }

  private tell(email: string, kind: MemberMailKind, data: MemberMail["data"] = {}): void {
    const now = this.host.now();
    this.db
      .prepare(
        "INSERT INTO member_mail (id, email, kind, data, at, attempts, next_at) VALUES (?, ?, ?, ?, ?, 0, ?)",
      )
      .run(randomUUID(), email, kind, JSON.stringify(data), now, now);
  }

  private did(id: string, action: string, summary: string): void {
    this.host.record({
      action,
      summary,
      principalId: memberPrefix + id,
      target: memberPrefix + id,
    });
  }

  private usedPasskey(id: string, counter: number): void {
    this.db
      .prepare("UPDATE member_passkeys SET counter = ?, last_used_at = ? WHERE id = ?")
      .run(counter, this.host.now(), id);
  }

  private ownerOf(passkeyId: string): Member {
    const row = this.db
      .prepare("SELECT member_id FROM member_passkeys WHERE id = ?")
      .get(passkeyId) as { member_id: string } | undefined;
    if (!row) throw new ContentFlurryError("CF-MEM002", {});
    return this.byId(row.member_id);
  }

  private find(id: string): Member | null {
    const row = this.db.prepare(`${select} WHERE m.id = ?`).get(id) as unknown as
      | MemberRow
      | undefined;
    return row ? toMember(row) : null;
  }

  private byId(id: string): Member {
    const member = this.find(id);
    if (!member) throw new ContentFlurryError("CF-DOC001", { what: "member", id });
    return member;
  }

  private byEmail(email: string): Member | null {
    const row = this.db.prepare(`${select} WHERE m.email = ?`).get(email) as unknown as
      | MemberRow
      | undefined;
    return row ? toMember(row) : null;
  }

  private ms(): number {
    return Date.parse(this.host.now());
  }

  private at(ms: number): string {
    return new Date(this.ms() + ms).toISOString();
  }
}

const refused = (reason: string) => new ContentFlurryError("CF-MEM009", { reason });
const nameOf = (text: string) => text.trim().slice(0, 100) || "Passkey";
