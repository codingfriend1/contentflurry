import { isOwner, type Principal } from "../../access/principal.ts";
import {
  all,
  type Can,
  covers,
  type Permission,
  problem,
  published,
  reserved,
  withTeam,
} from "../../access/role.ts";
import { fixedRoles, isFixed } from "../../access/starting-roles.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { keyIdPrefix } from "../api-keys.ts";
import { dropViews, endKeys, keysMadeBy } from "../erase.ts";
import { EmailSignIn } from "./email-sign-in.ts";
import { fixedFirst, owns, uuidv7 } from "./helpers.ts";
import type {
  AccessCheck,
  AccessSummary,
  Person,
  ReviewedPerson,
  SavedRole,
  SavedView,
  Team,
} from "./types.ts";

/** For one list and one person, so the row above it stays readable. */
const mostViews = 20;

/** A line for the activity log. It names the fields compared, never the values, which can be private. */
function summary({ can, tables, fields, whose, if: conditions }: Permission): string {
  const who =
    typeof whose === "string"
      ? whose
      : Object.entries(whose)
          .map(
            ([kind, names]) =>
              `${kind} ${typeof names === "string" ? names : names.$in.join(" or ")}`,
          )
          .join(" and ");
  return [
    `${can.join(", ")} ${tables.join(", ")}`,
    fields && `fields ${fields.join(", ")}`,
    `whose ${who}`,
    conditions !== true && `if ${Object.keys(conditions).join(" and ")}`,
  ]
    .filter(Boolean)
    .join("; ");
}

/** What teams can stand for: a short word, such as `team` or `sales region`. */
const kindPattern = /^[a-z][a-z0-9 _-]{0,29}$/;

/** Roles, teams and what they add up to, for people and for one item. */
export abstract class People extends EmailSignIn {
  /** What a key with these choices could do, to look at before it's made. */
  apiKeySummary(
    p: Principal,
    choice: { roles: readonly string[]; publish?: boolean },
  ): AccessSummary {
    const whole = this.accessSummary(p, choice);
    // It never deletes, publishes only if that's chosen, and can't confirm with a passkey.
    const left = (p: Permission, table: string): Permission | null => {
      const code = table === "themes" || table === "plugins";
      const publishes = choice.publish && !code && !this.isSensitive("publish", table);
      const fields = (p.fields ?? []).filter((name) => name !== published || publishes);
      const can = (p.can as readonly Can[]).filter(
        (word) =>
          word !== "delete" && word !== "share" && (word !== "write" || (fields.length && !code)),
      );
      return can.length ? { ...p, can, tables: [table], fields } : null;
    };
    return {
      ...whole,
      permissions: whole.permissions.flatMap(({ role, permission }) => {
        // The ones that stay the same together are still one permission.
        const same = new Map<string, Permission>();
        for (const table of permission.tables) {
          const next = left(permission, table);
          if (!next) continue;
          const key = JSON.stringify([next.can, next.fields]);
          const other = same.get(key);
          same.set(key, other ? { ...other, tables: [...other.tables, table] } : next);
        }
        return [...same.values()].map((one) => ({ role, permission: one }));
      }),
    };
  }

  /** Every role, with who holds each: the Owner and Manager, then the site's own by name. */
  roles(p: Principal): SavedRole[] {
    this.allow(p, { can: "see", table: "people", to: "see the site's roles" });
    const rows = this.db.ask<{ role: string; people: number; teams: number }>(
      `SELECT h.role, count(DISTINCT p.id) AS people, count(DISTINCT g.id) AS "teams" FROM role_holders h
         LEFT JOIN "teams" g ON g.id = h.holder LEFT JOIN team_members m ON m.team_id = h.holder
         LEFT JOIN principals p ON p.id = COALESCE(m.principal_id, h.holder) AND p.kind = 'user'
         GROUP BY h.role`,
    );
    const holders = new Map(rows.map(({ role, ...count }) => [role, count]));
    const agents = this.db.ask<{ role: string; id: string; name: string }>(
      "SELECT h.role, p.id, p.name FROM role_holders h JOIN principals p ON p.id = h.holder WHERE p.kind = 'agent' ORDER BY p.name",
    );
    return [
      ...Object.entries(fixedRoles).map(([id, role]) => ({ id, ...role, fixed: true })),
      ...this.db.roles
        .oldest("name")
        .only("id", "name", "description", "permissions")
        .all()
        .map((r) => ({ ...r, fixed: false })),
    ].map((r) => ({
      ...r,
      ...(holders.get(r.id) ?? { people: 0, teams: 0 }),
      agents: agents.filter((a) => a.role === r.id).map(({ id, name }) => ({ id, name })),
    }));
  }

