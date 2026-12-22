import type { Principal } from "../../access/principal.ts";
import { isFixed } from "../../access/starting-roles.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { StaffHost } from "./host.ts";

/** What the AI agents that work here may do. A key for an outside tool is one too, with its own [class](keys.ts). */
export class Agents {
  private readonly host: StaffHost;

  constructor(host: StaffHost) {
    this.host = host;
  }

  /**
   * Choose what Claude can do, always within what the person it works for can do, and whether it may
   * open the admin signed in as the owner it works for. Closing that never asks.
   */
  update(
    p: Principal,
    id: string,
    { roles, opensAdmin }: { roles?: readonly string[]; opensAdmin?: boolean },
  ): void {
    if (roles) this.setRoles(p, id, roles);
    if (opensAdmin !== undefined) this.setOpensAdmin(p, id, opensAdmin);
  }

  private setRoles(p: Principal, id: string, roles: readonly string[]): void {
    this.host.allow(p, {
      can: "write",
      table: "people",
      to: "change what an AI agent can do",
      confirm: true,
    });
    const agent = this.host.db.principals
      .find({ id, kind: "agent", removedAt: { $exists: false } })
      .first();
    if (!agent) throw new ContentFlurryError("CF-DOC001", { what: "agent", id });
    const next = agentRoles(this.host, roles, agent.name);
    this.host.change(() => {
      this.host.roleAssignments.set(id, next);
      this.host.audit(
        p,
        "principal.roles",
        id,
        `Gave ${agent.name} the access of ${this.host.roleAssignments.inWords(next, [])}`,
      );
    });
  }

  private setOpensAdmin(p: Principal, id: string, opens: boolean): void {
    const to = opens ? "let an AI agent open the admin" : "stop an AI agent opening the admin";
    this.host.allow(p, { can: "write", table: "people", to, confirm: opens });
    this.host.change(() => {
      const done = this.host.db.principals
        .find({ id, kind: "agent", removedAt: { $exists: false } })
        .set({ opensAdmin: opens });
      if (!done) throw new ContentFlurryError("CF-DOC001", { what: "agent", id });
      this.host.audit(
        p,
        "principal.admin",
        id,
        opens ? "Let Claude open the admin" : "Stopped Claude opening the admin",
      );
    });
  }

  /**
   * Whether an agent may open the admin signed in as the owner: only when it's the owner it works
   * for, and the owner lets it (the switch on Claude's page).
   */
  mayOpenAdmin(p: Principal): boolean {
    return (
      p.for !== undefined &&
      !p.paused &&
      this.opensAdmin(p.id) &&
      this.host.roleAssignments.all(p.for.id).includes("owner")
    );
  }

  /** Whether the owner lets it. It also has to be the owner it works for (see `mayOpenAdmin`). */
  opensAdmin(id: string): boolean {
    return this.host.db.principals.find({ id, opensAdmin: true }).any();
  }

  /** Stop an agent doing anything. Like other ways to stop trouble, it doesn't ask for a passkey. */
  pause(p: Principal, id: string): void {
    this.setPaused(p, id, true);
  }

  /** Let it carry on with the limits it had, which does ask. */
  resume(p: Principal, id: string): void {
    this.setPaused(p, id, false);
  }

  private setPaused(p: Principal, principalId: string, paused: boolean): void {
    const action = paused ? "pause an AI agent" : "let an AI agent carry on";
    if (paused) this.host.allow(p, { can: "write", table: "people", to: action });
    else this.host.allow(p, { can: "write", table: "people", to: action, confirm: true });
    this.host.change(() => {
      const done = this.host.db.principals
        .find({ id: principalId, kind: "agent" })
        .set({ pausedAt: paused ? this.host.now() : null });
      if (!done) throw new ContentFlurryError("CF-DOC001", { what: "agent", id: principalId });
      if (paused) this.host.db.schedules.find({ createdBy: principalId }).remove();
      this.host.audit(
        p,
        "principal.pause",
        principalId,
        paused ? "Paused Claude, and cancelled what it had scheduled" : "Let Claude carry on",
      );
    });
  }
}

/** The roles an agent may have: any that can be changed, since nothing may have everything but people. */
export function agentRoles(host: StaffHost, roles: readonly string[], name: string): string[] {
  const all = [...new Set(roles)];
  const stop = (reason: string) => new ContentFlurryError("CF-AUTH003", { name, reason });
  if (!all.length) throw stop("it needs at least one role");
  if (all.some((role) => isFixed(role) || !host.roles.exists(role)))
    throw stop("that isn't a role it can be given");
  return all;
}
