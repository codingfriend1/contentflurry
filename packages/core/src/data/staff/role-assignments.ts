import type { Authorization } from "@contentflurry/authorization";
import { fixedFirst } from "../broker/helpers.ts";
import type { BrokerHost } from "../members.ts";
import type { Roles } from "./roles.ts";

interface RoleAssignmentsHost extends BrokerHost {
  roles: Roles;
  authorization: Authorization;
  changed(tags: string[]): void;
}

/**
 * Who holds which roles, and who is in which team. It doesn't ask who may know or change that, so
 * it's only for the broker's own code, which has asked.
 */
export class RoleAssignments {
  private readonly host: RoleAssignmentsHost;

  constructor(host: RoleAssignmentsHost) {
    this.host = host;
  }

  /** Give a person, an agent or a team exactly these roles. */
  set(holder: string, roles: readonly string[]): void {
    this.host.authorization.give(holder, roles);
    this.host.changed(["names"]);
  }

  /** The teams someone is in. */
  teams(principalId: string): { id: string; name: string }[] {
    return this.host.db.ask<{ id: string; name: string }>(
      "SELECT g.id, g.name FROM teams g JOIN team_members m ON m.team_id = g.id WHERE m.principal_id = ? ORDER BY g.name",
      principalId,
    );
  }

  teamName(id: string): string {
    return this.host.db.teams.find({ id }).first()?.name ?? "";
  }

  join(team: string, principalId: string): void {
    this.host.db.teamMembers.addOnce({ teamId: team, principalId, addedAt: this.host.now() });
    this.host.changed(["names"]);
  }

  leave(team: string, principalId: string): void {
    this.host.db.teamMembers.find({ teamId: team, principalId }).remove();
    this.host.changed(["names"]);
  }

  /** Roles and teams in words, for the activity log. */
  inWords(roles: readonly string[], teams: readonly string[]): string {
    return (
      [
        ...fixedFirst(roles).map((r) => this.host.roles.label(r)),
        ...teams.map((g) => `the team ${this.teamName(g)}`),
      ].join(", ") || "no role"
    );
  }
}