  /**
   * Make or change a role. People, settings and backups stay with the Owner and Manager, so nobody
   * can give themselves more. People holding the role get the change at their next request.
   */
  saveRole(
    p: Principal,
    input: {
      id?: string;
      name: string;
      description?: string;
      permissions: readonly Permission[];
    },
  ): string {
    this.allow(p, { can: "write", table: "people", to: "make or change roles", confirm: true });
    const name = input.name.trim().slice(0, 60);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-AUTH004", { name: name || "(unnamed)", reason });
    if (!name) throw stop("it needs a name");
    if (input.id && isFixed(input.id)) throw stop("this role always opens everything");
    const before = this.roles(p).find((r) => r.id === input.id)?.permissions ?? [];
    const world = {
      types: this.types,
      teams: this.db.teams.only("kind", "name").all(),
      had: before.flatMap((s) => s.tables),
    };
    const wrong = input.permissions.map((s) => problem(s, world)).find(Boolean);
    if (wrong) throw stop(wrong);
    if (input.permissions.length > 100) throw stop("it has more than 100 permissions");
    const clash = this.roles(p).some(
      (r) => r.id !== input.id && r.name.toLowerCase() === name.toLowerCase(),
    );
    if (clash) throw stop("another role already has that name");
    const id = input.id ?? `role:${uuidv7()}`;
    if (input.id && !this.roleExists(input.id))
      throw new ContentFlurryError("CF-DOC001", { what: "role", id: input.id });
    this.change(() => this.writeRole(p, { ...input, id, name }, !input.id));
    return id;
  }

  private writeRole(
    p: Principal,
    role: { id: string; name: string; description?: string; permissions: readonly Permission[] },
    isNew = false,
  ): void {
    const { id, name, permissions } = role;
    const description = (role.description ?? "").trim().slice(0, 200);
    const at = this.now();
    const said = { name, description, permissions: [...permissions], updatedAt: at };
    if (isNew) this.db.roles.add({ id, ...said, createdAt: at });
    else this.db.roles.find({ id }).set(said);
    this.emitTags(["names"]);
    this.audit(
      p,
      isNew ? "role.create" : "role.update",
      id,
      `${isNew ? "Made" : "Changed"} the role ${name}: ${permissions.map(summary).join("; ") || "nothing yet"}`,
    );
  }

  /** The kinds of content no role opens, so only the Owner and Managers work with them. */
  unopened(p: Principal): string[] {
    const named = new Set(this.roles(p).flatMap((r) => r.permissions.flatMap((s) => s.tables)));
    return this.roleTypes().filter((type) => !named.has(type));
  }

  /** Let everyone who works with one kind of content do the same with another. */
  openLike(p: Principal, type: string, like: string): void {
    this.allow(p, { can: "write", table: "people", to: "make or change roles", confirm: true });
    this.typeDef(type);
    if ((reserved as readonly string[]).includes(type))
      throw new ContentFlurryError("CF-AUTH004", {
        name: type,
        reason: "only the Owner and Manager can have it",
      });
    this.change(() => {
      for (const role of this.roles(p)) {
        if (role.fixed) continue;
        // One about some fields or items of the other kind doesn't say anything about this one.
        const whole = (s: Permission) => s.if === true && (!s.fields || s.fields.includes(all));
        this.rewriteRole(p, role, (s) =>
          s.tables.includes(like) && !s.tables.includes(type) && whole(s)
            ? { ...s, tables: [...s.tables, type] }
            : s,
        );
      }
    });
  }

