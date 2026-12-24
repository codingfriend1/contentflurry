import { randomUUID } from "node:crypto";
import type { Device, EmailCodes, PasskeyToCheck, SignIns } from "@contentflurry/authentication";
import type { AbilityName } from "../access/abilities.ts";
import type { Action } from "../access/action.ts";
import type { Principal } from "../access/principal.ts";
import type { Operation, Told, Use } from "../access/role.ts";
import { emailCodesFor, signInsFor } from "../accounts/accounts.ts";
import { askedEachTime, type Content, type SiteRole } from "../collections/asking.ts";
import { part } from "../collections/settings.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { KeptAbout } from "./about-people.ts";
import type { NewPasskey, PasskeyInfo } from "./broker/types.ts";
import type { Comments } from "./comments.ts";
import type { Database } from "./database.ts";
import type { Groups, InGroup } from "./groups.ts";
import type { Insights } from "./insights.ts";
import { cleanAddress, isMailAddress } from "./mail.ts";
import type { Users } from "./users.ts";

/**
 * Members (D-087): visitors with an account on the public site. They're kept apart from the people
 * who run it. A member is never a principal, so no session or passkey of theirs can open the admin,
 * whatever else goes wrong. The only personal detail kept is an email address.
 *
 * They sign in by email, with a code or a link, or with a passkey. Someone with a passkey can turn
 * email off, and then getting into their mailbox isn't enough to get into their account. If they lose
 * their passkeys, they ask for help: a waiting period starts, they're told by email, and only then can
 * someone who manages members turn it back on.
 *
 * Every notice is saved in the same step as the change it's about, so none can be lost in between.
 */

/** How recently a member must have proved who they are before changing how they sign in. */
export const memberConfirmMinutes = 10;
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
  /** Whether an email to their address can sign them in. */
  byEmail: boolean;
  /** Whether they hear by email when someone answers their comment. */
  answers: boolean;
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
  /** The groups they are in now, for the pages kept for them. */
  groups: string[];
  /** Whether they proved who they are in the last few minutes. */
  fresh: boolean;
  /** Names the session without giving away its token, for checking forms. */
  name: string;
}

/** What an email to a member says. The words are written when it's sent. */
export type MemberMailKind =
  | "code"
  | "signIn"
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
  | "emailOff"
  | "emailOn"
  | "helpAsked"
  | "helpCancelled"
  | "helpAccepted"
  | "helpRefused"
  | "signedOutByStaff"
  | "bannedNow"
  | "unbanned"
  | "deleted"
  | "deletedByStaff"
  | "answered";

export interface MemberMail {
  to: string;
  kind: MemberMailKind;
  data: {
    code?: string;
    /** The secret in the link that signs them in, and the page to go on to. */
    link?: string;
    next?: string;
    memberId?: string;
    newAddress?: string;
    readyAt?: string;
    byStaff?: boolean;
    /** Who answered their comment, if they gave a name, and on which page. */
    name?: string;
    title?: string;
    path?: string;
  };
}

/** A notice waiting to go out. */
export interface WaitingMemberMail extends MemberMail {
  id: string;
}

export interface MemberExport {
  exportedAt: string;
  account: {
    id: string;
    email: string;
    signInByEmail: boolean;
    addedAt: string;
    joinedAt: string | null;
    bannedAt: string | null;
  };
  passkeys: { name: string; createdAt: string; lastUsedAt: string | null }[];
  signIns: { device: string; createdAt: string; lastSeenAt: string; expiresAt: string }[];
  helpRequest: { askedAt: string; readyAt: string } | null;
  comments: { at: string; name: string; text: string; status: string; page: string }[];
  /** What they pressed, such as a heart, where only members can. */
  events: ReturnType<Insights["ofMember"]>;
  /** What plugins and the site keep about them, such as orders, with what each says. */
  kept: KeptAbout[];
  groups: InGroup[];
  kinds: ReturnType<Users["of"]>;
  activity: { at: string; summary: string }[];
}

interface SignedIn {
  session: string;
  member: Member;
  isNew: boolean;
}

