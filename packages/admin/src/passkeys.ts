import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { NewPasskey, PasskeyInfo } from "@contentflurry/core";
import {
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";

// Passkey ceremonies (WebAuthn). The browser proves it holds a key; @simplewebauthn/server checks
// the signature, origin and challenge; the broker stores keys and starts sessions. Challenges live
// here in memory for five minutes and work once: a restart only means trying again.

/** The browser's side of it. */
export const passkeyJs = readFileSync(new URL("../assets/passkey.js", import.meta.url), "utf8");

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const unb64 = (text: string) => new Uint8Array(Buffer.from(text, "base64url"));

interface Pending {
  challenge: string;
  purpose: "signin" | "confirm" | "register";
  principalId?: string;
  expires: number;
}

export interface Relying {
  /** The site's host name, e.g. `localhost` or `example.com`. */
  rpID: string;
  /** The full origin the browser is on, e.g. `https://example.com`. */
  origin: string;
}

/** Where keys are kept: the broker for people who run the site, its members for everyone else. */
export interface PasskeyStore {
  passkeys(owner: { id: string }): PasskeyInfo[];
  passkeyForSignIn(
    id: string,
  ): { principalId: string; publicKey: string; counter: number; transports: string[] } | null;
  recordFailedSignIn(reason: string, ip: string): void;
}

/** Whose passkey it is. `name` is what their device shows beside it. */
export interface PasskeyOwner {
  id: string;
  name: string;
}

export class Passkeys {
  private readonly pending = new Map<string, Pending>();
  private readonly failures = new Map<string, number[]>();

  private readonly store: PasskeyStore;
  private readonly now: () => number;

  constructor(store: PasskeyStore, now: () => number) {
    this.store = store;
    this.now = now;
  }

  /** Too many failed attempts from one place in ten minutes. */
  limited(from: string): boolean {
    const recent = (this.failures.get(from) ?? []).filter((t) => this.now() - t < 10 * 60_000);
    this.failures.set(from, recent);
    return recent.length >= 10;
  }

  failed(from: string, reason: string): void {
    this.failures.set(from, [...(this.failures.get(from) ?? []), this.now()]);
    this.store.recordFailedSignIn(reason, from);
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

  /** Options for signing in (any passkey on this site) or confirming it's you (only yours). */
  async assertionOptions(rp: Relying, purpose: "signin" | "confirm", principal?: PasskeyOwner) {
    const mine = principal ? this.store.passkeys(principal) : [];
    const options = await generateAuthenticationOptions({
      rpID: rp.rpID,
      userVerification: "required",
      ...(purpose === "confirm" ? { allowCredentials: mine.map((k) => ({ id: k.id })) } : {}),
    });
    const handle = this.remember({
      challenge: options.challenge,
      purpose,
      ...(principal ? { principalId: principal.id } : {}),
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
  ): Promise<{ principalId: string; credentialId: string; counter: number } | null> {
    const pending = this.take(handle, purpose);
    if (!pending || typeof response?.id !== "string") return null;
    const key = this.store.passkeyForSignIn(response.id);
    if (!key) return null;
    if (purpose === "confirm" && key.principalId !== pending.principalId) return null;
    try {
      const result = await verifyAuthenticationResponse({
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
        principalId: key.principalId,
        credentialId: response.id,
        counter: result.authenticationInfo.newCounter,
      };
    } catch {
      return null;
    }
  }

  async registrationOptions(rp: Relying, principal: PasskeyOwner, site = "ContentFlurry") {
    const options = await generateRegistrationOptions({
      rpName: site,
      rpID: rp.rpID,
      userName: principal.name,
      userDisplayName: principal.name,
      userID: new TextEncoder().encode(principal.id),
      attestationType: "none",
      excludeCredentials: this.store.passkeys(principal).map((k) => ({ id: k.id })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    const handle = this.remember({
      challenge: options.challenge,
      purpose: "register",
      principalId: principal.id,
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
    if (!pending || pending.principalId !== principal.id) return false;
    try {
      const result = await verifyRegistrationResponse({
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
