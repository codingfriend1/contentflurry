import { randomBytes } from "node:crypto";
import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { fixedFirst, hashToken, uuidv7 } from "../broker/helpers.ts";
import type { RowOf } from "../tables.ts";
import { checkGiven, endDate, guardOwner, worker } from "./checks.ts";
import type { StaffHost } from "./host.ts";
import { type Sessions, signIn } from "./sessions.ts";

interface InviteHost extends StaffHost {
  sessions: Sessions;
  /** Whether someone may still change who works here. */
  managesPeople(id: string): boolean;
}

/** One-time links: for someone new, or for someone to sign in again. */
export class Invites {
  private readonly host: InviteHost;

  constructor(host: InviteHost) {
    this.host = host;
  }

  /**
   * A one-time link token: a new person with these roles and teams (an invite), or `principalId` signing in again.
   * Valid for 7 days. Only the hash is kept, so it's shown once.
   */
  create(
    p: Principal,
    input: {
      name: string;
      roles?: readonly string[];
      teams?: readonly string[];
      principalId?: string;
      endsAt?: Date | null;
    },
  ): string {
    // Asked before anything else, so someone who can't invite learns nothing from the errors.
    this.host.allow(p, "invite people");
    const name = input.name.trim().slice(0, 100);
    const roles = [...new Set(input.roles ?? [])];
    const teams = [...new Set(input.teams ?? [])];
    if (input.principalId) {
      const target = worker(this.host, input.principalId);
      guardOwner(p, target, name || target.name);
    } else {
      checkGiven(this.host, p, roles, teams, name || "Someone");
    }
    const ends = input.principalId ? null : endDate(this.host, input.endsAt, name || "Someone");
    const as = this.host.roleAssignments.inWords(roles, teams);
    const token = randomBytes(32).toString("base64url");
    const expires = new Date(Date.parse(this.host.now()) + 7 * 86_400_000).toISOString();
    this.host.change(() => {
      this.host.asPerson(p).content.invites.create({
        id: hashToken(token),
        principalId: input.principalId ?? null,
        name: name || "New person",
        roles: input.principalId ? [] : roles,
        teamIds: input.principalId ? [] : teams,
        createdBy: p.id,
        createdAt: this.host.now(),
        expiresAt: expires,
        accessEndsAt: ends,
      });
      this.host.audit(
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
        this.host.tellOwner({
          subject: "Someone was made a new sign-in link",
          text: "A one-time link was made so someone can sign in again. If that wasn't expected, open Activity to see who made it, and pause them.",
          path: "/admin/activity",
        });
    });
    return token;
  }

  /** What an unused, unexpired link is for, without using it. */
  get(token: string): {
    name: string;
    roles: { id: string; name: string; description: string }[];
    teams: string[];
    existing: boolean;
    endsAt: string | null;
  } | null {
    const row = this.row(token);
    if (!row) return null;
    const given = this.given(row);
    const held = fixedFirst([
      ...new Set([...given.roles, ...given.teams.flatMap((g) => this.host.roleAssignments.by(g))]),
    ]);
    return {
      name: row.name,
      // Whoever opens it isn't signed in yet, so they can't look the roles up themselves.
      roles: held.map((id) => ({
        id,
        name: this.host.roles.label(id),
        description: this.host.roles.about(id),
      })),
      teams: given.teams.map((g) => this.host.roleAssignments.teamName(g)),
      existing: Boolean(row.principalId),
      endsAt: row.accessEndsAt,
    };
  }

  /**
   * Use a link: creates the invited person (or finds the one signing in again) and starts a
   * session. Returns the session token for the cookie. A link works once.
   */
  accept(
    token: string,
    input: { name?: string; device?: string; ip?: string } = {},
  ): { principal: Principal; session: string } {
    const row = this.row(token);
    if (!row) throw new ContentFlurryError("CF-AUTH002", {});
    let id = row.principalId;
    let session = "";
    this.host.change(() => {
      const used = this.host
        .asRole("sign-in")
        .content.invites.update(
          { id: row.id, usedAt: { $exists: false } },
          { usedAt: this.host.now() },
        );
      if (used !== 1) throw new ContentFlurryError("CF-AUTH002", {});
      if (!id) {
        id = `user:${uuidv7()}`;
        const name = (input.name ?? "").trim().slice(0, 100) || row.name;
        this.host.db.principals.add({
          id,
          kind: "user",
          name,
          createdAt: this.host.now(),
          endsAt: row.accessEndsAt,
        });
        const given = this.given(row);
        this.host.roleAssignments.set(id, given.roles);
        for (const g of given.teams) this.host.roleAssignments.join(g, id);
        const as = this.host.roleAssignments.inWords(given.roles, given.teams);
        this.host.audit(
          { id, kind: "user", name },
          "person.join",
          id,
          `${name} accepted an invite as ${as}`,
          `Accepted an invite as ${as}`,
        );
        this.host.tellOwner({
          subject: "Someone joined your site",
          text: "An invite was accepted, so someone new can sign in. Open Staff to see who, and what they can do.",
          path: "/admin/staff",
        });
      }
      session = signIn(this.host, id, input.device ?? "");
      this.host.record({
        action: "signin.invite",
        principalId: id,
        target: id,
        summary: "Signed in with an invite or sign-in link",
        ...(input.ip ? { ip: input.ip } : {}),
      });
    });
    const principal = this.host.sessions.who(session);
    if (!principal || !id) throw new ContentFlurryError("CF-AUTH002", {});
    return { principal, session };
  }

  /**
   * What an invite still gives. A team may have been deleted since, or become a team of managers,
   * which only the owner can invite someone to.
   */
  private given(invite: RowOf<"invites">): {
    roles: string[];
    teams: string[];
  } {
    const byOwner = this.host.roleAssignments.all(invite.createdBy).includes("owner");
    return {
      roles: invite.roles,
      teams: invite.teamIds.filter(
        (g) =>
          this.host.roleAssignments.teamName(g) &&
          (byOwner || !this.host.roleAssignments.by(g).includes("manager")),
      ),
    };
  }

  private row(token: string) {
    if (!token) return undefined;
    const row = this.host.asRole("sign-in").content.invites.get({
      id: hashToken(token),
      usedAt: { $exists: false },
      expiresAt: { $gt: this.host.now() },
    });
    // A link gives what its maker could give, so it ends with their access. Otherwise someone who got
    // into a manager's account could leave links behind that still work after it's closed.
    return row && this.host.managesPeople(row.createdBy) && !this.outgrown(row) ? row : undefined;
  }

  /** Whether a sign-in link is for someone its maker can't make one for any more: a manager, by now. */
  private outgrown({ principalId, createdBy }: RowOf<"invites">): boolean {
    const { roleAssignments } = this.host;
    return (
      principalId !== null &&
      principalId !== createdBy &&
      roleAssignments.all(principalId).includes("manager") &&
      !roleAssignments.all(createdBy).includes("owner")
    );
  }
}