/** What the broker lends: its database, clock, permission checks and activity log. */
export interface BrokerHost {
  db: Database;
  now(): string;
  allow(p: Principal, action: Action): void;
  /** Whether a role of theirs opens this ability, within its limits (D-254). */
  able(p: Principal, ability: AbilityName, use?: Omit<Use, "at">): { tell: readonly Told[] };
  change<T>(run: () => T): T;
  tx<T>(fn: () => T): T;
  /** `logged` is what the server log says when the summary names a person (see `Store.audit`). */
  audit(p: Principal, action: string, target: string, summary: string, logged?: string): void;
  /** The site's collections, asked as this person, checked by their roles (D-253). */
  asPerson(p: Principal): { content: Content };
  /** The site's collections, asked as one of its own jobs. */
  asRole(role: SiteRole): { content: Content };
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
  groups(): Groups;
  insights(): Insights;
  users(): Users;
  /** Items about whoever has this address, such as their orders (D-211). */
  keptAbout(email: string): KeptAbout[];
  /** Remove them. */
  forgetAbout(email: string): void;
  /** Members were turned on or off, so pages that offer signing in have to be drawn again. */
  changed(): void;
}

/** How members are named in the activity log. Never by their address, which the log would outlive. */
export const memberPrefix = "member:";

interface MemberRow {
  id: string;
  email: string;
  byEmail: number;
  answers: number;
  addedAt: string;
  joinedAt: string | null;
  bannedAt: string | null;
  passkeys: number;
  askedAt: string | null;
  readyAt: string | null;
  byMember: number | null;
  lastSeenAt: string | null;
}

const select = `SELECT m.id, m.email, m.by_email, m.answers, m.added_at, m.joined_at, m.banned_at, h.asked_at, h.ready_at, h.by_member,
  (SELECT count(*) FROM member_passkeys k WHERE k.person_id = m.id) AS passkeys,
  (SELECT max(s.last_seen_at) FROM member_sessions s WHERE s.person_id = m.id) AS last_seen_at
  FROM members m LEFT JOIN member_help h ON h.member_id = m.id`;

const toMember = (r: MemberRow): Member => ({
  id: r.id,
  email: r.email,
  byEmail: r.byEmail === 1,
  answers: r.answers === 1,
  addedAt: r.addedAt,
  joinedAt: r.joinedAt,
  bannedAt: r.bannedAt,
  passkeys: r.passkeys,
  help:
    r.askedAt && r.readyAt
      ? { askedAt: r.askedAt, readyAt: r.readyAt, byMember: r.byMember === 1 }
      : null,
  lastSeenAt: r.lastSeenAt,
});

export class Members {
  private readonly host: MemberHost;

  private readonly signIns: SignIns;
  private readonly codes: EmailCodes;

  constructor(host: MemberHost) {
    this.host = host;
    this.signIns = signInsFor({
      sessions: askedEachTime(() => host.asRole("members").content.memberSessions),
      passkeys: askedEachTime(() => host.asRole("members").content.memberPasskeys),
      now: host.now,
      confirmMinutes: memberConfirmMinutes,
    });
    this.codes = emailCodesFor({
      codes: askedEachTime(() => host.asRole("members").content.memberCodes),
      now: host.now,
      guessed: (ip) =>
        host.record({
          action: "member.codes.wrong",
          summary: "Too many wrong sign-in codes in a row",
          ip,
        }),
    });
  }

  private get db(): Database {
    return this.host.db;
  }

  // ---------- settings ----------

  /** How members work on this site, or null while they're off. */
  settings(): MemberSettings | null {
    const row = part(this.db, "members").get();
    return row
      ? {
          join: row.joinBy === "anyone" ? "anyone" : "added",
          helpAddress: row.helpAddress,
          waitDays: row.waitDays,
        }
      : null;
  }

