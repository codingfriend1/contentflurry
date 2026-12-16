import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { keyIdPrefix } from "../api-keys.ts";
import { dropViews, endKeys, keysMadeBy } from "../erase.ts";
import {
  builtInRoles,
  can,
  type Decision,
  isBuiltInRole,
  isCustomRolePermission,
  type Permission,
  type Principal,
  type Role,
} from "../permissions.ts";
import { covers, type RoleRule, readRules, ruleAllows, ruleProblem } from "../role-rules.ts";
import { Accounts } from "./accounts.ts";
import { owns, uuidv7 } from "./helpers.ts";
import type {
  AccessCheck,
  AccessSummary,
  CustomRole,
  Group,
  Person,
  ReviewedPerson,
  SavedView,
} from "./types.ts";

/** For one list and one person, so the row above it stays readable. */
const mostViews = 20;

/** A rule for the activity log. It names the fields compared, never the values, which can be private. */
function ruleSummary(r: RoleRule): string {
  const list = (fields: "all" | string[]) =>
    fields === "all" ? "all fields" : fields.join(", ") || "none";
  const also = [r.publish && "publish", r.delete && "delete"].filter(Boolean).join(", ");
  const when = r.where.length
    ? `, when ${r.where.map((c) => `${c.field} ${c.op}`).join(" and ")}`
    : "";
  return `${r.type} (${r.reach}${when}), read ${list(r.read)}, edit ${list(r.edit)}${also ? `, ${also}` : ""}`;
}

/** Roles, groups and what they add up to, for people and for one item. */
export abstract class People extends Accounts {
  /** What a key with these choices could do, to look at before it's made. */
  apiKeySummary(
    p: Principal,
    choice: { roles: readonly Role[]; publish?: boolean },
  ): AccessSummary {
    const summary = this.accessSummary(p, { roles: choice.roles });
    const publishes = (type: string) =>
      Boolean(choice.publish) && !this.isSensitive(`content:publish:${type}`);
    return {
      ...summary,
      everything: false,
      also: summary.also.filter((x) => x === "media:write"),
      types: summary.types.map((t) => ({
        ...t,
        publish: publishes(t.type) ? t.publish : "none",
        delete: "none",
        rules: t.rules.map((r) => ({
          ...r,
          publish: r.publish && publishes(t.type),
          delete: false,
        })),
      })),
    };
  }

  /** The roles the owner made, with how many people hold each. */
  customRoles(p: Principal): CustomRole[] {
    this.require(p, "principals:manage", "see the site's roles");
    const rows = this.db
      .prepare(
        `SELECT r.id, r.name, r.description, r.permissions, r.rules,
          (SELECT count(DISTINCT COALESCE(m.principal_id, h.holder)) FROM role_holders h
             LEFT JOIN group_members m ON m.group_id = h.holder
             WHERE h.role = r.id AND (m.principal_id IS NOT NULL
               OR h.holder IN (SELECT id FROM principals WHERE kind = 'user'))) AS people,
          (SELECT count(*) FROM role_holders WHERE role = r.id AND holder LIKE 'group:%') AS groups
         FROM roles r ORDER BY r.name`,
      )
      .all() as {
      id: string;
      name: string;
      description: string;
      permissions: string;
      rules: string;
      people: number;
      groups: number;
    }[];
    return rows.map((r) => ({
      id: r.id as Role,
      name: r.name,
      description: r.description,
      permissions: JSON.parse(r.permissions) as Permission[],
      rules: readRules(r.rules),
      people: r.people,
      groups: r.groups,
    }));
  }

