import { sessionCookie } from "@contentflurry/admin";
import type { Broker, Principal } from "@contentflurry/core";
import type { Visitor } from "@contentflurry/plugins";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { memberCookie } from "../members/member-pages.ts";

/** Who a request is from, by the cookie it came with: a member of the site, someone on the team, or a guest. */
export class WhoAsks {
  private readonly broker: Broker;
  private readonly sendsMail: boolean;

  /** Members sign in only where the site can send them codes (see memberPages). */
  constructor(broker: Broker, sendsMail: boolean) {
    this.broker = broker;
    this.sendsMail = sendsMail;
  }

  /** Whether this site has members at all. */
  hasMembers(): boolean {
    return this.sendsMail && Boolean(this.broker.members.settings());
  }

  /** The member who's signed in. */
  member(c: Context): { id: string; email: string } | null {
    const signedIn = this.session(c);
    return signedIn ? { id: signedIn.member.id, email: signedIn.member.email } : null;
  }

  /** The groups of the member who's signed in, which can be none, or false for everyone else (D-212). */
  groups(c: Context): false | string[] {
    const signedIn = this.session(c);
    return signedIn ? signedIn.groups : false;
  }

  /** What a plugin is told about who's asking. */
  visitor(c: Context): Visitor {
    if (!this.hasMembers()) return null;
    return this.session(c) ? "member" : "guest";
  }

  /** Someone who's signed in to the admin. */
  team(c: Context): Principal | null {
    return this.broker.sessions.who(getCookie(c, sessionCookie) ?? "");
  }

  private session(c: Context) {
    return this.sendsMail ? this.broker.members.session(getCookie(c, memberCookie) ?? "") : null;
  }
}