  /** Turn members on, or change how they work. Codes and notices go by email, so email has to be set up. */
  saveSettings(p: Principal, input: MemberSettings): void {
    this.manage(p, "set up members", true);
    const members = part(this.host.asPerson(p).content.settings, "members");
    members.checkChange();
    const helpAddress = input.helpAddress.trim();
    if (!this.host.mailIsOn())
      throw refused("email has to be set up first, because codes are sent by email");
    if (helpAddress && !isMailAddress(helpAddress))
      throw refused("the address for replies isn't an email address");
    if (!(helpWaitChoices as readonly number[]).includes(input.waitDays))
      throw refused("choose one of the waiting times listed");
    const before = this.settings();
    this.host.change(() => {
      members.save({
        joinBy: input.join,
        helpAddress,
        waitDays: input.waitDays,
      });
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
    const members = part(this.host.asPerson(p).content.settings, "members");
    this.host.change(() => {
      members.remove();
      const { memberSessions, memberCodes } = this.host.asRole("members").content;
      memberSessions.remove({});
      memberCodes.remove({});
      this.host.audit(p, "member.settings", "members", "Turned members off");
    });
    this.host.changed();
  }

  // ---------- signing in ----------

  /**
   * Someone asked to sign in by email. The answer is the same whoever asks, and an email goes out in
   * every case, so nobody can find out who has an account here.
   */
  askToSignIn(address: string, ip: string): { handle: string; mail: MemberMail } {
    const settings = this.mustBeOn();
    const email = this.address(address);
    const member = this.byEmail(email);
    this.codes.limit(email, ip, !member);
    const { handle, code, link } = this.codes.make("signin", email);
    const mail = (
      kind: MemberMailKind,
      data: MemberMail["data"] = {},
    ): { handle: string; mail: MemberMail } => ({ handle, mail: { to: email, kind, data } });
    // In the other cases nobody is told the code or the link, so they can't sign anyone in.
    if (member?.bannedAt) return mail("banned");
    if (member && !member.byEmail) return mail("help", { memberId: member.id });
    if (!member && settings.join !== "anyone") return mail("noAccount");
    return mail("code", { code, link });
  }

  /** With the code, in the browser that asked. */
  signInWithCode(handle: string, code: string, device: string, ip: string): SignedIn {
    this.mustBeOn();
    return this.arrive(this.codes.useCode("signin", handle, code, ip).email, device, true);
  }

  /** The address a link in an email signs in, without using it. Null when it has stopped working. */
  linkFor(link: string): string | null {
    this.mustBeOn();
    return this.codes.readLink("signin", link)?.email ?? null;
  }

  /**
   * With the link, in any browser. It doesn't count as just having proved who they are: a link is
   * easily passed on, so sensitive changes still ask.
   */
  signInWithLink(link: string, device: string): SignedIn {
    this.mustBeOn();
    return this.arrive(this.codes.useLink("signin", link).email, device, false);
  }

  /** Someone showed that an address is theirs. A new one becomes a member here. */
  private arrive(email: string, device: string, fresh: boolean): SignedIn {
    const known = this.byEmail(email);
    // Their account may have changed since the email was sent.
    if (known ? known.bannedAt || !known.byEmail : this.mustBeOn().join !== "anyone")
      throw new ContentFlurryError("CF-MEM002", {});
    const isNew = !known?.joinedAt;
    return this.host.tx(() => {
      const now = this.host.now();
      // Random, because it's shared with their passkey provider and shouldn't say when they joined.
      const id = known?.id ?? randomUUID();
      if (!known) this.db.members.add({ id, email, addedAt: now, joinedAt: now });
      else if (isNew) this.db.members.find({ id }).set({ joinedAt: now });
      this.host.comments().claim(id, email);
      const session = this.signIns.start(id, device, { fresh });
      if (isNew) this.did(id, "member.join", "A member joined");
      return { session, member: this.byId(id), isNew };
    });
  }

  /** The stored key for a sign-in attempt, with only what checking its signature needs. */
  passkeyForSignIn(id: string): PasskeyToCheck | null {
    return this.signIns.passkey(id);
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
      this.signIns.usedPasskey(id, counter);
      session = this.signIns.start(member.id, device);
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
    const found = this.settings() && this.signIns.find(token);
    if (!found) return null;
    const member = this.byId(found.personId);
    if (member.bannedAt) return null;
    this.signIns.seen(token);
    const groups = this.host
      .groups()
      .of(member.email)
      .map((g) => g.group);
    return { member, groups, fresh: found.fresh, name: found.name };
  }

  signOut(token: string): void {
    this.signIns.end(token);
  }

  /** Sign out on every other device. */
  signOutOthers(token: string): void {
    this.signIns.endAll(this.mine(token).member.id, token);
  }

  devices(token: string): Device[] {
    return this.signIns.devices(this.mine(token).member.id, token);
  }

  // ---------- proving it's you again ----------

  /** A code to the address they already have. Not while signing in by email is off: then only a passkey will do. */
  askToConfirm(token: string, ip: string): { handle: string; mail: MemberMail } {
    const { member } = this.mine(token);
    if (!member.byEmail)
      throw refused("signing in by email is turned off for your account. Use your passkey");
    this.codes.limit(member.email, ip);
    const { handle, code } = this.codes.make("confirm", member.email, member.id);
    return { handle, mail: { to: member.email, kind: "confirm", data: { code } } };
  }

  /** Returns the session's new token: the old one stops working, so a stolen copy doesn't become confirmed too. */
  confirmWithCode(token: string, handle: string, code: string, ip: string): string {
    const { member } = this.mine(token);
    const row = this.codes.useCode("confirm", handle, code, ip);
    if (row.personId !== member.id || !member.byEmail)
      throw new ContentFlurryError("CF-MEM002", {});
    return this.signIns.confirm(token);
  }

  confirmWithPasskey(token: string, passkeyId: string, counter: number): string {
    const { member } = this.mine(token);
    if (this.ownerOf(passkeyId).id !== member.id) throw new ContentFlurryError("CF-MEM002", {});
    let next = "";
    this.host.tx(() => {
      this.signIns.usedPasskey(passkeyId, counter);
      next = this.signIns.confirm(token);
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
    return this.signIns.passkeys(member.id);
  }

  addPasskey(token: string, key: NewPasskey): void {
    const member = this.sure(token);
    if (member.passkeys >= maxPasskeys)
      throw refused(`an account can have ${maxPasskeys} passkeys. Remove one you don't use first`);
    this.host.tx(() => {
      this.signIns.addPasskey(member.id, key);
      this.tell(member.email, "passkeyAdded");
      this.did(member.id, "member.passkey.add", "A member added a passkey");
    });
  }

  renamePasskey(token: string, id: string, name: string): void {
    this.signIns.renamePasskey(this.mine(token).member.id, id, name);
  }

  removePasskey(token: string, id: string): void {
    const member = this.sure(token);
    if (this.ownerOf(id).id !== member.id)
      throw new ContentFlurryError("CF-DOC001", { what: "passkey", id });
    if (!member.byEmail && member.passkeys <= 1)
      throw refused(
        "this is your only passkey, and signing in by email is turned off, so you couldn't sign in again. Add another passkey first, or turn signing in by email back on",
      );
    this.host.tx(() => {
      this.signIns.removePasskeys(member.id, id);
      this.tell(member.email, "passkeyRemoved");
      this.did(member.id, "member.passkey.remove", "A member removed a passkey");
    });
  }

  /** Choose whether an email to their address can sign them in. Off needs a passkey, or they'd be locked out. */
  setByEmail(token: string, on: boolean): void {
    const member = this.sure(token);
    if (member.byEmail === on) return;
    if (!on && !member.passkeys) throw refused("add a passkey first, so you can still sign in");
    this.host.tx(() => {
      this.db.members.find({ id: member.id }).set({ byEmail: on });
      this.codes.forget(member.email);
      this.db.memberHelp.find({ memberId: member.id }).remove();
      this.tell(member.email, on ? "emailOn" : "emailOff");
      this.did(
        member.id,
        "member.byEmail",
        `A member turned signing in by email ${on ? "on" : "off"}`,
      );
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
    this.codes.limit(email, ip);
    const { handle, code } = this.codes.make("address", email, member.id);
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
    const row = this.codes.useCode("address", handle, code, ip);
    if (row.personId !== member.id || this.byEmail(row.email))
      throw new ContentFlurryError("CF-MEM002", {});
    this.host.tx(() => {
      this.db.members.find({ id: member.id }).set({ email: row.email });
      this.host.groups().moved(member.email, row.email);
      this.host.users().moved(member.email, row.email);
      this.host.comments().claim(member.id, row.email);
      this.codes.forget(member.email);
      this.signIns.endAll(member.id, token);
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

  /** From the link in the email they get instead. That shows it's their mailbox, and no more. */
  askForHelp(id: string): Member["help"] {
    this.mustBeOn();
    const member = this.find(id);
    if (!member || member.bannedAt || member.byEmail) throw new ContentFlurryError("CF-MEM005", {});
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

  /** A page of them for the admin, with how many there are. `people.members.find` is for code. */
  list(
    p: Principal,
    options: { q?: string; show?: "all" | "help" | "banned"; limit?: number; skip?: number } = {},
  ): { members: Member[]; total: number } {
    this.manage(p, "see members", false, "see");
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
    const rows = this.db.ask<MemberRow>(
      `${select} WHERE ${where.join(" AND ")} ORDER BY h.asked_at IS NULL, m.added_at DESC, m.id LIMIT ? OFFSET ?`,
      ...params,
      limit,
      Math.max(options.skip ?? 0, 0),
    );
    const [count] = this.db.ask<{ n: number }>(
      `SELECT count(*) AS n FROM members m LEFT JOIN member_help h ON h.member_id = m.id WHERE ${where.join(" AND ")}`,
      ...params,
    );
    return { members: rows.map(toMember), total: count?.n ?? 0 };
  }

  /** A member, with how they sign in, or null. */
  get(p: Principal, id: string): (Member & { keys: PasskeyInfo[]; devices: Device[] }) | null {
    this.manage(p, "see members", false, "see");
    const member = this.find(id);
    return member && { ...member, keys: this.passkeys(member), devices: this.signIns.devices(id) };
  }

  /** How many wait for an answer, for the menu. Zero for anyone who can't see members. */
  waitingForHelp(): number {
    return this.db.memberHelp.count();
  }

  /** Let someone in by their address. They're told by email, and forgotten if they never sign in. */
  create(p: Principal, address: string): Member {
    this.manage(p, "add a member", true, "create");
    this.mustBeOn();
    const email = this.address(address);
    if (this.byEmail(email)) throw refused("there's already a member with that address");
    const id = randomUUID();
    this.host.change(() => {
      this.db.members.add({ id, email, byEmail: true, addedAt: this.host.now() });
      this.tell(email, "added");
      this.host.audit(p, "member.add", memberPrefix + id, "Added a member");
    });
    return this.byId(id);
  }

  /** For a member who replied to the email instead of using its link. The same wait applies. */
  startHelp(p: Principal, id: string): void {
    this.manage(p, "start helping a member back in", true);
    const member = this.byId(id);
    if (member.byEmail) throw refused("this member can already sign in by email");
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
   * Turn signing in by email back on for someone who lost their passkeys. Never before the wait is over, whoever
   * asks: that time is the real owner's only chance to notice and stop it.
   */
  acceptHelp(p: Principal, id: string): void {
    this.manage(p, "let a member sign in by email again", true);
    const member = this.byId(id);
    if (!member.help) throw new ContentFlurryError("CF-MEM005", {});
    if (member.help.readyAt > this.host.now())
      throw refused(
        "the waiting time isn't over yet. It gives the member time to stop a request that isn't theirs",
      );
    if (member.bannedAt) throw refused("this member is banned. Lift the ban first");
    this.host.change(() => {
      this.db.members.find({ id }).set({ byEmail: true });
      this.db.memberHelp.find({ memberId: id }).remove();
      this.signIns.endAll(id);
      this.tell(member.email, "helpAccepted");
      this.host.audit(
        p,
        "member.help.accept",
        memberPrefix + id,
        "Let a member sign in by email again",
      );
    });
  }

  /**
   * Email someone a link that signs them in, when they can't find the way themselves. The link is made
   * as the email goes out (`takeMail`), so it's never kept where staff or a backup could have it.
   */
  sendSignIn(p: Principal, id: string): void {
    this.manage(p, "email a member a way to sign in");
    this.mustBeOn();
    const member = this.byId(id);
    if (member.bannedAt) throw refused("this member is banned. Lift the ban first");
    if (!member.byEmail)
      throw refused("this member turned off signing in by email, so only a passkey lets them in");
    this.codes.limit(member.email, "local");
    this.host.change(() => {
      this.tell(member.email, "signIn");
      this.host.audit(
        p,
        "member.sendSignIn",
        memberPrefix + id,
        "Emailed a member a way to sign in",
      );
    });
  }

  refuseHelp(p: Principal, id: string): void {
    this.manage(p, "refuse a request for help");
    const member = this.byId(id);
    if (!member.help) return;
    this.host.change(() => {
      this.db.memberHelp.find({ memberId: id }).remove();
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
    this.host.change(() => {
      this.signIns.removePasskeys(id, passkeyId);
      this.signIns.endAll(id);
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
    this.host.change(() => {
      this.signIns.endAll(id);
      this.tell(member.email, "signedOutByStaff");
      this.host.audit(p, "member.signOut", memberPrefix + id, "Signed a member out everywhere");
    });
  }

  ban(p: Principal, id: string, banned: boolean): void {
    if (p.kind === "plugin") this.host.users().may(p, "ban", "members");
    else this.manage(p, banned ? "ban a member" : "lift a member's ban", true);
    const member = this.byId(id);
    if (Boolean(member.bannedAt) === banned) return;
    this.host.change(() => {
      this.db.members.find({ id }).set({ bannedAt: banned ? this.host.now() : null });
      this.signIns.endAll(id);
      this.codes.forget(member.email);
      this.db.memberHelp.find({ memberId: id }).remove();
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
    if (p.kind === "plugin") this.host.users().may(p, "remove", "members");
    else this.manage(p, "delete a member's account", true, "delete");
    const member = this.byId(id);
    this.host.change(() => {
      this.forget(id);
      this.tell(member.email, "deletedByStaff");
      this.host.audit(p, "member.delete", memberPrefix + id, "Deleted a member's account");
    });
  }

  exportFor(p: Principal, id: string): MemberExport {
    this.manage(p, "download a member's data", true, "see");
    const data = this.exported(this.byId(id));
    this.host.audit(p, "member.export", memberPrefix + id, "Downloaded a member's data");
    return data;
  }

  // ---------- notices ----------

  /** Someone answered their comment. Nothing of what it says, so one that's deleted is really gone. */
  tellAnswered(id: string, about: { name: string; title: string; path: string }): void {
    const member = this.find(id);
    if (!member?.answers || member.bannedAt) return;
    this.tell(member.email, "answered", { ...about, memberId: id });
  }

  /** Whether someone hears about answers. From their account, or from the link in such an email. */
  hearAnswers(id: string, on: boolean): void {
    this.host.tx(() => this.db.members.find({ id }).set({ answers: on }));
  }

  /** The member with this address who has signed in with it, so it's known to be theirs. */
  ownerOfAddress(address: string): string | null {
    const member = this.byEmail(cleanAddress(address));
    return member?.joinedAt ? member.id : null;
  }

  /** The next notice that's due, if any. Say how it went with `recordMail`. */
  takeMail(): WaitingMemberMail | null {
    const mail = this.db.memberMail.take(this.host.now());
    if (!mail) return null;
    const kind = mail.kind as MemberMailKind;
    const data =
      kind === "signIn" ? { link: this.codes.make("signin", mail.email).link } : mail.data;
    return { id: mail.id, to: mail.email, kind, data };
  }

  /** `problem` is null when it was sent. */
  recordMail(id: string, problem: string | null): void {
    const now = this.host.now();
    if (problem) this.db.memberMail.failed(now, id, problem);
    else this.db.memberMail.done(now, id);
  }

  /** Forget what has run out: codes, sign-ins, and people who never came. */
  prune(): number {
    return (
      this.codes.prune() +
      this.signIns.prune() +
      this.db.members
        .find({
          joinedAt: { $exists: false },
          bannedAt: { $exists: false },
          addedAt: { $lt: this.at(-unjoinedDays * 86_400_000) },
        })
        .remove()
    );
  }

  // ---------- inside ----------

  /** People only. A plugin goes through `users.may`, with the owner's approval for each thing it does. */
  private manage(p: Principal, action: string, confirm = false, can: Operation = "write"): void {
    this.host.allow(p, { can, table: "members", to: action, person: true, confirm });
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
      this.db.memberHelp.add({ memberId: member.id, askedAt: this.host.now(), readyAt, byMember });
      this.tell(member.email, "helpAsked", { readyAt, byStaff: !byMember });
      log();
      if (byMember)
        this.host.tellOwner({
          subject: "A member needs help signing in",
          text: `Someone says they lost their passkey. You can let them sign in by email again in ${days} ${days === 1 ? "day" : "days"}, once you're satisfied it's really them.`,
          path: `/admin/members/${member.id}`,
        });
    });
  }

  private endHelp(member: Member, kind: MemberMailKind, summary: string): void {
    if (!member.help) return;
    this.db.memberHelp.find({ memberId: member.id }).remove();
    this.tell(member.email, kind);
    this.did(member.id, "member.help.cancel", summary);
  }

  private exported(member: Member): MemberExport {
    const key = memberPrefix + member.id;
    return {
      exportedAt: this.host.now(),
      account: {
        id: member.id,
        email: member.email,
        signInByEmail: member.byEmail,
        addedAt: member.addedAt,
        joinedAt: member.joinedAt,
        bannedAt: member.bannedAt,
      },
      passkeys: this.passkeys(member).map(({ name, createdAt, lastUsedAt }) => ({
        name,
        createdAt,
        lastUsedAt,
      })),
      signIns: this.host.asRole("members").content.memberSessions.find({
        query: { personId: member.id },
        sort: { createdAt: 1 },
        fields: { device: true, createdAt: true, lastSeenAt: true, expiresAt: true },
      }),
      helpRequest: member.help
        ? { askedAt: member.help.askedAt, readyAt: member.help.readyAt }
        : null,
      comments: this.host.comments().exported(member.id),
      events: this.host.insights().ofMember(member.id),
      kept: this.host.keptAbout(member.email),
      groups: this.host.groups().of(member.email),
      /** The kinds a plugin keeps them as, such as a customer. */
      kinds: this.host.users().of(member.email),
      activity: this.db.auditLog
        .find({ principalId: key }, { target: key })
        .oldest("at")
        .only("at", "summary")
        .all(),
    };
  }

  /** Remove everything about a member. The activity log only ever had a random id for them. */
  private forget(id: string): void {
    const { email } = this.byId(id);
    const { memberCodes } = this.host.asRole("members").content;
    memberCodes.remove({ email });
    memberCodes.remove({ personId: id });
    this.db.memberMail.find({ email }).remove();
    this.db.pluginMail.find({ email }).remove();
    this.signIns.removePasskeys(id);
    this.signIns.endAll(id);
    this.db.memberHelp.find({ memberId: id }).remove();
    this.host.comments().forget(id);
    this.host.insights().forgetMember(id);
    this.host.forgetAbout(email);
    this.host.groups().forget(email);
    this.host.users().forget(email);
    this.db.members.find({ id }).remove();
  }

  private tell(email: string, kind: MemberMailKind, data: MemberMail["data"] = {}): void {
    this.db.memberMail.wait(this.host.now(), { email, kind, data });
  }

  private did(id: string, action: string, summary: string): void {
    this.host.record({
      action,
      summary,
      principalId: memberPrefix + id,
      target: memberPrefix + id,
    });
  }

  private ownerOf(passkeyId: string): Member {
    const key = this.signIns.passkey(passkeyId);
    if (!key) throw new ContentFlurryError("CF-MEM002", {});
    return this.byId(key.personId);
  }

  private find(id: string): Member | null {
    const row = this.db.ask<MemberRow>(`${select} WHERE m.id = ?`, id)[0];
    return row ? toMember(row) : null;
  }

  private byId(id: string): Member {
    const member = this.find(id);
    if (!member) throw new ContentFlurryError("CF-DOC001", { what: "member", id });
    return member;
  }

  private byEmail(email: string): Member | null {
    const row = this.db.ask<MemberRow>(`${select} WHERE m.email = ?`, email)[0];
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
