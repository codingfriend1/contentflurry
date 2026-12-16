import type { Principal } from "../../access/principal.ts";
import { EmailCodes } from "../../accounts/email-codes.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { empty } from "../../query/compare.ts";
import { isMailAddress } from "../mail.ts";
import { Accounts } from "./accounts.ts";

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
export abstract class EmailSignIn extends Accounts {
  protected readonly emailCodes = new EmailCodes({
    codes: this.db.signInCodes,
    now: () => this.now(),
    guessed: (ip) => this.recordFailedSignIn("Too many wrong sign-in codes in a row", ip),
  });

  /** Whether people who run the site can sign in by email. */
  emailSignInIsOn(): boolean {
    return this.db.mailSettings.get()?.signIn ?? false;
  }

  /** The address someone chose to sign in with. Only their own. */
  signInAddress(p: Principal): string | null {
    return this.db.principals.find({ id: p.id }).first()?.email ?? null;
  }

  /** Ask to sign in with an address. The code sent there shows that it's theirs. */
  askToAddAddress(p: Principal, typed: string, ip: string): { handle: string; mail: SignInLetter } {
    this.allow(p, {
      can: "anyone",
      to: "choose an address to sign in with",
      person: true,
      confirm: true,
    });
    this.mustBeOn();
    const to = tidy(typed);
    if (!isMailAddress(to)) throw new ContentFlurryError("CF-MAIL004", {});
    this.emailCodes.limit(to, ip);
    const { handle, ...sent } = this.emailCodes.make("address", to, p.id);
    return { handle, mail: { to, ...sent } };
  }

  addAddress(p: Principal, handle: string, code: string, ip: string): void {
    this.allow(p, { can: "anyone", to: "choose an address to sign in with", person: true });
    this.mustBeOn();
    const { email, personId } = this.emailCodes.useCode("address", handle, code, ip);
    if (personId !== p.id) throw new ContentFlurryError("CF-MEM002", {});
    // Said only now, when they've shown that the mailbox is theirs.
    const holder = this.db.principals.find({ email }).first();
    if (holder && holder.id !== p.id) throw new ContentFlurryError("CF-AUTH013", {});
    const before = this.signInAddress(p);
    this.change(() => {
      this.db.principals.find({ id: p.id }).set({ email });
      if (before) this.emailCodes.forget(before);
      // Addresses aren't logged: the log is kept longer than they are.
      this.audit(p, "person.email", p.id, "Added an email address to sign in with");
    });
  }

  /** Stop signing in by email. The address is deleted. */
  removeAddress(p: Principal): void {
    this.allow(p, { can: "anyone", to: "stop signing in by email", person: true });
    const email = this.signInAddress(p);
    if (!email) return;
    this.change(() => {
      this.db.principals.find({ id: p.id }).set({ email: null });
      this.emailCodes.forget(email);
      this.audit(p, "person.email", p.id, "Stopped signing in by email");
    });
  }

  /**
   * Someone asked to sign in by email. `mail` is null when the address isn't anyone's here. Don't show
   * the difference: that would tell a stranger who runs the site.
   */
  askToSignIn(typed: string, ip: string): { handle: string; mail: SignInLetter | null } {
    this.mustBeOn();
    const to = tidy(typed);
    if (!isMailAddress(to)) throw new ContentFlurryError("CF-MAIL004", {});
    const person = this.db.principals.find({ email: to, removedAt: empty }).first();
    this.emailCodes.limit(to, ip, !person);
    const { handle, ...sent } = this.emailCodes.make("signin", to, person?.id);
    return { handle, mail: person && !this.stopped(person) ? { to, ...sent } : null };
  }

  /** The address a link in an email signs in, without using it. Null when it has stopped working. */
  signInLinkFor(link: string): string | null {
    this.mustBeOn();
    return this.emailCodes.readLink("signin", link)?.email ?? null;
  }

  signInWithCode(handle: string, code: string, device: string, ip: string): string {
    this.mustBeOn();
    return this.arrive(this.emailCodes.useCode("signin", handle, code, ip).email, device, ip);
  }

  signInWithEmailLink(link: string, device: string, ip: string): string {
    this.mustBeOn();
    return this.arrive(this.emailCodes.useLink("signin", link).email, device, ip);
  }

  private arrive(email: string, device: string, ip: string): string {
    // Their address may have changed since the email was sent.
    const person = this.db.principals.find({ email, removedAt: empty }).first();
    if (!person) throw new ContentFlurryError("CF-MEM002", {});
    return this.tx(() => {
      const session = this.insertSession(person.id, device, false);
      this.recordSecurity({
        action: "signin.email",
        principalId: person.id,
        target: person.id,
        summary: `Signed in by email${device ? ` (${device})` : ""}`,
        ip,
      });
      return session;
    });
  }

  private mustBeOn(): void {
    if (!this.emailSignInIsOn()) throw new ContentFlurryError("CF-MAIL005", {});
  }
}

const tidy = (address: string) => address.trim().toLowerCase();
