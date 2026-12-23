import { randomBytes } from "node:crypto";
import { Limit } from "@contentflurry/limits";
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransport,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";

import type { NewPasskey, PasskeyInfo, PasskeyToCheck } from "./sign-ins.ts";

// Passkey ceremonies (WebAuthn). The browser proves it holds a key; @simplewebauthn/server checks
// the signature, origin and challenge; the app stores keys and starts sessions. Challenges live
// here in memory for five minutes and work once: a restart only means trying again.

/** Loaded when someone first signs in, since it takes 6 MB. */
const webauthn = () => import("@simplewebauthn/server");

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const unb64 = (text: string) => new Uint8Array(Buffer.from(text, "base64url"));

interface Pending {
  challenge: string;
  purpose: "signin" | "confirm" | "register";
  personId?: string;
  /** The one change this signature approves, when it's for more than who they are. */
  about?: string;
  expires: number;
}

export interface Relying {
  /** The site's host name, e.g. `localhost` or `example.com`. */
  rpID: string;
  /** The full origin the browser is on, e.g. `https://example.com`. */
  origin: string;
}

/** Where one list of people keeps its passkeys, and where a failed try is noted. */
export interface PasskeyStore {
  passkeys: {
    find(owner: { id: string }): PasskeyInfo[];
    toCheck(id: string): PasskeyToCheck | null;
  };
  sessions: { failed(reason: string, ip: string): void };
}

/** Whose passkey it is. `name` is what their device shows beside it. */
interface PasskeyOwner {
  id: string;
  name: string;
}

export class Passkeys {
  private readonly pending = new Map<string, Pending>();
  private readonly failures = new Limit({ most: 10, minutes: 10 });

  private readonly store: PasskeyStore;
  private readonly now: () => number;

  constructor(store: PasskeyStore, now: () => number) {
    this.store = store;
    this.now = now;
  }

  /** Too many failed attempts from one place in ten minutes. */
  limited(from: string): boolean {
    return this.failures.full(from, this.now());
  }

  failed(from: string, reason: string): void {
    this.failures.add(from, this.now());
    this.store.sessions.failed(reason, from);
  }

  private remember(p: Omit<Pending, "expires">): string {
    for (const [k, v] of this.pending) if (v.expires < this.now()) this.pending.delete(k);
    // Anyone can open a sign-in page, so a flood of them only pushes out the oldest.
    if (this.pending.size >= 10_000) this.pending.delete(this.pending.keys().next().value ?? "");
    const id = randomBytes(24).toString("base64url");
    this.pending.set(id, { ...p, expires: this.now() + 5 * 60_000 });
    return id;
  }

  /** Take a pending challenge once; it's gone afterwards whatever happens. */
  private take(id: string, purpose: Pending["purpose"]): Pending | null {
    const p = this.pending.get(id);
    this.pending.delete(id);
    return p && p.purpose === purpose && p.expires >= this.now() ? p : null;
  }

  /**
   * Options for signing in (any passkey on this site) or confirming it's you (only yours). `about` ties
   * the answer to one thing, such as a change to approve: it only counts for that.
   */
  async assertionOptions(
    rp: Relying,
    purpose: "signin" | "confirm",
    principal?: PasskeyOwner,
    about?: string,
  ) {
    const mine = principal ? this.store.passkeys.find(principal) : [];
    const options = await (await webauthn()).generateAuthenticationOptions({
      rpID: rp.rpID,
      userVerification: "required",
      ...(purpose === "confirm" ? { allowCredentials: mine.map((k) => ({ id: k.id })) } : {}),
    });
    const handle = this.remember({
      challenge: options.challenge,
      purpose,
      ...(principal ? { personId: principal.id } : {}),
      ...(about ? { about } : {}),
    });
    return { options, handle };
  }

  /**
   * Check a signed challenge. Returns the passkey's owner, after saving its counter; null if
   * anything is off (unknown key, wrong site, replayed challenge, someone else's key on confirm).
   */
  async verifyAssertion(
    rp: Relying,
    handle: string,
    purpose: "signin" | "confirm",
    response: AuthenticationResponseJSON,
    about?: string,
  ): Promise<{ personId: string; credentialId: string; counter: number } | null> {
    const pending = this.take(handle, purpose);
    if (!pending || pending.about !== about || typeof response?.id !== "string") return null;
    const key = this.store.passkeys.toCheck(response.id);
    if (!key) return null;
    if (purpose === "confirm" && key.personId !== pending.personId) return null;
    try {
      const result = await (await webauthn()).verifyAuthenticationResponse({
        response,
        expectedChallenge: pending.challenge,
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpID,
        credential: {
          id: response.id,
          publicKey: unb64(key.publicKey),
          counter: key.counter,
          transports: key.transports as AuthenticatorTransport[],
        },
        requireUserVerification: true,
      });
      if (!result.verified) return null;
      return {
        personId: key.personId,
        credentialId: response.id,
        counter: result.authenticationInfo.newCounter,
      };
    } catch {
      return null;
    }
  }

  async registrationOptions(rp: Relying, principal: PasskeyOwner, site: string) {
    const options = await (await webauthn()).generateRegistrationOptions({
      rpName: site,
      rpID: rp.rpID,
      userName: principal.name,
      userDisplayName: principal.name,
      userID: new TextEncoder().encode(principal.id),
      attestationType: "none",
      excludeCredentials: this.store.passkeys.find(principal).map((k) => ({ id: k.id })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    const handle = this.remember({
      challenge: options.challenge,
      purpose: "register",
      personId: principal.id,
    });
    return { options, handle };
  }

  /** Check a new passkey, and have `save` store it for the person who asked for the options. */
  async register(
    rp: Relying,
    handle: string,
    principal: PasskeyOwner,
    response: RegistrationResponseJSON,
    name: string,
    save: (key: NewPasskey) => void,
  ): Promise<boolean> {
    const pending = this.take(handle, "register");
    if (!pending || pending.personId !== principal.id) return false;
    try {
      const result = await (await webauthn()).verifyRegistrationResponse({
        response,
        expectedChallenge: pending.challenge,
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpID,
        requireUserVerification: true,
      });
      if (!result.verified) return false;
      const { credential } = result.registrationInfo;
      save({
        id: credential.id,
        publicKey: b64(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports ?? [],
        name,
      });
      return true;
    } catch {
      return false;
    }
  }
}
