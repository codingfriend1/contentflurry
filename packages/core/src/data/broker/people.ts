import { AccessChecks } from "../staff/access-checks.ts";
import { Agents } from "../staff/agents.ts";
import { worker } from "../staff/checks.ts";
import { Connections } from "../staff/connections.ts";
import { EmailSignIn } from "../staff/email-sign-in.ts";
import type { StaffHost } from "../staff/host.ts";
import { Invites } from "../staff/invites.ts";
import { Keys } from "../staff/keys.ts";
import { Passkeys } from "../staff/passkeys.ts";
import { PeopleFields } from "../staff/people-fields.ts";
import { SavedViews } from "../staff/saved-views.ts";
import { Sessions } from "../staff/sessions.ts";
import { Teams } from "../staff/teams.ts";
import { Notices } from "./notices.ts";

/** The people who run the site, how they get in, and what their roles add up to for one item. */
export abstract class People extends Notices {
  /** Staff who hold the same roles. */
  readonly teams = new Teams({ ...this.staffHost(), ...this.roleHost() });

  /** Where staff are signed in. */
  readonly sessions = new Sessions(this.staffHost());

  /** What staff sign in with. */
  readonly passkeys = new Passkeys(this.staffHost());

  /** Signing in by email, for staff who chose to. */
  readonly emailSignIn = new EmailSignIn({ ...this.staffHost(), sessions: this.sessions });

  /** One-time links for someone new, or to sign in again. */
  readonly invites = new Invites({
    ...this.staffHost(),
    sessions: this.sessions,
    managesPeople: (id) => this.decisions.holds(this.knownPerson(id), "write", "people"),
  });

  /** What the site keeps about each person, such as a plan, for permissions that ask about them. */
  readonly people = new PeopleFields({ ...this.context(), described: () => this.peopleFields });

  /** What Claude and other agents may do. */
  readonly agents = new Agents(this.staffHost());

  /** Keys for outside tools. */
  readonly keys = new Keys({
    ...this.staffHost(),
    accessSummary: (p, choice) => this.access.summary(p, choice),
    isSensitive: (verb, on) => this.isSensitive(verb, on),
  });

  /** AI apps that work for someone, connected with OAuth (D-252). */
  readonly connections = new Connections(this.staffHost());

  /** The views of a list that staff keep. */
  readonly savedViews = new SavedViews({
    ...this.context(),
    typeDef: (type) => this.typeDef(type),
    mayList: (p, type) => {
      if (!this.decisions.opensSome(p, "see", type))
        this.allow(p, { can: "see", table: type, to: `see ${this.one(type)} drafts` });
    },
    managesPeople: (p) => this.decisions.holds(p, "write", "people"),
  });

  protected staffHost(): StaffHost {
    return {
      ...this.context(),
      roles: this.roles,
      roleAssignments: this.roleAssignments,
      signIns: this.signIns,
      principal: (who) => this.principal(who),
      clock: () => this.clock(),
      record: (event) => this.recordSecurity(event),
      tellOwner: (message) => void this.ownerMail.tell("access", message),
      changed: (tags) => this.emitTags(tags),
    };
  }

  /** Someone who works here, or an error when nobody has this id. */
  protected worker(id: string): { id: string; name: string; roles: string[] } {
    return worker(this.staffHost(), id);
  }

  /** Looking at what someone, a role or a team can do, without changing anything. */
  readonly access = new AccessChecks({
    ...this.staffHost(),
    teams: this.teams,
    types: this.types,
    row: (id) => this.row(id),
    headData: (id) => this.load(id, "head").data,
    withRoles: (roles) => this.withRoles(roles),
    permissionsOf: (role) => this.permissionsOf(role),
    holds: (p, op, on, doc) => this.decisions.holds(p, op, on, doc),
    mayShare: (p, row) => this.decisions.mayShare(p, row),
    othersWaiting: (p, row) => this.decisions.othersWaiting(p, row),
    opens: (p, row) => this.decisions.opens(p, row),
    stoppedBy: (p, op, on, doc) => this.decisions.stoppedBy(p, op, on, doc),
    permissionsAbout: (p, op, type) => this.decisions.permissionsAbout(p, op, type),
    permissionsFor: (p, op, item) => this.decisions.permissionsFor(p, op, item),
    fieldsOf: (p, item) => this.decisions.fieldsOf(p, item),
    isShared: (documentId, principalId) => this.isShared(documentId, principalId),
    isSensitive: (op, on) => this.isSensitive(op, on),
  });
}
