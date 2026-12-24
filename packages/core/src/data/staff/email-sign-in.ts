import type { EmailCodes } from "@contentflurry/authentication";
import type { Principal } from "../../access/principal.ts";
import { emailCodesFor } from "../../accounts/accounts.ts";
import { askedEachTime } from "../../collections/asking.ts";
import { part } from "../../collections/settings.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { isMailAddress } from "../mail.ts";
import { stopped } from "./checks.ts";
import type { StaffHost } from "./host.ts";
import { type Sessions, signIn } from "./sessions.ts";

interface EmailSignInHost extends StaffHost {
  sessions: Sessions;
}

/** An email to send so someone can sign in: a code to type in, and the secret for a link. */
export interface SignInLetter {
  to: string;
  code: string;
  link: string;
}

/**
 * Signing in by email for the people who run the site (D-153). It's off until a manager turns it on
 * under Settings → Email, and then works for whoever adds an address of their own. It never counts as
 * having proved who they are: what asks for a passkey still does, so a mailbox isn't enough for that.
 */
export class EmailSignIn {
  private readonly host: EmailSignInHost;
  private readonly codes: EmailCodes;

  constructor(host: EmailSignInHost) {
    this.host = host;
    this.codes = emailCodesFor({
      codes: askedEachTime(() => host.asRole("sign-in").content.signInCodes),
      now: () => host.now(),
      guessed: (ip) => host.sessions.failed("Too many wrong sign-in codes in a row", ip),
    });
  }

  /** Whether people who run the site can sign in by email. */
  isOn(): boolean {
    return part(this.host.db, "mail").get()?.signIn ?? false;
  }

  /** The address someone chose to sign in with. Only their own. */
  address(p: Principal): string | null {
    return this.host.db.principals.find({ id: p.id }).first()?.email ?? null;
  }

  /** Ask to sign in with an address. The code sent there shows that it's theirs. */
  askToAdd(p: Principal, typed: string, ip: string): { handle: string; mail: SignInLetter } {
    this.host.allow(p, {
      can: "anyone",
      to: "choose an address to sign in with",
      person: true,
      confirm: true,
    });
    this.mustBeOn();
    const to = tidy(typed);
    if (!isMailAddress(to)) throw new ContentFlurryError("CF-MAIL004", {});
    this.codes.limit(to, ip);
    const { handle, ...sent } = this.codes.make("address", to, p.id);
    return { handle, mail: { to, ...sent } };
  }

  add(p: Principal, handle: string, code: string, ip: string): void {
    this.host.allow(p, { can: "anyone", to: "choose an address to sign in with", person: true });
    this.mustBeOn();
    const { email, personId } = this.codes.useCode("address", handle, code, ip);
    if (personId !== p.id) throw new ContentFlurryError("CF-MEM002", {});
    // Said only now, when they've shown that the mailbox is theirs.
    const holder = this.host.db.principals.find({ email }).first();
    if (holder && holder.id !== p.id) throw new ContentFlurryError("CF-AUTH013", {});
    const before = this.address(p);
    this.host.change(() => {
      this.host.db.principals.find({ id: p.id }).set({ email });
      if (before) this.codes.forget(before);
      // Addresses aren't logged: the log is kept longer than they are.
      this.host.audit(p, "person.email", p.id, "Added an email address to sign in with");
    });
  }

  /** Stop signing in by email. The address is deleted. */
  remove(p: Principal): void {
    this.host.allow(p, { can: "anyone", to: "stop signing in by email", person: true });
    const email = this.address(p);
    if (!email) return;
    this.host.change(() => {
      this.host.db.principals.find({ id: p.id }).set({ email: null });
      this.codes.forget(email);
      this.host.audit(p, "person.email", p.id, "Stopped signing in by email");
    });
  }

  /**
   * Someone asked to sign in by email. `mail` is null when the address isn't anyone's here. Don't show
   * the difference: that would tell a stranger who runs the site.
   */
  ask(typed: string, ip: string): { handle: string; mail: SignInLetter | null } {
    this.mustBeOn();
    const to = tidy(typed);
    if (!isMailAddress(to)) throw new ContentFlurryError("CF-MAIL004", {});
    const person = this.host.db.principals
      .find({ email: to, removedAt: { $exists: false } })
      .first();
    this.codes.limit(to, ip, !person);
    const { handle, ...sent } = this.codes.make("signin", to, person?.id);
    return { handle, mail: person && !stopped(person, this.host.now()) ? { to, ...sent } : null };
  }

  /** The address a link in an email signs in, without using it. Null when it has stopped working. */
  read(link: string): string | null {
    this.mustBeOn();
    return this.codes.readLink("signin", link)?.email ?? null;
  }

  withCode(handle: string, code: string, device: string, ip: string): string {
    this.mustBeOn();
    return this.arrive(this.codes.useCode("signin", handle, code, ip).email, device, ip);
  }

  withLink(link: string, device: string, ip: string): string {
    this.mustBeOn();
    return this.arrive(this.codes.useLink("signin", link).email, device, ip);
  }

  private arrive(email: string, device: string, ip: string): string {
    // Their address may have changed since the email was sent.
    const person = this.host.db.principals.find({ email, removedAt: { $exists: false } }).first();
    if (!person) throw new ContentFlurryError("CF-MEM002", {});
    return this.host.tx(() => {
      const session = signIn(this.host, person.id, device, false);
      this.host.record({
        action: "signin.email",
        principalId: person.id,
        target: person.id,
        summary: `Signed in by email${device ? ` (${device})` : ""}`,
        ip,
      });
      return session;
    });
  }

  /** Remove codes that have stopped working. Returns how many went. */
  prune(): number {
    return this.codes.prune();
  }

  private mustBeOn(): void {
    if (!this.isOn()) throw new ContentFlurryError("CF-MAIL005", {});
  }
}

const tidy = (address: string) => address.trim().toLowerCase();
