import { createHash, randomBytes } from "node:crypto";
import { isOwner, type Principal } from "../../access/principal.ts";
import { isFixed } from "../../access/starting-roles.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { type ApiKey, keyIdPrefix, keyPrefix, maxKeyDays, type NewApiKey } from "../api-keys.ts";
import { commentNameLength, plainName } from "../comments.ts";
import { endKeys } from "../erase.ts";
import { fixedFirst, hashToken, uuidv7 } from "./helpers.ts";
import { Notices } from "./notices.ts";
import type { NewPasskey, PasskeyInfo } from "./types.ts";

/** How long a sign-in lasts without being used again. */
export const sessionDays = 30;

// Keys are 256 random bits, so a plain hash is enough: there's nothing to guess, unlike a password.
const hashKey = (token: string) => createHash("sha256").update(`cf-key:${token}`).digest("hex");

/** Accounts and how they sign in: keys for outside tools, invites, sessions, passkeys, and pausing or removing someone. */
export abstract class Accounts extends Notices {
  // ---------- names visitors see (D-138) ----------

  /** The name someone shows on the site, or "" while they haven't chosen one. Their account's own name is never shown. */
  publicName(principalId: string): string {
    return (
      (
        this.db.prepare("SELECT public_name AS n FROM principals WHERE id = ?").get(principalId) as
          | { n: string | null }
          | undefined
      )?.n ?? ""
    );
  }

