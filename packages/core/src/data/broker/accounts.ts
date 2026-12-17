import { createHash, randomBytes } from "node:crypto";
import { isOwner, type Principal } from "../../access/principal.ts";
import { isFixed } from "../../access/starting-roles.ts";
import type { PasskeyToCheck } from "../../accounts/sign-ins.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { type ApiKey, keyIdPrefix, keyPrefix, maxKeyDays, type NewApiKey } from "../api-keys.ts";
import { commentNameLength, plainName } from "../comments.ts";
import { endKeys } from "../erase.ts";
import type { RowOf } from "../tables.ts";
import { fixedFirst, hashToken, uuidv7 } from "./helpers.ts";
import { Notices } from "./notices.ts";
import type { NewPasskey, PasskeyInfo } from "./types.ts";

// Keys are 256 random bits, so a plain hash is enough: there's nothing to guess, unlike a password.
const hashKey = (token: string) => createHash("sha256").update(`cf-key:${token}`).digest("hex");

/** Accounts and how they sign in: keys for outside tools, invites, sessions, passkeys, and pausing or removing someone. */
export abstract class Accounts extends Notices {
  // ---------- names visitors see (D-138) ----------

  /** The name someone shows on the site, or "" while they haven't chosen one. Their account's own name is never shown. */
  publicName(principalId: string): string {
    return (
      this.db.ask<{ n: string | null }>(
        "SELECT public_name AS n FROM principals WHERE id = ?",
        principalId,
      )[0]?.n ?? ""
    );
  }

  /** What visitors see on someone's posts: their public name, or else their first role. "" once they've left without one. */
  byline(principalId: string): string {
    const [role] = this.rolesOf(principalId);
    return this.publicName(principalId) || (role ? this.roleLabel(role) : "");
  }

  /** Choose your own. Anything goes, also an email address: it's theirs to show. Empty shows none. */
  setPublicName(p: Principal, raw: string): void {
    this.allow(p, { can: "anyone", to: "choose a public name", person: true });
    const name = plainName(raw);
    if (name.length > commentNameLength)
      throw new ContentFlurryError("CF-COM001", {
        reason: `the name is too long. The most is ${commentNameLength} characters`,
      });
    if (name === this.publicName(p.id)) return;
    this.change(() => {
      this.db.principals.find({ id: p.id }).set({ publicName: name || null });
      this.audit(
        p,
        "person.publicName",
        p.id,
        name ? "Changed the name visitors see" : "Took their name off the site",
      );
    });
    this.emitTags(["names", "comments"]);
  }

  /** Who a key acts as, or null if it's unknown, ended, or its maker can't get in any more. */
  keyPrincipal(token: string): Principal | null {
    if (!token.startsWith(keyPrefix)) return null;
    const row = this.db.ask<{ principalId: string; lastUsedAt: string | null }>(
      `SELECT k.principal_id, k.last_used_at FROM api_keys k
         JOIN principals p ON p.id = k.principal_id JOIN principals m ON m.id = k.made_by
         WHERE k.id = ?1 AND k.expires_at > ?2 AND p.removed_at IS NULL AND p.paused_at IS NULL
           AND m.removed_at IS NULL AND m.paused_at IS NULL AND (m.ends_at IS NULL OR m.ends_at > ?2)`,
      hashKey(token),
      this.now(),
    )[0];
    if (!row) return null;
    // Like sessions, noted every few minutes at most, so reading doesn't write on every request.
    if (!row.lastUsedAt || Date.parse(this.now()) - Date.parse(row.lastUsedAt) > 5 * 60_000)
      this.db.apiKeys.find({ principalId: row.principalId }).set({ lastUsedAt: this.now() });
    return this.principal({ id: row.principalId, kind: "agent", name: "" });
  }

