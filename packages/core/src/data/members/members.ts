import { randomUUID } from "node:crypto";
import type { Device, PasskeyInfo } from "@contentflurry/authentication";
import { cleanAddress } from "@contentflurry/mail";
import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { MemberAccounts, type MemberRow, select, toMember } from "./account.ts";
import {
  type Member,
  type MemberExport,
  type MemberMailKind,
  memberPrefix,
  refused,
  unjoinedDays,
  type WaitingMemberMail,
} from "./types.ts";

/** Members, for themselves and for whoever manages them: adding, helping, banning and erasing them. */
export class Members extends MemberAccounts {
  // ---------- managing members ----------

  /** A page of them for the admin, with how many there are. `people.members.find` is for code. */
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
    this.manage(p, "see members");
    const member = this.find(id);
    return member && { ...member, keys: this.passkeys(member), devices: this.signIns.devices(id) };
  }

  /** How many wait for an answer, for the menu. Zero for anyone who can't see members. */
  waitingForHelp(): number {
    return this.db.memberHelp.count();
  }

  /** Let someone in by their address. They're told by email, and forgotten if they never sign in. */
  create(p: Principal, address: string): Member {
    this.manage(p, "add a member");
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
    this.manage(p, "start helping a member back in");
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
    this.manage(p, "let a member sign in by email again");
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
    this.manage(p, "remove a member's passkeys");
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
    else this.manage(p, banned ? "ban a member" : "lift a member's ban");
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
    else this.manage(p, "delete a member's account");
    const member = this.byId(id);
    this.host.change(() => {
      this.forget(id);
      this.tell(member.email, "deletedByStaff");
      this.host.audit(p, "member.delete", memberPrefix + id, "Deleted a member's account");
    });
  }

  exportFor(p: Principal, id: string): MemberExport {
    this.manage(p, "download a member's data");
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
}