  /** Change a role's permissions one by one, or drop one (`null`). One that stays the same isn't saved. */
  private rewriteRole(
    p: Principal,
    role: SavedRole,
    change: (permission: Permission) => Permission | null,
  ): void {
    const next = role.permissions.map(change);
    if (next.some((s, i) => s !== role.permissions[i]))
      this.writeRole(p, { ...role, permissions: next.filter((s) => s !== null) });
  }

  /** Delete a role nobody holds. */
  removeRole(p: Principal, id: string): void {
    this.allow(p, { can: "write", table: "people", to: "delete roles", confirm: true });
    const role = this.roles(p).find((r) => r.id === id && !r.fixed);
    if (!role) throw new ContentFlurryError("CF-DOC001", { what: "role", id });
    const [agent] = role.agents;
    if (agent)
      throw new ContentFlurryError("CF-AUTH004", {
        name: role.name,
        reason: agent.id.startsWith(keyIdPrefix)
          ? `the key “${agent.name}” uses it; end that key on the Outside tools page first`
          : "Claude has it; give Claude another role on the Claude page first",
      });
    if (role.teams)
      throw new ContentFlurryError("CF-AUTH004", {
        name: role.name,
        reason: `${role.teams} ${role.teams === 1 ? "team has" : "teams have"} it; take it out of ${role.teams === 1 ? "that team" : "those teams"} first`,
      });
    if (role.people)
      throw new ContentFlurryError("CF-AUTH004", {
        name: role.name,
        reason: `${role.people} ${role.people === 1 ? "person has" : "people have"} it; give them another role first`,
      });
    this.change(() => {
      this.db.roles.find({ id }).remove();
      this.audit(p, "role.delete", id, `Deleted the role ${role.name}`);
    });
  }

  // Tokens are random and only their SHA-256 is stored, so a copy of the database (or a backup)
  // can't be used to sign in.

  /** Everyone who can sign in to the admin, with their sessions. Needs to manage people. */
  people(p: Principal): Person[] {
    this.allow(p, { can: "see", table: "people", to: "see who can sign in" });
    const rows = this.db.principals
      .find({ kind: "user", removedAt: { $exists: false } })
      .oldest("createdAt")
      .all();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      held: this.rolesOf(r.id),
      roles: this.rolesHeldBy(r.id),
      teams: this.teamsOf(r.id),
      createdAt: r.createdAt,
      endsAt: r.endsAt,
      stopped: this.stopped(r),
      sessions: this.signIns.devices(r.id),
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
    // No longer than the activity log goes back, or someone could look quiet only because it was cleared.
    const quietDays = Math.min(90, this.keepActivityDays);
    const since = new Date(Date.parse(this.now()) - quietDays * 86_400_000).toISOString();
    const last = this.db.auditLog.find({ action: "access.review" }).newest("at").first();
    return {
      people: people.map((person) => {
        const principalId = person.id;
        const at = [
          this.db.sessions.find({ personId: principalId }).newest("lastSeenAt").first()?.lastSeenAt,
          this.db.passkeys
            .find({ personId: principalId, lastUsedAt: { $exists: true } })
            .newest("lastUsedAt")
            .first()?.lastUsedAt,
          this.db.auditLog.find({ principalId }).newest("at").first()?.at,
        ].reduce<string | null>(
          (last, time) => (time && (!last || time > last) ? time : last),
          null,
        );
        return {
          ...person,
          lastActiveAt: at,
          quiet: person.createdAt < since && (at === null || at < since),
        };
      }),
      quietDays,
      last: last ? { at: last.at, by: last.principalId } : null,
    };
  }

  /** Note in the activity log that someone went through who has access. */
  recordAccessReview(p: Principal): void {
    this.allow(p, { can: "see", table: "people", to: "review who has access" });
    this.audit(p, "access.review", "", "Reviewed who has access");
  }