  /** Every key, newest first. Only its hash is kept, so a key can't be shown again. */
  apiKeys(p: Principal): ApiKey[] {
    this.allow(p, { can: "see", table: "people", to: "see the keys of outside tools" });
    const rows = this.db.ask<{
      principalId: string;
      hint: string;
      madeBy: string;
      createdAt: string;
      expiresAt: string;
      lastUsedAt: string | null;
      name: string;
      publishes: number;
      maker: string;
      removedAt: string | null;
    }>(`SELECT k.principal_id, k.hint, k.made_by, k.created_at, k.expires_at, k.last_used_at, k.publishes, p.name, m.name AS maker, m.removed_at
         FROM api_keys k JOIN principals p ON p.id = k.principal_id JOIN principals m ON m.id = k.made_by
         ORDER BY k.created_at DESC, k.rowid DESC`);
    return rows.map((r) => ({
      id: r.principalId,
      name: r.name,
      roles: this.rolesHeldBy(r.principalId),
      publish: r.publishes === 1,
      madeBy: { id: r.madeBy, name: r.maker },
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      lastUsedAt: r.lastUsedAt,
      hint: r.hint,
      stopped:
        r.expiresAt <= this.now()
          ? "ended"
          : r.removedAt || this.stoppedPerson(r.madeBy)
            ? "maker"
            : null,
    }));
  }

  /**
   * Make a key for an outside tool. It works for whoever makes it, so it's only for people, and it
   * asks for their passkey, as giving a person access does. Returns the key, which is shown once.
   */
  createApiKey(p: Principal, input: NewApiKey): string {
    this.allow(p, {
      can: "write",
      table: "people",
      to: "make a key for an outside tool",
      confirm: true,
    });
    const name = input.name.trim().slice(0, 60);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-API001", { name: name || "(unnamed)", reason });
    if (p.kind !== "user") throw stop("only a person can make one");
    if (!name) throw stop("it needs a name, such as the tool's");
    if (!Number.isInteger(input.days) || input.days < 1 || input.days > maxKeyDays)
      throw stop(`it has to end within ${maxKeyDays} days`);
    const id = `${keyIdPrefix}${uuidv7()}`;
    const token = `${keyPrefix}${randomBytes(32).toString("base64url")}`;
    this.change(() => {
      this.db.principals.add({ id, kind: "agent", name, createdAt: this.now() });
      this.holdRoles(id, this.agentRoles(input.roles, name));
      this.db.apiKeys.add({
        id: hashKey(token),
        principalId: id,
        hint: token.slice(-4),
        madeBy: p.id,
        createdAt: this.now(),
        expiresAt: new Date(Date.parse(this.now()) + input.days * 86_400_000).toISOString(),
        publishes: Boolean(input.publish),
      });
      this.audit(
        p,
        "key.create",
        id,
        `Made the key ${name} for an outside tool, as ${this.describeAccess(input.roles, [])}${input.publish ? ", and it can publish" : ""}, for ${input.days} days`,
      );
    });
    return token;
  }

  /** End a key at once. Like other ways to stop trouble, it doesn't ask for a passkey. */
  endApiKey(p: Principal, id: string): void {
    this.allow(p, { can: "write", table: "people", to: "end an outside tool's key" });
    const key = this.apiKeys(p).find((k) => k.id === id);
    if (!key) throw new ContentFlurryError("CF-DOC001", { what: "key", id });
    this.change(() => {
      endKeys(this.db, [id], this.now());
      this.audit(p, "key.end", id, `Ended the key ${key.name}`);
    });
  }

  /**
   * What an invite still gives. A group may have been deleted since, or become a group of managers,
   * which only the owner can invite someone to.
   */
  private invitedTo(invite: RowOf<"invites">): {
    roles: string[];
    groups: string[];
  } {
    const byOwner = this.rolesOf(invite.createdBy).includes("owner");
    return {
      roles: invite.roles,
      groups: invite.groupIds.filter(
        (g) => this.groupName(g) && (byOwner || !this.rolesHeldBy(g).includes("manager")),
      ),
    };
  }

