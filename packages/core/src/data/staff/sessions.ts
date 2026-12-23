import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { hashToken } from "../broker/helpers.ts";
import { guardOwner, stopped, stoppedPerson, worker } from "./checks.ts";
import type { StaffHost } from "./host.ts";

/**
 * Where the people who run the site are signed in. Their cookie holds a token, and only its SHA-256
 * is kept, so a copy of the database can't be used to sign in.
 */
export class Sessions {
  private readonly host: StaffHost;

  constructor(host: StaffHost) {
    this.host = host;
  }

  /** Start a session for someone already signed in another way (the owner's Claude-opened link). */
  start(principalId: string, device = "", ip?: string, confirmed = true): string {
    return this.host.tx(() => {
      const session = signIn(this.host, principalId, device, confirmed);
      this.host.record({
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
  who(token: string): Principal | null {
    const found = this.host.signIns.find(token);
    const row =
      found &&
      this.host.db.principals
        .find({ id: found.personId, kind: "user", removedAt: { $exists: false } })
        .first();
    if (!row || stopped(row, this.host.now())) return null;
    this.host.signIns.seen(token);
    const p = this.host.principal({ id: row.id, kind: "user", name: row.name });
    return found.fresh ? p : { ...p, confirmed: false };
  }

  /** Names a session by whose it is and when it began, which stay the same when its token changes. */
  name(token: string): string {
    return this.host.signIns.find(token)?.name ?? "";
  }

  /**
   * Whether this session proved who it is recently (it was just started, or the person confirmed
   * with a passkey or an email code). Adding or removing a passkey needs it, so a stolen cookie
   * alone can't take over an account.
   */
  isFresh(token: string): boolean {
    return this.host.signIns.find(token)?.fresh ?? false;
  }

  /**
   * Record that this session just proved who it is again, with one of its owner's passkeys. Returns
   * the session's new token: the old one stops working, so a copy someone stole earlier doesn't
   * become confirmed too.
   */
  /**
   * A passkey signed for one change, such as one an AI helper asked for: keep its counter, without
   * opening other big changes as `confirm` does (D-250).
   */
  usedFor(token: string, passkeyId: string, counter: number): void {
    this.host.tx(() => {
      const personId = this.host.signIns.find(token)?.personId;
      if (!personId || this.host.signIns.passkey(passkeyId)?.personId !== personId)
        throw new ContentFlurryError("CF-AUTH002", {});
      this.host.signIns.usedPasskey(passkeyId, counter);
    });
  }

  confirm(token: string, passkeyId: string, counter: number): string {
    return this.host.tx(() => {
      const personId = this.host.signIns.find(token)?.personId;
      if (!personId || this.host.signIns.passkey(passkeyId)?.personId !== personId)
        throw new ContentFlurryError("CF-AUTH002", {});
      this.host.signIns.usedPasskey(passkeyId, counter);
      this.host.record({
        action: "signin.confirmed",
        principalId: personId,
        target: personId,
        summary: "Confirmed it's them with a passkey",
      });
      return this.host.signIns.confirm(token);
    });
  }

  /** Sign out this one browser. */
  end(token: string, ip?: string): void {
    const personId = this.host.signIns.find(token)?.personId;
    this.host.signIns.end(token);
    if (personId)
      this.host.record({
        action: "signout",
        principalId: personId,
        target: personId,
        summary: "Signed out",
        ...(ip ? { ip } : {}),
      });
  }

  /** Sign someone out on every device. Anyone may do it for themselves. */
  endAll(p: Principal, principalId: string): void {
    if (principalId !== p.id) {
      this.host.allow(p, { can: "write", table: "people", to: "sign other people out" });
      guardOwner(p, worker(this.host, principalId), principalId);
    }
    this.host.change(() => {
      this.host.signIns.endAll(principalId);
      this.host.audit(p, "person.signOut", principalId, "Signed out everywhere");
    });
  }

  /**
   * Use up a sign-in link that works once. It's false when the link was opened before. What's kept is
   * a hash, until the link runs out at `expiresAt` (ms), so a restart doesn't make it work again.
   */
  useLink(id: string, expiresAt: number): boolean {
    const key = hashToken(id);
    return this.host.tx(() => {
      if (this.host.db.usedLinks.find({ id: key }).any()) return false;
      this.host.db.usedLinks.add({ id: key, expiresAt: new Date(expiresAt).toISOString() });
      return true;
    });
  }

  /** Keep a record of a failed sign-in, without anything the attempt sent. */
  failed(reason: string, ip?: string): void {
    this.host.record({ action: "signin.failed", summary: reason, ...(ip ? { ip } : {}) });
  }
}

/** Start a session, unless their access is paused or has ended. Whoever calls it has checked who they are. */
export function signIn(host: StaffHost, principalId: string, device: string, fresh = true): string {
  const stopped = stoppedPerson(host, principalId);
  if (stopped)
    throw new ContentFlurryError("CF-AUTH012", {
      name: host.principal({ id: principalId, kind: "user", name: "" }).name,
      reason: stopped === "paused" ? "their access is paused" : "their access has ended",
    });
  return host.signIns.start(principalId, device, { fresh });
}
