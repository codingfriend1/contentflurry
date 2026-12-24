import { isOwner, type Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { BrokerHost } from "../members.ts";
import type { StaffHost } from "./host.ts";

// What several subjects check before they change someone.

/** Whether someone's access is paused or has ended. Their roles stay, for when it's opened again. */
export function stopped(
  row: { pausedAt: string | null; endsAt: string | null },
  now: string,
): "paused" | "ended" | null {
  if (row.pausedAt) return "paused";
  return row.endsAt && row.endsAt <= now ? "ended" : null;
}

/** The same, for someone by their id. */
export function stoppedPerson(host: BrokerHost, id: string): "paused" | "ended" | null {
  const row = host.db.principals.find({ id, kind: "user" }).first();
  return row ? stopped(row, host.now()) : null;
}

/** Someone who works here, or an error when nobody has this id. */
export function worker(
  host: Pick<StaffHost, "db" | "roleAssignments">,
  id: string,
): { id: string; name: string; roles: string[] } {
  const row = host.db.principals
    .find({ id, kind: "user", removedAt: { $exists: false } })
    .only("id", "name")
    .first();
  if (!row) throw new ContentFlurryError("CF-DOC001", { what: "person", id });
  return { ...row, roles: host.roleAssignments.all(id) };
}

/** The owner is only changed by the owner, and managers only by the owner. */
export function guardOwner(
  p: Principal,
  target: { id: string; roles: string[] },
  name: string,
): void {
  if (target.id === p.id) return;
  if (target.roles.includes("owner") || (target.roles.includes("manager") && !isOwner(p)))
    throw new ContentFlurryError("CF-AUTH003", {
      name,
      reason: `only the owner can change ${target.roles.includes("owner") ? "the owner" : "a manager"}`,
    });
}

/** Someone's new roles and teams: real ones, at least one, and nothing only the owner can give. */
export function checkGiven(
  host: StaffHost,
  p: Principal,
  roles: readonly string[],
  teams: readonly string[],
  name: string,
): void {
  if (!roles.length && !teams.length)
    throw new ContentFlurryError("CF-AUTH003", {
      name,
      reason: "they need at least one role or team",
    });
  for (const role of roles) checkRole(host, p, role, name);
  for (const g of teams) {
    if (!host.db.teams.find({ id: g }).any())
      throw new ContentFlurryError("CF-DOC001", { what: "team", id: g });
    for (const role of host.roleAssignments.by(g))
      if (role === "manager") checkRole(host, p, role, name);
  }
}

/** Refuse a role that `p` can't give. `name` is who would get it. */
export function checkRole(host: StaffHost, p: Principal, role: string, name: string): void {
  const more = host.roles.more(p, host.roles.opened(role));
  if (more)
    throw new ContentFlurryError("CF-AUTH003", {
      name,
      reason: `the role ${more.replace(/^it /, "")}`,
    });
  const known = role !== "owner" && host.roles.exists(role);
  if (!known || (role === "manager" && !isOwner(p)))
    throw new ContentFlurryError("CF-AUTH003", {
      name,
      reason: known
        ? "only the owner can make someone a manager"
        : "that isn't a role people can be given",
    });
}

/** When access ends, as it's saved, or an error when that has passed. */
export function endDate(
  host: StaffHost,
  date: Date | null | undefined,
  name: string,
): string | null {
  if (!date) return null;
  if (!(date.getTime() > host.clock().getTime()))
    throw new ContentFlurryError("CF-AUTH003", {
      name,
      reason: "the end date has to be today or later",
    });
  return date.toISOString();
}