  /**
   * Make or change a role. Only content, image, redirect and raw HTML permissions are allowed, so a
   * role can never reach people, plugins, settings or backups. People holding it get the change at
   * their next request. `rules` open some items or fields of a type; leave them out to keep what
   * the role has.
   */
  saveRole(
    p: Principal,
    input: {
      id?: string;
      name: string;
      description?: string;
      permissions: readonly Permission[];
      rules?: readonly RoleRule[];
    },
  ): Role {
    this.requireConfirmed(p, "roles:manage", "make or change roles");
    const name = input.name.trim().slice(0, 60);
    if (!name)
      throw new ContentFlurryError("CF-AUTH004", { name: "(unnamed)", reason: "it needs a name" });
    const types = this.roleTypes();
    // Every role has these, so one can be read and saved back.
    const always = ["content:read:*", "media:read"];
    const bad = input.permissions.find(
      (perm) => !always.includes(perm) && !isCustomRolePermission(perm, types),
    );
    if (bad)
      throw new ContentFlurryError("CF-AUTH004", {
        name,
        reason: `${bad} isn't something a role can hold`,
      });
    const wrong = (input.rules ?? [])
      .map((rule) => ruleProblem(rule, this.types, types))
      .find(Boolean);
    if (wrong) throw new ContentFlurryError("CF-AUTH004", { name, reason: wrong });
    if ((input.rules?.length ?? 0) > 100)
      throw new ContentFlurryError("CF-AUTH004", { name, reason: "it has too many rules" });
    const permissions = [...new Set([...always, ...input.permissions])];
    const clash = this.db
      .prepare("SELECT id FROM roles WHERE lower(name) = lower(?) AND id != ?")
      .get(name, input.id ?? "");
    if (clash || (builtInRoles as readonly string[]).includes(name.toLowerCase()))
      throw new ContentFlurryError("CF-AUTH004", {
        name,
        reason: "another role already has that name",
      });
    const id = (input.id ?? `custom:${uuidv7()}`) as Role;
    if (input.id && !this.db.prepare("SELECT 1 FROM roles WHERE id = ?").get(input.id))
      throw new ContentFlurryError("CF-DOC001", { what: "role", id: input.id });
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO roles (id, name, description, permissions, rules, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, COALESCE(?5, '[]'), ?6, ?6)
           ON CONFLICT (id) DO UPDATE SET name = excluded.name, description = excluded.description,
             permissions = excluded.permissions, rules = COALESCE(?5, rules), updated_at = excluded.updated_at`,
        )
        .run(
          id,
          name,
          (input.description ?? "").trim().slice(0, 200),
          JSON.stringify(permissions),
          input.rules ? JSON.stringify(input.rules) : null,
          this.now(),
        );
      this.audit(
        p,
        input.id ? "role.update" : "role.create",
        id,
        `${input.id ? "Changed" : "Made"} the role ${name}: ${permissions.join(", ")}${input.rules?.length ? `; some: ${input.rules.map(ruleSummary).join("; ")}` : ""}`,
      );
    });
    return id;
  }

  /** Delete a role nobody holds. */
  deleteRole(p: Principal, id: string): void {
    this.requireConfirmed(p, "roles:manage", "delete roles");
    const role = this.customRoles(p).find((r) => r.id === id);
    if (!role) throw new ContentFlurryError("CF-DOC001", { what: "role", id });
    const agent = this.db
      .prepare(
        "SELECT p.id, p.name FROM role_holders h JOIN principals p ON p.id = h.holder WHERE h.role = ? AND p.kind = 'agent'",
      )
      .get(id) as { id: string; name: string } | undefined;
    if (agent)
      throw new ContentFlurryError("CF-AUTH004", {
        name: role.name,
        reason: agent.id.startsWith(keyIdPrefix)
          ? `the key “${agent.name}” uses it; end that key on the Outside tools page first`
          : "Claude is limited to it; change that on the Claude page first",
      });
    if (role.groups)
      throw new ContentFlurryError("CF-AUTH004", {
        name: role.name,
        reason: `${role.groups} ${role.groups === 1 ? "group has" : "groups have"} it; take it out of ${role.groups === 1 ? "that group" : "those groups"} first`,
      });
    if (role.people)
      throw new ContentFlurryError("CF-AUTH004", {
        name: role.name,
        reason: `${role.people} ${role.people === 1 ? "person has" : "people have"} it; give them another role first`,
      });
    this.tx(() => {
      this.db.prepare("DELETE FROM roles WHERE id = ?").run(id);
      this.audit(p, "role.delete", id, `Deleted the role ${role.name}`);
    });
  }

  // Tokens are random and only their SHA-256 is stored, so a copy of the database (or a backup)
  // can't be used to sign in.

  /** Everyone who can sign in to the admin, with their sessions. Needs `principals:manage`. */
  people(p: Principal): Person[] {
    this.require(p, "principals:manage", "see who can sign in");
    const rows = this.db
      .prepare(
        "SELECT id, name, created_at, paused_at, ends_at FROM principals WHERE kind = 'user' AND removed_at IS NULL ORDER BY created_at",
      )
      .all() as {
      id: string;
      name: string;
      created_at: string;
      paused_at: string | null;
      ends_at: string | null;
    }[];
    const sessions = this.db
      .prepare(
        "SELECT principal_id, created_at, last_seen_at, device FROM sessions WHERE expires_at > ? ORDER BY last_seen_at DESC",
      )
      .all(this.now()) as {
      principal_id: string;
      created_at: string;
      last_seen_at: string;
      device: string;
    }[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      role: this.rolesOf(r.id)[0] ?? null,
      roles: this.rolesHeldBy(r.id),
      groups: this.groupsOf(r.id),
      createdAt: r.created_at,
      endsAt: r.ends_at,
      stopped: this.stopped(r),
      sessions: sessions
        .filter((s) => s.principal_id === r.id)
        .map((s) => ({ startedAt: s.created_at, lastSeenAt: s.last_seen_at, device: s.device })),
    }));
  }

  /**
   * Everyone with access, and when the site last saw them, for checking who still needs it. It reads
   * what's kept anyway (sign-ins, passkeys and the activity log), so nothing new is stored.
   */
  accessReview(p: Principal): {
    people: ReviewedPerson[];
    quietDays: number;
    last: { at: string; by: string } | null;
  } {
    const people = this.people(p);
    const seen = this.db.prepare(
      `SELECT max(at) AS at FROM (
         SELECT max(last_seen_at) AS at FROM sessions WHERE principal_id = ?1
         UNION ALL SELECT max(last_used_at) FROM passkeys WHERE principal_id = ?1
         UNION ALL SELECT max(at) FROM audit_log WHERE principal_id = ?1)`,
    );
    // No longer than the activity log goes back, or someone could look quiet only because it was cleared.
    const quietDays = Math.min(90, this.keepActivityDays);
    const since = new Date(Date.parse(this.now()) - quietDays * 86_400_000).toISOString();
    const last = this.db
      .prepare(
        "SELECT at, principal_id FROM audit_log WHERE action = 'access.review' ORDER BY at DESC LIMIT 1",
      )
      .get() as { at: string; principal_id: string } | undefined;
    return {
      people: people.map((person) => {
        const { at } = seen.get(person.id) as { at: string | null };
        return {
          ...person,
          lastActiveAt: at,
          quiet: person.createdAt < since && (at === null || at < since),
        };
      }),
      quietDays,
      last: last ? { at: last.at, by: last.principal_id } : null,
    };
  }

  /** Note in the activity log that someone went through who has access. */
  recordAccessReview(p: Principal): void {
    this.require(p, "principals:manage", "review who has access");
    this.audit(p, "access.review", "", "Reviewed who has access");
  }

  /** The site's groups, with their roles and who's in them. */
  groups(p: Principal): Group[] {
    this.require(p, "principals:manage", "see the site's groups");
    const rows = this.db
      .prepare("SELECT id, name, description FROM groups ORDER BY name")
      .all() as {
      id: string;
      name: string;
      description: string;
    }[];
    return rows.map((g) => ({
      ...g,
      roles: this.rolesHeldBy(g.id),
      members: this.db
        .prepare(
          "SELECT p.id, p.name FROM group_members m JOIN principals p ON p.id = m.principal_id WHERE m.group_id = ? ORDER BY p.name",
        )
        .all(g.id) as { id: string; name: string }[],
    }));
  }

  /** Only the owner decides who is an admin, so a group that has that role is the owner's to change. */
  private guardGroup(p: Principal, roles: readonly Role[], name: string): void {
    if (roles.includes("admin") && p.role !== "owner")
      throw new ContentFlurryError("CF-AUTH010", {
        name,
        reason: "only the owner can change a group of admins",
      });
  }

  /** Make or change a group. Its members get its roles, on top of their own, at their next request. */
  saveGroup(
    p: Principal,
    input: {
      id?: string;
      name: string;
      description?: string;
      roles: readonly Role[];
      members: readonly string[];
    },
  ): string {
    this.requireConfirmed(p, "principals:manage", "make or change groups");
    const name = input.name.trim().slice(0, 60);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-AUTH010", { name: name || "(unnamed)", reason });
    if (!name) throw stop("it needs a name");
    const before = input.id ? this.groups(p).find((g) => g.id === input.id) : undefined;
    if (input.id && !before)
      throw new ContentFlurryError("CF-DOC001", { what: "group", id: input.id });
    const id = input.id ?? `group:${uuidv7()}`;
    if (
      this.db.prepare("SELECT 1 FROM groups WHERE lower(name) = lower(?) AND id != ?").get(name, id)
    )
      throw stop("another group already has that name");
    const roles = [...new Set(input.roles)];
    if (!roles.length) throw stop("it needs at least one role");
    this.guardGroup(p, [...roles, ...(before?.roles ?? [])], name);
    for (const role of roles) this.checkRole(p, role, name);
    const had = new Set(before?.members.map((m) => m.id));
    const members = new Set(input.members);
    const joining = [...members].filter((m) => !had.has(m)).map((m) => this.userRow(m));
    const leaving = [...had].filter((m) => !members.has(m)).map((m) => this.userRow(m));
    for (const person of [...joining, ...leaving]) this.guardOwner(p, person, person.name);
    const owner = joining.find((m) => m.role === "owner");
    if (owner) throw stop(`${owner.name} owns the site and can already do everything`);
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO groups (id, name, description, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)
           ON CONFLICT (id) DO UPDATE SET name = excluded.name, description = excluded.description, updated_at = excluded.updated_at`,
        )
        .run(id, name, (input.description ?? "").trim().slice(0, 200), this.now());
      this.holdRoles(id, roles);
      this.audit(
        p,
        before ? "group.update" : "group.create",
        id,
        `${before ? "Changed" : "Made"} the group ${name}, with ${this.describeAccess(roles, [])}`,
      );
      // Logged on each person, so it shows in their history and goes when they're erased.
      for (const person of joining) {
        this.joinGroup(id, person.id);
        this.audit(
          p,
          "person.role",
          person.id,
          `Added ${person.name} to the group ${name}`,
          `Added someone to the group ${name}`,
        );
      }
      for (const person of leaving) {
        this.leaveGroup(id, person.id);
        this.audit(
          p,
          "person.role",
          person.id,
          `Took ${person.name} out of the group ${name}`,
          `Took someone out of the group ${name}`,
        );
      }
    });
    return id;
  }

  /** Delete a group. Its members lose the roles it gave them, and keep their own. */
  deleteGroup(p: Principal, id: string): void {
    this.requireConfirmed(p, "principals:manage", "delete groups");
    const group = this.groups(p).find((g) => g.id === id);
    if (!group) throw new ContentFlurryError("CF-DOC001", { what: "group", id });
    this.guardGroup(p, group.roles, group.name);
    this.tx(() => {
      this.holdRoles(id, []);
      this.db.prepare("DELETE FROM group_members WHERE group_id = ?").run(id);
      this.db.prepare("DELETE FROM groups WHERE id = ?").run(id);
      this.audit(p, "group.delete", id, `Deleted the group ${group.name}`);
    });
  }

  /**
   * Give someone exactly these roles and, if `groups` is there, put them in exactly these groups.
   * What they can do is everything any of their roles allows, from either source.
   */
  setAccess(
    p: Principal,
    principalId: string,
    access: { roles: readonly Role[]; groups?: readonly string[]; endsAt?: Date | null },
  ): void {
    this.requireConfirmed(p, "principals:manage", "change people's roles and groups");
    const target = this.userRow(principalId);
    this.guardOwner(p, target, target.name);
    if (target.role === "owner")
      throw new ContentFlurryError("CF-AUTH003", {
        name: target.name,
        reason: "the owner can already do everything, and a site always needs one",
      });
    const now = this.groupsOf(principalId).map((g) => g.id);
    const roles = [...new Set(access.roles)];
    const groups = [...new Set(access.groups ?? now)];
    this.checkAccessChoice(p, roles, groups, target.name);
    const before = (
      this.db.prepare("SELECT ends_at FROM principals WHERE id = ?").get(principalId) as {
        ends_at: string | null;
      }
    ).ends_at;
    // A date that isn't changing may be in the past, so an ended account's roles can still be edited.
    const same =
      access.endsAt === undefined ||
      (access.endsAt?.getTime() ?? null) === (before ? Date.parse(before) : null);
    const ends = same ? before : this.endDate(access.endsAt, target.name);
    this.tx(() => {
      this.db.prepare("UPDATE principals SET ends_at = ? WHERE id = ?").run(ends, principalId);
      this.holdRoles(principalId, roles);
      for (const g of now) if (!groups.includes(g)) this.leaveGroup(g, principalId);
      for (const g of groups) if (!now.includes(g)) this.joinGroup(g, principalId);
      const as = `${this.describeAccess(roles, groups)}${ends ? `, until ${ends.slice(0, 10)}` : ""}`;
      this.audit(
        p,
        "person.role",
        principalId,
        `Gave ${target.name} this access: ${as}`,
        `Gave someone this access: ${as}`,
      );
    });
  }

  /**
   * Stop someone for now, or open their account again with the roles they had. Pausing signs them
   * out, so a stolen sign-in doesn't come back with them. Like other ways to stop trouble, pausing
   * doesn't ask for a passkey; opening again gives access, so it does.
   */
  pausePerson(p: Principal, principalId: string, paused: boolean): void {
    const action = paused ? "pause someone's access" : "open someone's access again";
    if (paused) this.require(p, "principals:manage", action);
    else this.requireConfirmed(p, "principals:manage", action);
    const target = this.userRow(principalId);
    this.guardOwner(p, target, target.name);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-AUTH003", { name: target.name, reason });
    if (principalId === p.id) throw stop("you can't pause yourself");
    if (target.role === "owner") throw stop("a site always needs its owner");
    this.tx(() => {
      this.db
        .prepare("UPDATE principals SET paused_at = ? WHERE id = ?")
        .run(paused ? this.now() : null, principalId);
      if (paused) this.db.prepare("DELETE FROM sessions WHERE principal_id = ?").run(principalId);
      this.audit(
        p,
        "person.pause",
        principalId,
        paused ? `Paused ${target.name}'s access` : `Opened ${target.name}'s access again`,
        paused ? "Paused someone's access" : "Opened someone's access again",
      );
    });
  }

  /** Remove someone: they're signed out everywhere and their links stop working. Their work stays. */
  removePerson(p: Principal, principalId: string): void {
    this.requireConfirmed(p, "principals:manage", "remove people");
    const target = this.userRow(principalId);
    this.guardOwner(p, target, target.name);
    if (principalId === p.id)
      throw new ContentFlurryError("CF-AUTH003", {
        name: target.name,
        reason: "you can't remove yourself",
      });
    this.tx(() => {
      this.db
        .prepare("UPDATE principals SET removed_at = ? WHERE id = ?")
        .run(this.now(), principalId);
      this.db.prepare("DELETE FROM sessions WHERE principal_id = ?").run(principalId);
      this.db.prepare("DELETE FROM passkeys WHERE principal_id = ?").run(principalId);
      endKeys(this.db, keysMadeBy(this.db, principalId), this.now());
      this.db.prepare("DELETE FROM shares WHERE principal_id = ?").run(principalId);
      dropViews(this.db, principalId);
      this.db.prepare("DELETE FROM role_holders WHERE holder = ?").run(principalId);
      this.db.prepare("DELETE FROM group_members WHERE principal_id = ?").run(principalId);
      this.db
        .prepare("UPDATE invites SET used_at = ? WHERE principal_id = ? AND used_at IS NULL")
        .run(this.now(), principalId);
      this.audit(p, "person.remove", principalId, `Removed ${target.name}`, "Removed a person");
    });
  }

  // ---------- saved views ----------

  /** The views of a list that a person has: their own, then the ones shared with everyone. */
  savedViews(p: Principal, type: string): SavedView[] {
    if (p.kind !== "user") return [];
    const rows = this.db
      .prepare(
        "SELECT id, principal_id, name, query, shared FROM saved_views WHERE type = ? AND (principal_id = ? OR shared = 1) ORDER BY shared, id",
      )
      .all(type, p.id) as {
      id: string;
      principal_id: string;
      name: string;
      query: string;
      shared: number;
    }[];
    const manages = this.holds(p, "principals:manage");
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      query: r.query,
      shared: r.shared === 1,
      mine: r.principal_id === p.id || manages,
    }));
  }

  /** Keep a view. One of theirs with the same name is replaced. Opening it never shows more than the list itself would. */
  saveView(
    p: Principal,
    type: string,
    view: { name: string; query: string; shared: boolean },
  ): void {
    this.typeDef(type);
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: "save a view",
        permission: "a person's account",
      });
    this.require(p, `content:read:${type}`, `read ${type}`);
    const name = view.name.replace(/\s+/g, " ").trim().slice(0, 60).trim();
    if (!name) throw new ContentFlurryError("CF-VIEW001");
    this.tx(() => {
      this.db
        .prepare("DELETE FROM saved_views WHERE type = ? AND principal_id = ? AND name = ?")
        .run(type, p.id, name);
      const { n } = this.db
        .prepare("SELECT count(*) AS n FROM saved_views WHERE type = ? AND principal_id = ?")
        .get(type, p.id) as { n: number };
      if (n >= mostViews) throw new ContentFlurryError("CF-VIEW002", { most: String(mostViews) });
      this.db
        .prepare(
          "INSERT INTO saved_views (id, principal_id, type, name, query, shared) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(uuidv7(), p.id, type, name, view.query.slice(0, 1000), Number(view.shared));
    });
  }

  /** Your own, or a shared one if you manage people. One that's gone already is fine. */
  removeView(p: Principal, id: string): void {
    const row = this.db
      .prepare("SELECT principal_id, shared FROM saved_views WHERE id = ?")
      .get(id) as { principal_id: string; shared: number } | undefined;
    if (!row) return;
    if (row.principal_id !== p.id) {
      // Someone else's own view isn't anyone's business.
      if (!row.shared) return;
      this.require(p, "principals:manage", "remove a view someone shared");
    }
    this.db.prepare("DELETE FROM saved_views WHERE id = ?").run(id);
  }

  /** The people and agents whose access can be checked. */
  accessSubjects(
    p: Principal,
  ): { id: string; name: string; kind: "user" | "agent"; roles: Role[] }[] {
    this.require(p, "principals:manage", "check what people can do");
    const rows = this.db
      .prepare(
        "SELECT id, name, kind FROM principals WHERE kind IN ('user', 'agent') AND removed_at IS NULL ORDER BY kind DESC, name",
      )
      .all() as { id: string; name: string; kind: "user" | "agent" }[];
    return rows.map((r) => ({ ...r, roles: r.kind === "user" ? this.rolesOf(r.id) : [] }));
  }

  /**
   * What someone, or anyone with a role or in a group, can do with an item. It asks the same question as the
   * action itself, so it can't disagree with what really happens, and it changes nothing.
   */
  checkAccess(
    p: Principal,
    who: { id: string } | { role: Role } | { group: string },
    itemId: string,
  ): AccessCheck {
    this.require(p, "principals:manage", "check what people can do");
    const subject = "id" in who ? this.accessSubjects(p).find((s) => s.id === who.id) : undefined;
    if ("id" in who && !subject)
      throw new ContentFlurryError("CF-DOC001", { what: "person", id: who.id });
    if (
      "role" in who &&
      !isBuiltInRole(who.role) &&
      !this.customRoles(p).some((r) => r.id === who.role)
    )
      throw new ContentFlurryError("CF-DOC001", { what: "role", id: who.role });
    const group = "group" in who ? this.groups(p).find((g) => g.id === who.group) : undefined;
    if ("group" in who && !group)
      throw new ContentFlurryError("CF-DOC001", { what: "group", id: who.group });
    // A role or group is checked as someone who holds it and hasn't made or been given this item.
    const them: Principal =
      "id" in who
        ? this.principal({ id: who.id, kind: "user", name: "" })
        : {
            id: "",
            kind: "user",
            name: "",
            ...this.withRoles("role" in who ? [who.role] : (group?.roles ?? [])),
          };
    const stopped = subject?.kind === "user" ? this.stoppedPerson(subject.id) : null;
    const row = this.row(itemId);
    const doc = this.load(itemId, "head");
    const mine = owns(them, row);
    const shared = !mine && this.isShared(row.id, them.id);
    const privateForAgent = them.kind === "agent" && this.privateTypes.has(row.type);
    const checks = (["read", "readDrafts", "write", "publish", "delete"] as const).map((verb) => {
      const permission = `content:${verb}:${row.type}`;
      const waiting =
        verb === "publish" &&
        this.holds(them, permission, row) &&
        this.othersWaiting(them, row) !== null;
      const allowed =
        this.holds(them, permission, row) && !waiting && (verb !== "read" || this.opens(them, row));
      const applying = new Set(this.rulesFor(them, row));
      const rules = this.typeRules(them, row.type)
        .filter((r) => verb !== "read" && ruleAllows(r, verb))
        .map((rule) => ({ rule, applies: applying.has(rule) }));
      const roles = them.roles ?? [];
      const from =
        allowed && roles.length > 1
          ? roles.filter((r) =>
              this.holds(
                { id: them.id, kind: them.kind, name: them.name, ...this.withRoles([r]) },
                permission,
                row,
              ),
            )
          : [];
      const limit = allowed ? undefined : this.limitOn(them, permission, row);
      return {
        verb,
        allowed,
        rules,
        ...(limit ? { limit } : {}),
        ...(from.length ? { from } : {}),
        ...(waiting ? { othersWaiting: true } : {}),
        ...(this.isSensitive(permission) ? { asks: true } : {}),
        reach: privateForAgent
          ? allowed
            ? "all"
            : "none"
          : this.decide(them, permission, mine, shared).reach,
      };
    });
    const write = checks[2] as Decision;
    const opens = checks.some(
      (check) =>
        check.allowed &&
        (check.verb === "readDrafts" || (check.verb === "read" && row.published_version_id)),
    );
    const access = this.fieldsOf(them, row);
    const edits = write.allowed ? access.edit : [];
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
            ...(group ? { group: group.name } : {}),
          },
      item: {
        id: row.id,
        type: row.type,
        name: String(
          doc.data[this.types[row.type]?.title ?? "title"] ?? doc.data.name ?? row.slug ?? row.id,
        ),
        live: row.published_version_id !== null,
        madeBy: row.created_by,
      },
      mine,
      shared,
      can: [
        ...checks,
        {
          verb: "share" as const,
          allowed: this.mayShare(them, row),
          reach: write.reach,
          rules: [],
        },
      ],
      fields: Object.keys(this.types[row.type]?.fields ?? {}).map((name) => ({
        name,
        access:
          !opens && !write.allowed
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
   * What roles and groups add up to for each kind of content, so a choice can be looked at before it's
   * saved. It asks the same question as the action itself and changes nothing.
   */
  accessSummary(
    p: Principal,
    choice: { roles: readonly Role[]; groups?: readonly string[] },
  ): AccessSummary {
    this.require(p, "principals:manage", "check what people can do");
    const fromGroups = this.groups(p).flatMap((g) =>
      choice.groups?.includes(g.id) ? g.roles : [],
    );
    const roles = [...new Set([...choice.roles, ...fromGroups])];
    const them: Principal = { id: "", kind: "user", name: "", ...this.withRoles(roles) };
    const reach = (verb: string, type: string) =>
      this.decide(them, `content:${verb}:${type}`).reach;
    return {
      roles,
      everything: can(them, "principals:manage"),
      types: this.roleTypes().map((type) => ({
        type,
        readDrafts: reach("readDrafts", type),
        write: reach("write", type),
        publish: reach("publish", type),
        delete: reach("delete", type),
        rules: this.typeRules(them, type),
      })),
      also: ["media:write", "redirects:write", "content:rawHtml", "members:manage"].filter((perm) =>
        can(them, perm),
      ),
    };
  }
}