  /** Choose your own. Anything goes, also an email address: it's theirs to show. Empty shows none. */
  setPublicName(p: Principal, raw: string): void {
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: "choose a public name",
        permission: "a person's account",
      });
    const name = plainName(raw);
    if (name.length > commentNameLength)
      throw new ContentFlurryError("CF-COM001", {
        reason: `the name is too long. The most is ${commentNameLength} characters`,
      });
    if (name === this.publicName(p.id)) return;
    this.tx(() => {
      this.db.prepare("UPDATE principals SET public_name = ? WHERE id = ?").run(name || null, p.id);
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
    const row = this.db
      .prepare(
        `SELECT k.principal_id, k.last_used_at FROM api_keys k
         JOIN principals p ON p.id = k.principal_id JOIN principals m ON m.id = k.made_by
         WHERE k.id = ?1 AND k.expires_at > ?2 AND p.removed_at IS NULL AND p.paused_at IS NULL
           AND m.removed_at IS NULL AND m.paused_at IS NULL AND (m.ends_at IS NULL OR m.ends_at > ?2)`,
      )
      .get(hashKey(token), this.now()) as
      | { principal_id: string; last_used_at: string | null }
      | undefined;
    if (!row) return null;
    // Like sessions, noted every few minutes at most, so reading doesn't write on every request.
    if (!row.last_used_at || Date.parse(this.now()) - Date.parse(row.last_used_at) > 5 * 60_000)
      this.db
        .prepare("UPDATE api_keys SET last_used_at = ? WHERE principal_id = ?")
        .run(this.now(), row.principal_id);
    return this.principal({ id: row.principal_id, kind: "agent", name: "" });
  }

  /** Every key, newest first. Only its hash is kept, so a key can't be shown again. */
  apiKeys(p: Principal): ApiKey[] {
    this.require(p, "manage", "people", "see the keys of outside tools");
    const rows = this.db
      .prepare(
        `SELECT k.principal_id, k.hint, k.made_by, k.created_at, k.expires_at, k.last_used_at, k.publishes, p.name, m.name AS maker, m.removed_at
         FROM api_keys k JOIN principals p ON p.id = k.principal_id JOIN principals m ON m.id = k.made_by
         ORDER BY k.created_at DESC, k.rowid DESC`,
      )
      .all() as {
      principal_id: string;
      hint: string;
      made_by: string;
      created_at: string;
      expires_at: string;
      last_used_at: string | null;
      name: string;
      publishes: number;
      maker: string;
      removed_at: string | null;
    }[];
    return rows.map((r) => ({
      id: r.principal_id,
      name: r.name,
      roles: this.rolesHeldBy(r.principal_id),
      publish: r.publishes === 1,
      madeBy: { id: r.made_by, name: r.maker },
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      lastUsedAt: r.last_used_at,
      hint: r.hint,
      stopped:
        r.expires_at <= this.now()
          ? "ended"
          : r.removed_at || this.stoppedPerson(r.made_by)
            ? "maker"
            : null,
    }));
  }

  /**
   * Make a key for an outside tool. It works for whoever makes it, so it's only for people, and it
   * asks for their passkey, as giving a person access does. Returns the key, which is shown once.
   */
  createApiKey(p: Principal, input: NewApiKey): string {
    this.requireConfirmed(p, "manage", "people", "make a key for an outside tool");
    const name = input.name.trim().slice(0, 60);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-API001", { name: name || "(unnamed)", reason });
    if (p.kind !== "user") throw stop("only a person can make one");
    if (!name) throw stop("it needs a name, such as the tool's");
    if (!Number.isInteger(input.days) || input.days < 1 || input.days > maxKeyDays)
      throw stop(`it has to end within ${maxKeyDays} days`);
    const id = `${keyIdPrefix}${uuidv7()}`;
    const token = `${keyPrefix}${randomBytes(32).toString("base64url")}`;
    this.tx(() => {
      this.db
        .prepare("INSERT INTO principals (id, kind, name, created_at) VALUES (?, 'agent', ?, ?)")
        .run(id, name, this.now());
      this.holdRoles(id, this.agentRoles(input.roles, name));
      this.db
        .prepare(
          "INSERT INTO api_keys (id, principal_id, hint, made_by, created_at, expires_at, publishes) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          hashKey(token),
          id,
          token.slice(-4),
          p.id,
          this.now(),
          new Date(Date.parse(this.now()) + input.days * 86_400_000).toISOString(),
          Number(Boolean(input.publish)),
        );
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
    this.require(p, "manage", "people", "end an outside tool's key");
    const key = this.apiKeys(p).find((k) => k.id === id);
    if (!key) throw new ContentFlurryError("CF-DOC001", { what: "key", id });
    this.tx(() => {
      endKeys(this.db, [id], this.now());
      this.audit(p, "key.end", id, `Ended the key ${key.name}`);
    });
  }

  /**
   * What an invite still gives. A group may have been deleted since, or become a group of managers,
   * which only the owner can invite someone to.
   */
  private invitedTo(invite: { roles: string; group_ids: string; created_by: string }): {
    roles: string[];
    groups: string[];
  } {
    const byOwner = this.rolesOf(invite.created_by).includes("owner");
    return {
      roles: JSON.parse(invite.roles) as string[],
      groups: (JSON.parse(invite.group_ids) as string[]).filter(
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
    this.requireConfirmed(p, "manage", "people", "invite people");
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
    this.tx(() => {
      this.db
        .prepare(
          "INSERT INTO invites (id, principal_id, name, roles, group_ids, created_by, created_at, expires_at, access_ends_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          hashToken(token),
          input.principalId ?? null,
          name || "New person",
          JSON.stringify(input.principalId ? [] : roles),
          JSON.stringify(input.principalId ? [] : groups),
          p.id,
          this.now(),
          expires,
          ends,
        );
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
      existing: Boolean(row.principal_id),
      endsAt: row.access_ends_at,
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
    let id = row.principal_id;
    let session = "";
    this.tx(() => {
      const used = this.db
        .prepare("UPDATE invites SET used_at = ? WHERE id = ? AND used_at IS NULL")
        .run(this.now(), row.id);
      if (used.changes !== 1) throw new ContentFlurryError("CF-AUTH002", {});
      if (!id) {
        id = `user:${uuidv7()}`;
        const name = (input.name ?? "").trim().slice(0, 100) || row.name;
        this.db
          .prepare(
            "INSERT INTO principals (id, kind, name, created_at, ends_at) VALUES (?, 'user', ?, ?, ?)",
          )
          .run(id, name, this.now(), row.access_ends_at);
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
    let session = "";
    this.tx(() => {
      session = this.insertSession(principalId, device);
      if (!confirmed)
        this.db
          .prepare("UPDATE sessions SET verified_at = NULL WHERE id = ?")
          .run(hashToken(session));
      this.recordSecurity({
        action: "signin.link",
        principalId,
        target: principalId,
        summary: `Signed in with a one-time link${device ? ` (${device})` : ""}`,
        ...(ip ? { ip } : {}),
      });
    });
    return session;
  }

  /** Who a session cookie belongs to, or null if it's unknown, expired, or the person was removed, paused or their access ended. */
  sessionPrincipal(token: string): Principal | null {
    if (!token) return null;
    const row = this.db
      .prepare(
        `SELECT s.id, s.principal_id, s.last_seen_at, p.kind, p.name FROM sessions s
         JOIN principals p ON p.id = s.principal_id
         WHERE s.id = ? AND s.expires_at > ? AND p.removed_at IS NULL AND p.paused_at IS NULL
           AND (p.ends_at IS NULL OR p.ends_at > ?)`,
      )
      .get(hashToken(token), this.now(), this.now()) as
      | { id: string; principal_id: string; last_seen_at: string; kind: string; name: string }
      | undefined;
    if (row?.kind !== "user") return null;
    // Note activity at most every few minutes, so browsing doesn't write on every request.
    if (Date.parse(this.now()) - Date.parse(row.last_seen_at) > 5 * 60_000)
      this.db.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").run(this.now(), row.id);
    const p = this.principal({ id: row.principal_id, kind: "user", name: row.name });
    return this.sessionIsFresh(token) ? p : { ...p, confirmed: false };
  }

  /** Names a session by whose it is and when it began, which stay the same when its token changes. */
  sessionName(token: string): string {
    const row = this.db
      .prepare("SELECT principal_id, created_at FROM sessions WHERE id = ?")
      .get(hashToken(token)) as { principal_id: string; created_at: string } | undefined;
    return row ? `${row.principal_id}:${row.created_at}` : "";
  }

  /**
   * Record that this session just proved who it is again, with one of its owner's passkeys. Returns
   * the session's new token: the old one stops working, so a copy someone stole earlier doesn't
   * become confirmed too.
   */
  confirmSession(token: string, passkeyId: string, counter: number): string {
    const next = randomBytes(32).toString("base64url");
    this.tx(() => {
      const row = this.db
        .prepare(
          "SELECT s.principal_id FROM sessions s JOIN passkeys k ON k.principal_id = s.principal_id WHERE s.id = ? AND k.id = ?",
        )
        .get(hashToken(token), passkeyId) as { principal_id: string } | undefined;
      if (!row) throw new ContentFlurryError("CF-AUTH002", {});
      this.db
        .prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?")
        .run(counter, this.now(), passkeyId);
      this.db
        .prepare("UPDATE sessions SET id = ?, verified_at = ? WHERE id = ?")
        .run(hashToken(next), this.now(), hashToken(token));
      this.recordSecurity({
        action: "signin.confirmed",
        principalId: row.principal_id,
        target: row.principal_id,
        summary: "Confirmed it's them with a passkey",
      });
    });
    return next;
  }

  /** The passkeys someone can sign in with. People see their own; managers see anyone's. */
  passkeys(p: Principal, principalId = p.id): PasskeyInfo[] {
    if (principalId !== p.id) this.require(p, "manage", "people", "see other people's passkeys");
    const rows = this.db
      .prepare(
        "SELECT id, name, created_at, last_used_at FROM passkeys WHERE principal_id = ? ORDER BY created_at",
      )
      .all(principalId) as {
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

  /** Store a passkey the person just created. Only for themselves, and the admin checks freshness first. */
  addPasskey(p: Principal, key: NewPasskey): void {
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: "add a passkey",
        permission: "a person's account",
      });
    this.tx(() => {
      this.db
        .prepare(
          "INSERT INTO passkeys (id, principal_id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          key.id,
          p.id,
          key.publicKey,
          key.counter,
          JSON.stringify(key.transports ?? []),
          key.name.slice(0, 100) || "Passkey",
          this.now(),
        );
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
    const row = this.db.prepare("SELECT principal_id, name FROM passkeys WHERE id = ?").get(id) as
      | { principal_id: string; name: string }
      | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "passkey", id });
    if (row.principal_id !== p.id) {
      this.requireConfirmed(p, "manage", "people", "remove other people's passkeys");
      this.guardOwner(p, this.userRow(row.principal_id), row.principal_id);
    }
    this.tx(() => {
      this.db.prepare("DELETE FROM passkeys WHERE id = ?").run(id);
      this.audit(
        p,
        "passkey.remove",
        row.principal_id,
        `Removed a passkey (${row.name})`,
        "Removed a passkey",
      );
    });
  }

  /**
   * The stored key for a sign-in attempt. Used before anyone is signed in, so it returns only what
   * checking a signature needs, and nothing for removed people.
   */
  passkeyForSignIn(
    id: string,
  ): { principalId: string; publicKey: string; counter: number; transports: string[] } | null {
    const row = this.db
      .prepare(
        `SELECT k.principal_id, k.public_key, k.counter, k.transports FROM passkeys k
         JOIN principals p ON p.id = k.principal_id WHERE k.id = ? AND p.removed_at IS NULL`,
      )
      .get(id) as
      | { principal_id: string; public_key: string; counter: number; transports: string }
      | undefined;
    return row
      ? {
          principalId: row.principal_id,
          publicKey: row.public_key,
          counter: row.counter,
          transports: JSON.parse(row.transports) as string[],
        }
      : null;
  }

  /** After a verified passkey signature: keep its counter and start a session. */
  signInWithPasskey(id: string, counter: number, device = "", ip?: string): string {
    let session = "";
    this.tx(() => {
      const row = this.db.prepare("SELECT principal_id FROM passkeys WHERE id = ?").get(id) as
        | { principal_id: string }
        | undefined;
      if (!row) throw new ContentFlurryError("CF-AUTH002", {});
      this.db
        .prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?")
        .run(counter, this.now(), id);
      session = this.insertSession(row.principal_id, device);
      this.recordSecurity({
        action: "signin.passkey",
        principalId: row.principal_id,
        target: row.principal_id,
        summary: `Signed in with a passkey${device ? ` (${device})` : ""}`,
        ...(ip ? { ip } : {}),
      });
    });
    return session;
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
    return Number(this.db.prepare("DELETE FROM audit_log WHERE at < ?").run(cutoff).changes);
  }

  /** Sign out this one browser. */
  endSession(token: string, ip?: string): void {
    const hash = hashToken(token);
    const row = this.db.prepare("SELECT principal_id FROM sessions WHERE id = ?").get(hash) as
      | { principal_id: string }
      | undefined;
    this.db.prepare("DELETE FROM sessions WHERE id = ?").run(hash);
    if (row)
      this.recordSecurity({
        action: "signout",
        principalId: row.principal_id,
        target: row.principal_id,
        summary: "Signed out",
        ...(ip ? { ip } : {}),
      });
  }

  /** Sign someone out on every device. Anyone may do it for themselves. */
  signOutEverywhere(p: Principal, principalId: string): void {
    if (principalId !== p.id) {
      this.require(p, "manage", "people", "sign other people out");
      this.guardOwner(p, this.userRow(principalId), principalId);
    }
    this.tx(() => {
      this.db.prepare("DELETE FROM sessions WHERE principal_id = ?").run(principalId);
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

  private insertSession(principalId: string, device: string): string {
    const stopped = this.stoppedPerson(principalId);
    if (stopped)
      throw new ContentFlurryError("CF-AUTH012", {
        name: this.principal({ id: principalId, kind: "user", name: "" }).name,
        reason: stopped === "paused" ? "their access is paused" : "their access has ended",
      });
    const token = randomBytes(32).toString("base64url");
    const now = this.now();
    const expires = new Date(Date.parse(now) + sessionDays * 86_400_000).toISOString();
    this.db
      .prepare(
        "INSERT INTO sessions (id, principal_id, created_at, last_seen_at, expires_at, device, verified_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(hashToken(token), principalId, now, now, expires, device.slice(0, 200), now);
    return token;
  }

  private inviteRow(token: string) {
    if (!token) return undefined;
    const row = this.db
      .prepare(
        "SELECT id, principal_id, name, roles, group_ids, created_by, access_ends_at FROM invites WHERE id = ? AND used_at IS NULL AND expires_at > ?",
      )
      .get(hashToken(token), this.now()) as
      | {
          id: string;
          principal_id: string | null;
          name: string;
          roles: string;
          group_ids: string;
          created_by: string;
          access_ends_at: string | null;
        }
      | undefined;
    // A link gives what its maker could give, so it ends with their access. Otherwise someone who got
    // into a manager's account could leave links behind that still work after it's closed.
    return row && this.holds(this.knownPerson(row.created_by), "manage", "people")
      ? row
      : undefined;
  }

  protected userRow(id: string): { id: string; name: string; roles: string[] } {
    const row = this.db
      .prepare(
        "SELECT id, name FROM principals WHERE id = ? AND kind = 'user' AND removed_at IS NULL",
      )
      .get(id) as { id: string; name: string } | undefined;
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
      if (!this.db.prepare("SELECT 1 FROM groups WHERE id = ?").get(g))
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
    this.requireConfirmed(p, "manage", "people", "change what an AI agent can do");
    const agent = this.db
      .prepare("SELECT name FROM principals WHERE id = ? AND kind = 'agent' AND removed_at IS NULL")
      .get(id) as { name: string } | undefined;
    if (!agent) throw new ContentFlurryError("CF-DOC001", { what: "agent", id });
    const next = this.agentRoles(roles, agent.name);
    this.tx(() => {
      this.holdRoles(id, next);
      this.audit(
        p,
        "principal.roles",
        id,
        `Gave ${agent.name} the access of ${this.describeAccess(next, [])}`,
      );
    });
  }

  /**
   * Stop an agent doing anything, or let it carry on with the limits it had. Like other ways to stop
   * trouble, pausing doesn't ask for a passkey; letting it carry on does.
   */
  pauseAgent(p: Principal, principalId: string, paused: boolean): void {
    const action = paused ? "pause an AI agent" : "let an AI agent carry on";
    if (paused) this.require(p, "manage", "people", action);
    else this.requireConfirmed(p, "manage", "people", action);
    this.tx(() => {
      const done = this.db
        .prepare("UPDATE principals SET paused_at = ? WHERE id = ? AND kind = 'agent'")
        .run(paused ? this.now() : null, principalId);
      if (!done.changes)
        throw new ContentFlurryError("CF-DOC001", { what: "agent", id: principalId });
      if (paused) this.db.prepare("DELETE FROM schedules WHERE created_by = ?").run(principalId);
      this.audit(
        p,
        "principal.pause",
        principalId,
        paused ? "Paused Claude, and cancelled what it had scheduled" : "Let Claude carry on",
      );
    });
  }
}
