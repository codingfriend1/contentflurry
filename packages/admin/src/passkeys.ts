import { randomBytes } from "node:crypto";
import type { Broker, Principal } from "@contentflurry/core";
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

export class Passkeys {
  private readonly pending = new Map<string, Pending>();
  private readonly failures = new Map<string, number[]>();

  private readonly broker: Broker;
  private readonly now: () => number;

  constructor(broker: Broker, now: () => number) {
    this.broker = broker;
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
    this.broker.recordFailedSignIn(reason, from);
  }

  private remember(p: Omit<Pending, "expires">): string {
    for (const [k, v] of this.pending) if (v.expires < this.now()) this.pending.delete(k);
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
  async assertionOptions(rp: Relying, purpose: "signin" | "confirm", principal?: Principal) {
    const mine = principal ? this.broker.passkeys(principal) : [];
    const options = await generateAuthenticationOptions({
      rpID: rp.rpID,
      userVerification: "preferred",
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
    const key = this.broker.passkeyForSignIn(response.id);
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
        requireUserVerification: false,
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

  async registrationOptions(rp: Relying, principal: Principal) {
    const options = await generateRegistrationOptions({
      rpName: "ContentFlurry",
      rpID: rp.rpID,
      userName: principal.name,
      userDisplayName: principal.name,
      userID: new TextEncoder().encode(principal.id),
      attestationType: "none",
      excludeCredentials: this.broker.passkeys(principal).map((k) => ({ id: k.id })),
      authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    });
    const handle = this.remember({
      challenge: options.challenge,
      purpose: "register",
      principalId: principal.id,
    });
    return { options, handle };
  }

  /** Check a new passkey and store it for the person who asked for the options. */
  async register(
    rp: Relying,
    handle: string,
    principal: Principal,
    response: RegistrationResponseJSON,
    name: string,
  ): Promise<boolean> {
    const pending = this.take(handle, "register");
    if (!pending || pending.principalId !== principal.id) return false;
    try {
      const result = await verifyRegistrationResponse({
        response,
        expectedChallenge: pending.challenge,
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpID,
        requireUserVerification: false,
      });
      if (!result.verified) return false;
      const { credential } = result.registrationInfo;
      this.broker.addPasskey(principal, {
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