  /**
   * A one-time link token: a new person with these roles and groups (an invite), or `principalId` signing in again.
   * Valid for 7 days. Only the hash is kept, so it's shown once.
   */
  createInvite(
    p: Principal,
    input: {
      name: string;
      roles?: readonly string[];
      groups?: readonly string[];
      principalId?: string;
      endsAt?: Date | null;
    },
  ): string {
    this.allow(p, { can: "write", table: "people", to: "invite people", confirm: true });
    const name = input.name.trim().slice(0, 100);
    const roles = [...new Set(input.roles ?? [])];
    const groups = [...new Set(input.groups ?? [])];
    if (input.principalId) {
      const target = this.userRow(input.principalId);
      this.guardOwner(p, target, name || target.name);
    } else {
      this.checkAccessChoice(p, roles, groups, name || "Someone");
    }
    const ends = input.principalId ? null : this.endDate(input.endsAt, name || "Someone");
    const as = this.describeAccess(roles, groups);
    const token = randomBytes(32).toString("base64url");
    const expires = new Date(Date.parse(this.now()) + 7 * 86_400_000).toISOString();
    this.change(() => {
      this.db.invites.add({
        id: hashToken(token),
        principalId: input.principalId ?? null,
        name: name || "New person",
        roles: input.principalId ? [] : roles,
        groupIds: input.principalId ? [] : groups,
        createdBy: p.id,
        createdAt: this.now(),
        expiresAt: expires,
        accessEndsAt: ends,
      });
      this.audit(
        p,
        input.principalId ? "person.signInLink" : "person.invite",
        // The invited name isn't logged: it belongs to someone who hasn't joined yet.
        input.principalId ?? "",
        input.principalId
          ? `Made a sign-in link for ${name || "someone"}`
          : `Invited someone as ${as}`,
        input.principalId ? "Made a sign-in link for someone" : `Invited someone as ${as}`,
      );
      // No names: a waiting message would outlive someone who is erased.
      if (input.principalId)
        this.tellOwner("access", {
          subject: "Someone was made a new sign-in link",
          text: "A one-time link was made so someone can sign in again. If that wasn't expected, open Activity to see who made it, and pause them.",
          path: "/admin/activity",
        });
    });
    return token;
  }

  /** Checked before a form about new people is filled in, so a passkey is asked for first. */
  mayAddPeople(p: Principal): void {
    this.allow(p, { can: "write", table: "people", to: "add people", confirm: true });
  }

  /**
   * An account for someone who wrote for the site before it came here. Nobody can sign in to it until
   * a manager makes them a link. `publicName` is what visitors already knew them by.
   */
  addPerson(p: Principal, input: { name: string; publicName?: string; role?: string }): string {
    this.mayAddPeople(p);
    const name = plainName(input.name).slice(0, 100) || "New person";
    if (input.role) this.checkRole(p, input.role, name);
    const id = `user:${uuidv7()}`;
    this.change(() => {
      this.db.principals.add({
        id,
        kind: "user",
        name,
        publicName: plainName(input.publicName ?? "").slice(0, commentNameLength) || null,
        createdAt: this.now(),
      });
      this.holdRoles(id, input.role ? [input.role] : []);
      this.audit(p, "person.add", id, `Added ${name}`, "Added a person");
    });
    return id;
  }

  /** What an unused, unexpired link is for, without using it. */
  inviteInfo(token: string): {
    name: string;
    roles: { id: string; name: string; description: string }[];
    groups: string[];
    existing: boolean;
    endsAt: string | null;
  } | null {
    const row = this.inviteRow(token);
    if (!row) return null;
    const given = this.invitedTo(row);
    const held = fixedFirst([
      ...new Set([...given.roles, ...given.groups.flatMap((g) => this.rolesHeldBy(g))]),
    ]);
    return {
      name: row.name,
      // Whoever opens it isn't signed in yet, so they can't look the roles up themselves.
      roles: held.map((id) => ({
        id,
        name: this.roleLabel(id),
        description: this.roleAbout(id),
      })),
      groups: given.groups.map((g) => this.groupName(g)),
      existing: Boolean(row.principalId),
      endsAt: row.accessEndsAt,
    };
  }

  /**
   * Use a link: creates the invited person (or finds the one signing in again) and starts a
   * session. Returns the session token for the cookie. A link works once.
   */
  acceptInvite(
    token: string,
    input: { name?: string; device?: string; ip?: string } = {},
  ): { principal: Principal; session: string } {
    const row = this.inviteRow(token);
    if (!row) throw new ContentFlurryError("CF-AUTH002", {});
    let id = row.principalId;
    let session = "";
    this.change(() => {
      const used = this.db.invites
        .find({ id: row.id, usedAt: { $exists: false } })
        .set({ usedAt: this.now() });
      if (used !== 1) throw new ContentFlurryError("CF-AUTH002", {});
      if (!id) {
        id = `user:${uuidv7()}`;
        const name = (input.name ?? "").trim().slice(0, 100) || row.name;
        this.db.principals.add({
          id,
          kind: "user",
          name,
          createdAt: this.now(),
          endsAt: row.accessEndsAt,
        });
        const given = this.invitedTo(row);
        this.holdRoles(id, given.roles);
        for (const g of given.groups) this.joinGroup(g, id);
        const as = this.describeAccess(given.roles, given.groups);
        this.audit(
          { id, kind: "user", name },
          "person.join",
          id,
          `${name} accepted an invite as ${as}`,
          `Accepted an invite as ${as}`,
        );
        this.tellOwner("access", {
          subject: "Someone joined your site",
          text: "An invite was accepted, so someone new can sign in. Open People to see who, and what they can do.",
          path: "/admin/people",
        });
      }
      session = this.insertSession(id, input.device ?? "");
      this.recordSecurity({
        action: "signin.invite",
        principalId: id,
        target: id,
        summary: "Signed in with an invite or sign-in link",
        ...(input.ip ? { ip: input.ip } : {}),
      });
    });
    const principal = this.sessionPrincipal(session);
    if (!principal || !id) throw new ContentFlurryError("CF-AUTH002", {});
    return { principal, session };
  }

