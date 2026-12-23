import type { ContentType } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { covers, type Fields, type Operation, type Permission } from "../../access/role.ts";
import { isFixed } from "../../access/starting-roles.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { keyIdPrefix } from "../api-keys.ts";
import { fixedFirst, owns } from "../broker/helpers.ts";
import type { AccessCheck, AccessSummary, Data, DocRow, Origin } from "../broker/types.ts";
import { stoppedPerson } from "./checks.ts";
import type { StaffHost } from "./host.ts";
import type { Teams } from "./teams.ts";

type Item = Origin & { type: string };

/**
 * What checking access needs from the broker: the same questions the actions themselves ask, so a
 * check can't disagree with what really happens.
 */
export interface AccessCheckHost extends StaffHost {
  teams: Teams;
  /** Every content type, with its fields. */
  types: Readonly<Record<string, ContentType>>;
  row(id: string): DocRow;
  /** The item's newest version. */
  headData(id: string): Data;
  withRoles(roles: readonly string[]): { roles: readonly string[]; permissions: Permission[] };
  permissionsOf(role: string): readonly Permission[];
  holds(p: Principal, op: Operation, on: string, doc?: Origin): boolean;
  mayShare(p: Principal, row: Item): boolean;
  othersWaiting(p: Principal, row: DocRow): string | null;
  opens(p: Principal, row: DocRow): boolean;
  stoppedBy(
    p: Principal,
    op: Operation,
    on: string,
    doc?: Origin,
  ): AccessCheck["can"][number]["stoppedBy"];
  permissionsAbout(p: Principal, op: Operation, type: string): Permission[];
  permissionsFor(p: Principal, op: Operation, item: Item): Permission[];
  fieldsOf(p: Principal, item: Item): { read: Fields; edit: Fields };
  isShared(documentId: string, principalId: string): boolean;
  isSensitive(op: Operation, on: string): boolean;
}

/** Looking at what someone, a role or a team can do, without changing anything. */
export class AccessChecks {
  private readonly host: AccessCheckHost;

  constructor(host: AccessCheckHost) {
    this.host = host;
  }

  /** The people and agents whose access can be checked. */
  subjects(p: Principal): { id: string; name: string; kind: "user" | "agent"; roles: string[] }[] {
    this.host.allow(p, { can: "see", table: "people", to: "check what people can do" });
    const rows = this.host.db.ask<{ id: string; name: string; kind: "user" | "agent" }>(
      "SELECT id, name, kind FROM principals WHERE kind IN ('user', 'agent') AND removed_at IS NULL ORDER BY kind DESC, name",
    );
    return rows.map((r) => ({ ...r, roles: this.host.roleAssignments.all(r.id) }));
  }

  /**
   * What someone, or anyone with a role or in a team, can do with an item. It asks the same question as the
   * action itself, so it can't disagree with what really happens, and it changes nothing.
   */
  check(
    p: Principal,
    who: { id: string } | { role: string } | { team: string },
    itemId: string,
  ): AccessCheck {
    const { host } = this;
    host.allow(p, { can: "see", table: "people", to: "check what people can do" });
    const subject = "id" in who ? this.subjects(p).find((s) => s.id === who.id) : undefined;
    if ("id" in who && !subject)
      throw new ContentFlurryError("CF-DOC001", { what: "person", id: who.id });
    if ("role" in who && !host.roles.exists(who.role))
      throw new ContentFlurryError("CF-DOC001", { what: "role", id: who.role });
    const team = "team" in who ? host.teams.get(p, who.team) : undefined;
    if ("team" in who && !team)
      throw new ContentFlurryError("CF-DOC001", { what: "team", id: who.team });
    // A role or team is checked as someone who holds it and hasn't made or been given this item.
    const them: Principal =
      "id" in who
        ? host.principal({ id: who.id, kind: "user", name: "" })
        : {
            id: "",
            kind: "user",
            name: "",
            ...host.withRoles("role" in who ? [who.role] : (team?.roles ?? [])),
          };
    const stopped = subject?.kind === "user" ? stoppedPerson(host, subject.id) : null;
    const row = host.row(itemId);
    const data = host.headData(itemId);
    const mine = owns(them, row);
    const shared = !mine && host.isShared(row.id, them.id);
    const checks = (["read", "see", "write", "publish", "delete", "share"] as const).map((verb) => {
      const holds =
        verb === "share" ? host.mayShare(them, row) : host.holds(them, verb, row.type, row);
      const waiting = verb === "publish" && holds && host.othersWaiting(them, row) !== null;
      const allowed = holds && !waiting && (verb !== "read" || host.opens(them, row));
      const stoppedBy = allowed ? undefined : host.stoppedBy(them, verb, row.type, row);
      return {
        verb,
        allowed,
        permissions: (them.roles ?? []).flatMap((role) => {
          const mine = { ...them, ...host.withRoles([role]) };
          return host.permissionsAbout(mine, verb, row.type).map((permission) => ({
            role,
            permission,
            applies: host.permissionsFor(mine, verb, row).includes(permission),
          }));
        }),
        ...(stoppedBy ? { stoppedBy } : {}),
        ...(waiting ? { othersWaiting: true } : {}),
        ...(host.isSensitive(verb, row.type) ? { asks: true } : {}),
      };
    });
    const can = (verb: string) => checks.some((c) => c.verb === verb && c.allowed);
    const opens = can("see") || (can("read") && row.publishedVersionId !== null);
    const access = host.fieldsOf(them, row);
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
          data[host.types[row.type]?.titleField ?? "title"] ?? data.name ?? row.slug ?? row.id,
        ),
        live: row.publishedVersionId !== null,
        madeBy: row.createdBy,
      },
      mine,
      shared,
      can: checks,
      fields: Object.keys(host.types[row.type]?.fields ?? {}).map((name) => ({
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

  /** What roles and teams add up to, so a choice can be looked at before it's saved. */
  summary(
    p: Principal,
    choice: { roles: readonly string[]; teams?: readonly string[] },
  ): AccessSummary {
    this.host.allow(p, { can: "see", table: "people", to: "check what people can do" });
    const fromTeams = this.host.teams
      .find(p)
      .flatMap((g) => (choice.teams?.includes(g.id) ? g.roles : []));
    const roles = fixedFirst([...new Set([...choice.roles, ...fromTeams])]);
    return {
      roles,
      everything: roles.some(isFixed),
      permissions: roles.flatMap((role) =>
        this.host.permissionsOf(role).map((permission) => ({ role, permission })),
      ),
    };
  }
}
