import type { Principal } from "../../access/principal.ts";
import { covers } from "../../access/role.ts";
import { isFixed } from "../../access/starting-roles.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { keyIdPrefix } from "../api-keys.ts";
import { Agents } from "../staff/agents.ts";
import { stoppedPerson, worker } from "../staff/checks.ts";
import { EmailSignIn } from "../staff/email-sign-in.ts";
import type { StaffHost } from "../staff/host.ts";
import { Invites } from "../staff/invites.ts";
import { Keys } from "../staff/keys.ts";
import { Passkeys } from "../staff/passkeys.ts";
import { SavedViews } from "../staff/saved-views.ts";
import { Sessions } from "../staff/sessions.ts";
import { Teams } from "../staff/teams.ts";
import { fixedFirst, owns } from "./helpers.ts";
import { Notices } from "./notices.ts";
import type { AccessCheck, AccessSummary } from "./types.ts";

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
    managesPeople: (id) => this.holds(this.knownPerson(id), "write", "people"),
  });

  /** What Claude and other agents may do. */
  readonly agents = new Agents(this.staffHost());

  /** Keys for outside tools. */
  readonly keys = new Keys({
    ...this.staffHost(),
    accessSummary: (p, choice) => this.accessSummary(p, choice),
    isSensitive: (verb, on) => this.isSensitive(verb, on),
  });

  /** The views of a list that staff keep. */
  readonly savedViews = new SavedViews({
    ...this.context(),
    typeDef: (type) => this.typeDef(type),
    mayList: (p, type) => void this.requireDrafts(p, type),
    managesPeople: (p) => this.holds(p, "write", "people"),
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

  /** The people and agents whose access can be checked. */
  accessSubjects(
    p: Principal,
  ): { id: string; name: string; kind: "user" | "agent"; roles: string[] }[] {
    this.allow(p, { can: "see", table: "people", to: "check what people can do" });
    const rows = this.db.ask<{ id: string; name: string; kind: "user" | "agent" }>(
      "SELECT id, name, kind FROM principals WHERE kind IN ('user', 'agent') AND removed_at IS NULL ORDER BY kind DESC, name",
    );
    return rows.map((r) => ({ ...r, roles: this.roleAssignments.all(r.id) }));
  }

  /**
   * What someone, or anyone with a role or in a team, can do with an item. It asks the same question as the
   * action itself, so it can't disagree with what really happens, and it changes nothing.
   */
  checkAccess(
    p: Principal,
    who: { id: string } | { role: string } | { team: string },
    itemId: string,
  ): AccessCheck {
    this.allow(p, { can: "see", table: "people", to: "check what people can do" });
    const subject = "id" in who ? this.accessSubjects(p).find((s) => s.id === who.id) : undefined;
    if ("id" in who && !subject)
      throw new ContentFlurryError("CF-DOC001", { what: "person", id: who.id });
    if ("role" in who && !this.roles.exists(who.role))
      throw new ContentFlurryError("CF-DOC001", { what: "role", id: who.role });
    const team = "team" in who ? this.teams.get(p, who.team) : undefined;
    if ("team" in who && !team)
      throw new ContentFlurryError("CF-DOC001", { what: "team", id: who.team });
    // A role or team is checked as someone who holds it and hasn't made or been given this item.
    const them: Principal =
      "id" in who
        ? this.principal({ id: who.id, kind: "user", name: "" })
        : {
            id: "",
            kind: "user",
            name: "",
            ...this.withRoles("role" in who ? [who.role] : (team?.roles ?? [])),
          };
    const stopped = subject?.kind === "user" ? stoppedPerson(this.context(), subject.id) : null;
    const row = this.row(itemId);
    const doc = this.load(itemId, "head");
    const mine = owns(them, row);
    const shared = !mine && this.isShared(row.id, them.id);
    const checks = (["read", "see", "write", "publish", "delete", "share"] as const).map((verb) => {
      const holds =
        verb === "share" ? this.mayShare(them, row) : this.holds(them, verb, row.type, row);
      const waiting = verb === "publish" && holds && this.othersWaiting(them, row) !== null;
      const allowed = holds && !waiting && (verb !== "read" || this.opens(them, row));
      const stoppedBy = allowed ? undefined : this.stoppedBy(them, verb, row.type, row);
      return {
        verb,
        allowed,
        permissions: (them.roles ?? []).flatMap((role) => {
          const mine = { ...them, ...this.withRoles([role]) };
          return this.permissionsAbout(mine, verb, row.type).map((permission) => ({
            role,
            permission,
            applies: this.permissionsFor(mine, verb, row).includes(permission),
          }));
        }),
        ...(stoppedBy ? { stoppedBy } : {}),
        ...(waiting ? { othersWaiting: true } : {}),
        ...(this.isSensitive(verb, row.type) ? { asks: true } : {}),
      };
    });
    const can = (verb: string) => checks.some((c) => c.verb === verb && c.allowed);
    const opens = can("see") || (can("read") && row.publishedVersionId !== null);
    const access = this.fieldsOf(them, row);
    const edits = can("write") ? access.edit : [];
    return {
      who: subject
        ? {
            name: subject.name,
            kind: subject.kind,
            ...(subject.id.startsWith(keyIdPrefix) ? { key: true as const } : {}),
            roles: subject.roles,
            ...(stopped ? { stopped } : {}),
          }
        : {
            name: "",
            kind: "user",
            roles: [...(them.roles ?? [])],
            ...(team ? { team: team.name } : {}),
          },
      item: {
        id: row.id,
        type: row.type,
        name: String(
          doc.data[this.types[row.type]?.title ?? "title"] ?? doc.data.name ?? row.slug ?? row.id,
        ),
        live: row.publishedVersionId !== null,
        madeBy: row.createdBy,
      },
      mine,
      shared,
      can: checks,
      fields: Object.keys(this.types[row.type]?.fields ?? {}).map((name) => ({
        name,
        access:
          !opens && !can("write")
            ? "hidden"
            : covers(edits, name)
              ? "edit"
              : covers(access.read, name)
                ? "read"
                : "hidden",
      })),
    };
  }

  /**
   * What roles and teams add up to, so a choice can be looked at before it's saved.
   */
  accessSummary(
    p: Principal,
    choice: { roles: readonly string[]; teams?: readonly string[] },
  ): AccessSummary {
    this.allow(p, { can: "see", table: "people", to: "check what people can do" });
    const fromTeams = this.teams
      .find(p)
      .flatMap((g) => (choice.teams?.includes(g.id) ? g.roles : []));
    const roles = fixedFirst([...new Set([...choice.roles, ...fromTeams])]);
    return {
      roles,
      everything: roles.some(isFixed),
      permissions: roles.flatMap((role) =>
        this.permissionsOf(role).map((permission) => ({ role, permission })),
      ),
    };
  }
}