  /** Start a session for someone already signed in another way (the owner's Claude-opened link). */
  startSession(principalId: string, device = "", ip?: string, confirmed = true): string {
    return this.tx(() => {
      const session = this.insertSession(principalId, device, confirmed);
      this.recordSecurity({
        action: "signin.link",
        principalId,
        target: principalId,
        summary: `Signed in with a one-time link${device ? ` (${device})` : ""}`,
        ...(ip ? { ip } : {}),
      });
      return session;
    });
  }

  /** Who a session cookie belongs to, or null if it's unknown, expired, or the person was removed, paused or their access ended. */
  sessionPrincipal(token: string): Principal | null {
    const found = this.signIns.find(token);
    const row =
      found &&
      this.db.principals
        .find({ id: found.personId, kind: "user", removedAt: { $exists: false } })
        .first();
    if (!row || this.stopped(row)) return null;
    this.signIns.seen(token);
    const p = this.principal({ id: row.id, kind: "user", name: row.name });
    return found.fresh ? p : { ...p, confirmed: false };
  }

  /** Names a session by whose it is and when it began, which stay the same when its token changes. */
  sessionName(token: string): string {
    return this.signIns.find(token)?.name ?? "";
  }

  /**
   * Record that this session just proved who it is again, with one of its owner's passkeys. Returns
   * the session's new token: the old one stops working, so a copy someone stole earlier doesn't
   * become confirmed too.
   */
  confirmSession(token: string, passkeyId: string, counter: number): string {
    return this.tx(() => {
      const personId = this.signIns.find(token)?.personId;
      if (!personId || this.signIns.passkey(passkeyId)?.personId !== personId)
        throw new ContentFlurryError("CF-AUTH002", {});
      this.signIns.usedPasskey(passkeyId, counter);
      this.recordSecurity({
        action: "signin.confirmed",
        principalId: personId,
        target: personId,
        summary: "Confirmed it's them with a passkey",
      });
      return this.signIns.confirm(token);
    });
  }

  /** The passkeys someone can sign in with. People see their own; managers see anyone's. */
  passkeys(p: Principal, principalId = p.id): PasskeyInfo[] {
    if (principalId !== p.id)
      this.allow(p, { can: "see", table: "people", to: "see other people's passkeys" });
    return this.signIns.passkeys(principalId);
  }

  /** Store a passkey the person just created. Only for themselves, and the admin checks freshness first. */
  addPasskey(p: Principal, key: NewPasskey): void {
    this.allow(p, { can: "anyone", to: "add a passkey", person: true });
    this.change(() => {
      this.signIns.addPasskey(p.id, key);
      this.audit(
        p,
        "passkey.add",
        p.id,
        `Added a passkey (${key.name || "Passkey"})`,
        "Added a passkey",
      );
    });
  }

