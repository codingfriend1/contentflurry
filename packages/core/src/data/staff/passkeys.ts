import { type PasskeyToCheck, passkeyName } from "@contentflurry/authentication";
import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { NewPasskey, PasskeyInfo } from "../broker/types.ts";
import { guardOwner, worker } from "./checks.ts";
import type { StaffHost } from "./host.ts";
import { signIn } from "./sessions.ts";

/** The passkeys of the people who run the site. */
export class Passkeys {
  private readonly host: StaffHost;

  constructor(host: StaffHost) {
    this.host = host;
  }

  /** The passkeys someone can sign in with. People see their own; managers see anyone's. */
  find(p: Principal, principalId = p.id): PasskeyInfo[] {
    return this.host.asPerson(p).content.passkeys.find({
      query: { personId: principalId },
      sort: { createdAt: 1 },
      fields: { id: true, name: true, createdAt: true, lastUsedAt: true },
    });
  }

  /** Store a passkey the person just created. Only for themselves, and the admin checks freshness first. */
  create(p: Principal, key: NewPasskey): void {
    this.host.allow(p, { can: "anyone", to: "add a passkey", person: true });
    this.host.change(() => {
      this.host.asPerson(p).content.passkeys.create({
        id: key.id,
        personId: p.id,
        publicKey: key.publicKey,
        counter: key.counter,
        transports: key.transports ?? [],
        name: passkeyName(key.name),
        createdAt: this.host.now(),
      });
      this.host.audit(
        p,
        "passkey.add",
        p.id,
        `Added a passkey (${key.name || "Passkey"})`,
        "Added a passkey",
      );
    });
  }

  /** Remove one of your passkeys, or anyone's if you manage people (not the owner's, unless you are the owner). */
  remove(p: Principal, id: string): void {
    const passkeys = this.host.asPerson(p).content.passkeys;
    const row = passkeys.get({ id });
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "passkey", id });
    if (row.personId !== p.id) {
      // Roles can't say these two yet: a passkey before removing someone else's, and never the owner's.
      this.host.allow(p, {
        can: "write",
        table: "people",
        to: "remove other people's passkeys",
        confirm: true,
      });
      guardOwner(p, worker(this.host, row.personId), row.personId);
    }
    this.host.change(() => {
      passkeys.remove({ id });
      this.host.audit(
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
  toCheck(id: string): PasskeyToCheck | null {
    const key = this.host.signIns.passkey(id);
    return key &&
      this.host.db.principals.find({ id: key.personId, removedAt: { $exists: false } }).any()
      ? key
      : null;
  }

  /** After a verified passkey signature: keep its counter and start a session. */
  signIn(id: string, counter: number, device = "", ip?: string): string {
    return this.host.tx(() => {
      const personId = this.host.signIns.passkey(id)?.personId;
      if (!personId) throw new ContentFlurryError("CF-AUTH002", {});
      this.host.signIns.usedPasskey(id, counter);
      const session = signIn(this.host, personId, device);
      this.host.record({
        action: "signin.passkey",
        principalId: personId,
        target: personId,
        summary: `Signed in with a passkey${device ? ` (${device})` : ""}`,
        ...(ip ? { ip } : {}),
      });
      return session;
    });
  }

  /** Whether the owner has one, so they can sign in without a link. */
  ownerHasOne(): boolean {
    return Boolean(
      this.host.db.ask<object>(
        "SELECT 1 FROM passkeys k JOIN role_holders h ON h.holder = k.person_id WHERE h.role = 'owner'",
      )[0],
    );
  }
}