  /** The site's teams, with their roles and who's in them. */
  teams(p: Principal): Team[] {
    this.allow(p, { can: "see", table: "people", to: "see the site's teams" });
    const rows = this.db.teams.oldest("name").all();
    return rows.map((g) => ({
      ...g,
      roles: this.rolesHeldBy(g.id),
      members: this.db.ask<{ id: string; name: string }>(
        "SELECT p.id, p.name FROM team_members m JOIN principals p ON p.id = m.principal_id WHERE m.team_id = ? ORDER BY p.name",
        g.id,
      ),
    }));
  }

  /** Only the owner decides who is a manager, so a team that has that role is the owner's to change. */
  private guardTeam(p: Principal, roles: readonly string[], name: string): void {
    if (roles.includes("manager") && !isOwner(p))
      throw new ContentFlurryError("CF-AUTH010", {
        name,
        reason: "only the owner can change a team of managers",
      });
  }

  /** Make or change a team. Its members get its roles, on top of their own, at their next request. */
  saveTeam(
    p: Principal,
    input: {
      id?: string;
      /** What code calls a new one, such as `editors`. */
      named?: string;
      /** What it stands for. Roles can be about what its members made, such as `{ team: "Sales" }`. */
      kind?: string;
      name: string;
      description?: string;
      roles: readonly string[];
      members: readonly string[];
    },
  ): string {
    this.allow(p, { can: "write", table: "people", to: "make or change teams", confirm: true });
    const name = input.name.trim().slice(0, 60);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-AUTH010", { name: name || "(unnamed)", reason });
    if (!name) throw stop("it needs a name");
    const before = input.id ? this.teams(p).find((g) => g.id === input.id) : undefined;
    if (input.id && !before)
      throw new ContentFlurryError("CF-DOC001", { what: "team", id: input.id });
    const { named } = input;
    if (!before && named !== undefined) {
      if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(named))
        throw stop("its name in code has to be lowercase letters, digits and dashes");
      if (this.db.teams.find({ id: `team:${named}` }).any())
        throw stop(`another team is already called ${named} in code`);
    }
    const id = input.id ?? `team:${named ?? uuidv7()}`;
    if (
      this.db.ask<object>(
        "SELECT 1 FROM teams WHERE lower(name) = lower(?) AND id != ?",
        name,
        id,
      )[0]
    )
      throw stop("another team already has that name");
    const kind = input.kind?.trim().toLowerCase() ?? before?.kind ?? "team";
    if (!kindPattern.test(kind))
      throw stop("its kind has to be a short word, such as team or region");
    const naming = before ? this.rolesNaming(p, before) : [];
    if (before && kind !== before.kind && naming[0])
      throw stop(
        `the role ${naming[0].name} is about what this ${before.kind} made. Take it out of that role before you change its kind`,
      );
    const roles = [...new Set(input.roles)];
    this.guardTeam(p, [...roles, ...(before?.roles ?? [])], name);
    for (const role of roles) this.checkRole(p, role, name);
    const had = new Set(before?.members.map((m) => m.id));
    const members = new Set(input.members);
    const joining = [...members].filter((m) => !had.has(m)).map((m) => this.userRow(m));
    const leaving = [...had].filter((m) => !members.has(m)).map((m) => this.userRow(m));
    for (const person of [...joining, ...leaving]) this.guardOwner(p, person, person.name);
    const owner = joining.find((m) => m.roles.includes("owner"));
    if (owner) throw stop(`${owner.name} owns the site and can already do everything`);
    this.change(() => {
      const at = this.now();
      const said = {
        kind,
        name,
        description: (input.description ?? "").trim().slice(0, 200),
        updatedAt: at,
      };
      if (before) this.db.teams.find({ id }).set(said);
      else this.db.teams.add({ id, ...said, createdAt: at });
      this.holdRoles(id, roles);
      if (before && name !== before.name)
        for (const role of naming) this.rewriteRole(p, role, (s) => withTeam(s, before, name));
      this.audit(
        p,
        before ? "team.update" : "team.create",
        id,
        `${before ? "Changed" : "Made"} the team ${name}, with ${this.describeAccess(roles, [])}`,
      );
      // Logged on each person, so it shows in their history and goes when they're erased.
      for (const person of joining) {
        this.joinTeam(id, person.id);
        this.audit(
          p,
          "person.role",
          person.id,
          `Added ${person.name} to the team ${name}`,
          `Added someone to the team ${name}`,
        );
      }
      for (const person of leaving) {
        this.leaveTeam(id, person.id);
        this.audit(
          p,
          "person.role",
          person.id,
          `Took ${person.name} out of the team ${name}`,
          `Took someone out of the team ${name}`,
        );
      }
    });
    return id;
  }

  /** The roles with a permission about what the members of a team made. */
  rolesNaming(p: Principal, team: { kind: string; name: string }): SavedRole[] {
    return this.roles(p).filter((r) => r.permissions.some((s) => withTeam(s, team, null) !== s));
  }

  /**
   * Delete a team. Its members lose the roles it gave them, and keep their own. What roles opened
   * because its members made it closes.
   */
  removeTeam(p: Principal, id: string): void {
    this.allow(p, { can: "write", table: "people", to: "delete teams", confirm: true });
    const team = this.teams(p).find((g) => g.id === id);
    if (!team) throw new ContentFlurryError("CF-DOC001", { what: "team", id });
    this.guardTeam(p, team.roles, team.name);
    const naming = this.rolesNaming(p, team);
    this.change(() => {
      for (const role of naming) this.rewriteRole(p, role, (s) => withTeam(s, team, null));
      this.holdRoles(id, []);
      this.db.teamMembers.find({ teamId: id }).remove();
      this.emitTags(["names"]);
      this.db.teams.find({ id }).remove();
      this.audit(p, "team.delete", id, `Deleted the team ${team.name}`);
    });
  }

  /**
   * Give someone exactly these roles and, if `teams` is there, put them in exactly these teams.
   * What they can do is everything any of their roles allows, from either source.
   */
  setAccess(
    p: Principal,
    principalId: string,
    access: { roles: readonly string[]; teams?: readonly string[]; endsAt?: Date | null },
  ): void {
    this.allow(p, {
      can: "write",
      table: "people",
      to: "change people's roles and teams",
      confirm: true,
    });
    const target = this.userRow(principalId);
    this.guardOwner(p, target, target.name);
    if (target.roles.includes("owner"))
      throw new ContentFlurryError("CF-AUTH003", {
        name: target.name,
        reason: "the owner can already do everything, and a site always needs one",
      });
    const now = this.teamsOf(principalId).map((g) => g.id);
    const roles = [...new Set(access.roles)];
    const teams = [...new Set(access.teams ?? now)];
    this.checkAccessChoice(p, roles, teams, target.name);
    const before = this.db.principals.find({ id: principalId }).first()?.endsAt ?? null;
    // A date that isn't changing may be in the past, so an ended account's roles can still be edited.
    const same =
      access.endsAt === undefined ||
      (access.endsAt?.getTime() ?? null) === (before ? Date.parse(before) : null);
    const ends = same ? before : this.endDate(access.endsAt, target.name);
    this.change(() => {
      this.db.principals.find({ id: principalId }).set({ endsAt: ends });
      this.holdRoles(principalId, roles);
      for (const g of now) if (!teams.includes(g)) this.leaveTeam(g, principalId);
      for (const g of teams) if (!now.includes(g)) this.joinTeam(g, principalId);
      const as = `${this.describeAccess(roles, teams)}${ends ? `, until ${ends.slice(0, 10)}` : ""}`;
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
    if (paused) this.allow(p, { can: "write", table: "people", to: action });
    else this.allow(p, { can: "write", table: "people", to: action, confirm: true });
    const target = this.userRow(principalId);
    this.guardOwner(p, target, target.name);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-AUTH003", { name: target.name, reason });
    if (principalId === p.id) throw stop("you can't pause yourself");
    if (target.roles.includes("owner")) throw stop("a site always needs its owner");
    this.change(() => {
      this.db.principals.find({ id: principalId }).set({ pausedAt: paused ? this.now() : null });
      if (paused) this.signIns.endAll(principalId);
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
    this.allow(p, { can: "write", table: "people", to: "remove people", confirm: true });
    const target = this.userRow(principalId);
    this.guardOwner(p, target, target.name);
    if (principalId === p.id)
      throw new ContentFlurryError("CF-AUTH003", {
        name: target.name,
        reason: "you can't remove yourself",
      });
    this.change(() => {
      this.db.principals.find({ id: principalId }).set({ removedAt: this.now(), email: null });
      this.signIns.endAll(principalId);
      this.signIns.removePasskeys(principalId);
      endKeys(this.db, keysMadeBy(this.db, principalId), this.now());
      this.db.shares.find({ principalId }).remove();
      dropViews(this.db, principalId);
      this.db.roleHolders.find({ holder: principalId }).remove();
      this.db.teamMembers.find({ principalId }).remove();
      this.emitTags(["names"]);
      this.db.invites.find({ principalId, usedAt: { $exists: false } }).set({ usedAt: this.now() });
      this.audit(p, "person.remove", principalId, `Removed ${target.name}`, "Removed a person");
    });
  }

  // ---------- saved views ----------

  /** The views of a list that a person has: their own, then the ones shared with everyone. */
  savedViews(p: Principal, type: string): SavedView[] {
    if (p.kind !== "user") return [];
    const rows = this.db.ask<{
      id: string;
      principalId: string;
      name: string;
      query: string;
      shared: number;
    }>(
      "SELECT id, principal_id, name, query, shared FROM saved_views WHERE type = ? AND (principal_id = ? OR shared = 1) ORDER BY shared, id",
      type,
      p.id,
    );
    const manages = this.holds(p, "write", "people");
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      query: r.query,
      shared: r.shared === 1,
      mine: r.principalId === p.id || manages,
    }));
  }

  /** Keep a view. One of theirs with the same name is replaced. Opening it never shows more than the list itself would. */
  saveView(
    p: Principal,
    type: string,
    view: { name: string; query: string; shared: boolean },
  ): void {
    this.typeDef(type);
    this.allow(p, { can: "anyone", to: "save a view", person: true });
    this.requireDrafts(p, type);
    const name = view.name.replace(/\s+/g, " ").trim().slice(0, 60).trim();
    if (!name) throw new ContentFlurryError("CF-VIEW001");
    this.tx(() => {
      this.db.savedViews.find({ type, principalId: p.id, name }).remove();
      const n = this.db.savedViews.find({ type, principalId: p.id }).count();
      if (n >= mostViews) throw new ContentFlurryError("CF-VIEW002", { most: String(mostViews) });
      this.db.savedViews.add({
        id: uuidv7(),
        principalId: p.id,
        type,
        name,
        query: view.query.slice(0, 1000),
        shared: view.shared,
      });
    });
  }

  /** Your own, or a shared one if you manage people. One that's gone already is fine. */
  removeView(p: Principal, id: string): void {
    const row = this.db.savedViews.find({ id }).first();
    if (!row) return;
    if (row.principalId !== p.id) {
      // Someone else's own view isn't anyone's business.
      if (!row.shared) return;
      this.allow(p, { can: "write", table: "people", to: "remove a view someone shared" });
    }
    this.db.savedViews.find({ id }).remove();
  }

  /** The people and agents whose access can be checked. */
  accessSubjects(
    p: Principal,
  ): { id: string; name: string; kind: "user" | "agent"; roles: string[] }[] {
    this.allow(p, { can: "see", table: "people", to: "check what people can do" });
    const rows = this.db.ask<{ id: string; name: string; kind: "user" | "agent" }>(
      "SELECT id, name, kind FROM principals WHERE kind IN ('user', 'agent') AND removed_at IS NULL ORDER BY kind DESC, name",
    );
    return rows.map((r) => ({ ...r, roles: this.rolesOf(r.id) }));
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
    if ("role" in who && !this.roleExists(who.role))
      throw new ContentFlurryError("CF-DOC001", { what: "role", id: who.role });
    const team = "team" in who ? this.teams(p).find((g) => g.id === who.team) : undefined;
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
    const stopped = subject?.kind === "user" ? this.stoppedPerson(subject.id) : null;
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
    const fromTeams = this.teams(p).flatMap((g) => (choice.teams?.includes(g.id) ? g.roles : []));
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