  /** Remove one of your passkeys, or anyone's if you manage people (not the owner's, unless you are the owner). */
  removePasskey(p: Principal, id: string): void {
    const row = this.db.passkeys.find({ id }).first();
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "passkey", id });
    if (row.personId !== p.id) {
      this.allow(p, {
        can: "write",
        table: "people",
        to: "remove other people's passkeys",
        confirm: true,
      });
      this.guardOwner(p, this.userRow(row.personId), row.personId);
    }
    this.change(() => {
      this.signIns.removePasskeys(row.personId, id);
      this.audit(
        p,
        "passkey.remove",
        row.personId,
        `Removed a passkey (${row.name})`,
        "Removed a passkey",
      );
    });
  }

  /**
   * The stored key for a sign-in attempt. Used before anyone is signed in, so it returns only what
   * checking a signature needs, and nothing for removed people.
   */
  passkeyForSignIn(id: string): PasskeyToCheck | null {
    const key = this.signIns.passkey(id);
    return key && this.db.principals.find({ id: key.personId, removedAt: { $exists: false } }).any()
      ? key
      : null;
  }

  /** After a verified passkey signature: keep its counter and start a session. */
  signInWithPasskey(id: string, counter: number, device = "", ip?: string): string {
    return this.tx(() => {
      const personId = this.signIns.passkey(id)?.personId;
      if (!personId) throw new ContentFlurryError("CF-AUTH002", {});
      this.signIns.usedPasskey(id, counter);
      const session = this.insertSession(personId, device);
      this.recordSecurity({
        action: "signin.passkey",
        principalId: personId,
        target: personId,
        summary: `Signed in with a passkey${device ? ` (${device})` : ""}`,
        ...(ip ? { ip } : {}),
      });
      return session;
    });
  }

  /** Keep a record of a failed sign-in, without anything the attempt sent. */
  recordFailedSignIn(reason: string, ip?: string): void {
    this.recordSecurity({ action: "signin.failed", summary: reason, ...(ip ? { ip } : {}) });
  }

  /** Remove activity older than the site keeps it. Returns how many entries went. */
  pruneActivity(): number {
    const cutoff = new Date(
      Date.parse(this.now()) - this.keepActivityDays * 86_400_000,
    ).toISOString();
    return this.db.auditLog.find({ at: { $lt: cutoff } }).remove();
  }

  /** Sign out this one browser. */
  endSession(token: string, ip?: string): void {
    const personId = this.signIns.find(token)?.personId;
    this.signIns.end(token);
    if (personId)
      this.recordSecurity({
        action: "signout",
        principalId: personId,
        target: personId,
        summary: "Signed out",
        ...(ip ? { ip } : {}),
      });
  }

  /** Sign someone out on every device. Anyone may do it for themselves. */
  signOutEverywhere(p: Principal, principalId: string): void {
    if (principalId !== p.id) {
      this.allow(p, { can: "write", table: "people", to: "sign other people out" });
      this.guardOwner(p, this.userRow(principalId), principalId);
    }
    this.change(() => {
      this.signIns.endAll(principalId);
      this.audit(p, "person.signOut", principalId, "Signed out everywhere");
    });
  }

  protected endDate(date: Date | null | undefined, name: string): string | null {
    if (!date) return null;
    if (!(date.getTime() > this.clock().getTime()))
      throw new ContentFlurryError("CF-AUTH003", {
        name,
        reason: "the end date has to be today or later",
      });
    return date.toISOString();
  }

  protected insertSession(principalId: string, device: string, fresh = true): string {
    const stopped = this.stoppedPerson(principalId);
    if (stopped)
      throw new ContentFlurryError("CF-AUTH012", {
        name: this.principal({ id: principalId, kind: "user", name: "" }).name,
        reason: stopped === "paused" ? "their access is paused" : "their access has ended",
      });
    return this.signIns.start(principalId, device, { fresh });
  }

  private inviteRow(token: string) {
    if (!token) return undefined;
    const row = this.db.invites
      .find({ id: hashToken(token), usedAt: { $exists: false }, expiresAt: { $gt: this.now() } })
      .first();
    // A link gives what its maker could give, so it ends with their access. Otherwise someone who got
    // into a manager's account could leave links behind that still work after it's closed.
    return row && this.holds(this.knownPerson(row.createdBy), "write", "people") ? row : undefined;
  }

  protected userRow(id: string): { id: string; name: string; roles: string[] } {
    const row = this.db.principals
      .find({ id, kind: "user", removedAt: { $exists: false } })
      .only("id", "name")
      .first();
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "person", id });
    return { ...row, roles: this.rolesOf(id) };
  }

  /** The owner is only changed by the owner, and managers only by the owner. */
  protected guardOwner(p: Principal, target: { id: string; roles: string[] }, name: string): void {
    if (target.id === p.id) return;
    if (target.roles.includes("owner") || (target.roles.includes("manager") && !isOwner(p)))
      throw new ContentFlurryError("CF-AUTH003", {
        name,
        reason: `only the owner can change ${target.roles.includes("owner") ? "the owner" : "a manager"}`,
      });
  }

  /** Someone's new roles and groups: real ones, at least one, and nothing only the owner can give. */
  protected checkAccessChoice(
    p: Principal,
    roles: readonly string[],
    groups: readonly string[],
    name: string,
  ): void {
    if (!roles.length && !groups.length)
      throw new ContentFlurryError("CF-AUTH003", {
        name,
        reason: "they need at least one role or group",
      });
    for (const role of roles) this.checkRole(p, role, name);
    for (const g of groups) {
      if (!this.db.groups.find({ id: g }).any())
        throw new ContentFlurryError("CF-DOC001", { what: "group", id: g });
      for (const role of this.rolesHeldBy(g)) if (role === "manager") this.checkRole(p, role, name);
    }
  }

  protected checkRole(p: Principal, role: string, name: string): void {
    const known = role !== "owner" && this.roleExists(role);
    if (!known || (role === "manager" && !isOwner(p)))
      throw new ContentFlurryError("CF-AUTH003", {
        name,
        reason: known
          ? "only the owner can make someone a manager"
          : "that isn't a role people can be given",
      });
  }

  /** The roles an agent may have: any that can be changed, since nothing may have everything but people. */
  private agentRoles(roles: readonly string[], name: string): string[] {
    const all = [...new Set(roles)];
    const stop = (reason: string) => new ContentFlurryError("CF-AUTH003", { name, reason });
    if (!all.length) throw stop("it needs at least one role");
    if (all.some((role) => isFixed(role) || !this.roleExists(role)))
      throw stop("that isn't a role it can be given");
    return all;
  }

  /** Choose what Claude can do. It's always kept within what the person it works for can do. */
  setAgentRoles(p: Principal, id: string, roles: readonly string[]): void {
    this.allow(p, {
      can: "write",
      table: "people",
      to: "change what an AI agent can do",
      confirm: true,
    });
    const agent = this.db.principals
      .find({ id, kind: "agent", removedAt: { $exists: false } })
      .first();
    if (!agent) throw new ContentFlurryError("CF-DOC001", { what: "agent", id });
    const next = this.agentRoles(roles, agent.name);
    this.change(() => {
      this.holdRoles(id, next);
      this.audit(
        p,
        "principal.roles",
        id,
        `Gave ${agent.name} the access of ${this.describeAccess(next, [])}`,
      );
    });
  }

  /** Whether Claude may open the admin signed in as the owner it works for. Closing it never asks. */
  setOpensAdmin(p: Principal, id: string, opens: boolean): void {
    const to = opens ? "let an AI agent open the admin" : "stop an AI agent opening the admin";
    this.allow(p, { can: "write", table: "people", to, confirm: opens });
    this.change(() => {
      const done = this.db.principals
        .find({ id, kind: "agent", removedAt: { $exists: false } })
        .set({ opensAdmin: opens });
      if (!done) throw new ContentFlurryError("CF-DOC001", { what: "agent", id });
      this.audit(
        p,
        "principal.admin",
        id,
        opens ? "Let Claude open the admin" : "Stopped Claude opening the admin",
      );
    });
  }

  /** Whether the owner lets it. It also has to be the owner it works for (see `mayOpenAdmin`). */
  opensAdmin(id: string): boolean {
    return this.db.principals.find({ id, opensAdmin: true }).any();
  }

  /**
   * Stop an agent doing anything, or let it carry on with the limits it had. Like other ways to stop
   * trouble, pausing doesn't ask for a passkey; letting it carry on does.
   */
  pauseAgent(p: Principal, principalId: string, paused: boolean): void {
    const action = paused ? "pause an AI agent" : "let an AI agent carry on";
    if (paused) this.allow(p, { can: "write", table: "people", to: action });
    else this.allow(p, { can: "write", table: "people", to: action, confirm: true });
    this.change(() => {
      const done = this.db.principals
        .find({ id: principalId, kind: "agent" })
        .set({ pausedAt: paused ? this.now() : null });
      if (!done) throw new ContentFlurryError("CF-DOC001", { what: "agent", id: principalId });
      if (paused) this.db.schedules.find({ createdBy: principalId }).remove();
      this.audit(
        p,
        "principal.pause",
        principalId,
        paused ? "Paused Claude, and cancelled what it had scheduled" : "Let Claude carry on",
      );
    });
  }
}
