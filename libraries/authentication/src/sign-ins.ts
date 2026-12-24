import { randomBytes } from "node:crypto";
import type { Records } from "@contentflurry/query";

/** How long a sign-in lasts. */
export const sessionDays = 30;

/** A sign-in that still works. */
export interface SignIn {
  personId: string;
  /** Whether they proved who they are in the last few minutes. */
  fresh: boolean;
  /** Names it without giving away its token, and stays the same when the token changes. For checking forms. */
  name: string;
}

export interface Device {
  device: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

/** A passkey, to show. */
export interface PasskeyInfo {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

/** A sign-in, as it's kept. `id` is a hash of the token in their cookie. */
export interface SessionRow {
  id: string;
  personId: string;
  device: string;
  createdAt: string;
  lastSeenAt: string;
  /** When they last proved who they are, which sensitive changes need. */
  verifiedAt: string | null;
  expiresAt: string;
}

/** A passkey, as it's kept. */
export interface PasskeyRow {
  id: string;
  personId: string;
  publicKey: string;
  counter: number;
  transports: string[];
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

/** A passkey to add, once its signature was checked. */
export interface NewPasskey {
  /** The credential id, base64url. */
  id: string;
  /** The public key, base64url (COSE). */
  publicKey: string;
  counter: number;
  transports?: string[];
  name: string;
}

/** What checking a passkey's signature needs. */
export interface PasskeyToCheck {
  personId: string;
  publicKey: string;
  counter: number;
  transports: string[];
}

interface Options {
  /** Where this list is kept. */
  /** Whoever hands these out decides who may ask for them. */
  sessions: Records<SessionRow>;
  /** Whoever hands these out decides who may ask for them. */
  passkeys: Records<PasskeyRow>;
  now: () => string;
  /** How long proving who they are counts, before a sensitive change asks again. */
  confirmMinutes: number;
  /** How a token is hashed before it's stored. Keep it the same, or everyone is signed out. */
  hash: (token: string) => string;
}

/**
 * Being signed in, and passkeys, for one list of people. The team and the members each have their
 * own, so nobody in one list can get in as someone in the other.
 *
 * It knows nothing about who may sign in. Whoever uses it checks that first, and writes the line in
 * the activity log.
 */
export class SignIns {
  readonly #sessions: Options["sessions"];
  readonly #passkeys: Options["passkeys"];
  readonly #now: () => string;
  readonly #confirmMinutes: number;
  readonly #hash: (token: string) => string;

  constructor({ sessions, passkeys, now, confirmMinutes, hash }: Options) {
    this.#sessions = sessions;
    this.#passkeys = passkeys;
    this.#now = now;
    this.#confirmMinutes = confirmMinutes;
    this.#hash = hash;
  }

  // ---------- being signed in ----------

  /** Sign someone in. Returns the token for their cookie, which isn't kept here. */
  start(personId: string, device: string, { fresh = true } = {}): string {
    const token = randomBytes(32).toString("base64url");
    const now = this.#now();
    this.#sessions.create({
      id: this.#hash(token),
      personId,
      device: device.slice(0, 200),
      createdAt: now,
      lastSeenAt: now,
      verifiedAt: fresh ? now : null,
      expiresAt: new Date(Date.parse(now) + sessionDays * 86_400_000).toISOString(),
    });
    return token;
  }

  /** Whose token this is, or null when it's unknown or has ended. */
  find(token: string): SignIn | null {
    const row =
      token && this.#sessions.get({ id: this.#hash(token), expiresAt: { $gt: this.#now() } });
    return row
      ? {
          personId: row.personId,
          fresh: this.#since(row.verifiedAt) < this.#confirmMinutes * 60_000,
          name: `${row.personId}:${row.createdAt}`,
        }
      : null;
  }

  /** Note that they're here. Every few minutes at most, so reading doesn't write on every request. */
  seen(token: string): void {
    const id = this.#hash(token);
    const row = this.#sessions.get({ id });
    if (row && this.#since(row.lastSeenAt) > 5 * 60_000)
      this.#sessions.update({ id }, { lastSeenAt: this.#now() });
  }

  /**
   * They just proved who they are again. Returns a new token: the old one stops working, so a copy
   * someone stole earlier doesn't become confirmed too.
   */
  confirm(token: string): string {
    const next = randomBytes(32).toString("base64url");
    this.#sessions.update(
      { id: this.#hash(token) },
      { id: this.#hash(next), verifiedAt: this.#now() },
    );
    return next;
  }

  end(token: string): void {
    this.#sessions.remove({ id: this.#hash(token) });
  }

  /** Sign someone out on every device, or on every other one. */
  endAll(personId: string, except?: string): void {
    this.#sessions.remove({ personId, ...(except ? { id: { $ne: this.#hash(except) } } : {}) });
  }

  /** Where they're signed in, the last used first. `token` marks the one that's asking. */
  devices(personId: string, token = ""): Device[] {
    const rows = this.#sessions.find({
      query: { personId, expiresAt: { $gt: this.#now() } },
      sort: { lastSeenAt: -1 },
    });
    return rows.map(({ id, device, createdAt, lastSeenAt }) => ({
      device,
      createdAt,
      lastSeenAt,
      current: id === this.#hash(token),
    }));
  }

  /** Forget the ones that have ended. Returns how many. */
  prune(): number {
    return this.#sessions.remove({ expiresAt: { $lte: this.#now() } });
  }

  // ---------- passkeys ----------

  passkeys(personId: string): PasskeyInfo[] {
    return this.#passkeys.find({
      query: { personId },
      sort: { createdAt: 1 },
      fields: { id: true, name: true, createdAt: true, lastUsedAt: true },
    });
  }

  passkey(id: string): PasskeyToCheck | null {
    const key = this.#passkeys.get({ id });
    return key && pick(key, "personId", "publicKey", "counter", "transports");
  }

  addPasskey(personId: string, key: NewPasskey): void {
    this.#passkeys.create({
      id: key.id,
      personId,
      publicKey: key.publicKey,
      counter: key.counter,
      transports: key.transports ?? [],
      name: passkeyName(key.name),
      createdAt: this.#now(),
    });
  }

  /** Its signature was right, so keep its counter. */
  usedPasskey(id: string, counter: number): void {
    this.#passkeys.update({ id }, { counter, lastUsedAt: this.#now() });
  }

  renamePasskey(personId: string, id: string, name: string): void {
    this.#passkeys.update({ id, personId }, { name: passkeyName(name) });
  }

  /** Remove one of someone's passkeys, or all of them. */
  removePasskeys(personId: string, id?: string): void {
    this.#passkeys.remove({ personId, ...(id ? { id } : {}) });
  }

  #since(time: string | null): number {
    return time ? Date.parse(this.#now()) - Date.parse(time) : Number.POSITIVE_INFINITY;
  }
}

const pick = <R, K extends keyof R>(row: R, ...keys: K[]): Pick<R, K> =>
  Object.fromEntries(keys.map((key) => [key, row[key]])) as Pick<R, K>;

/** What a passkey is called: what someone typed, shortened, or “Passkey”. */
export const passkeyName = (text: string) => text.trim().slice(0, 100) || "Passkey";
