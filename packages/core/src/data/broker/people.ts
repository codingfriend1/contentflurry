import type { Principal } from "../../access/principal.ts";
import { type Can, covers, type Permission, published } from "../../access/role.ts";
import { isFixed } from "../../access/starting-roles.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { keyIdPrefix } from "../api-keys.ts";
import { dropViews, endKeys, keysMadeBy } from "../erase.ts";
import { Teams } from "../teams.ts";
import { EmailSignIn } from "./email-sign-in.ts";
import { fixedFirst, owns, uuidv7 } from "./helpers.ts";
import type { AccessCheck, AccessSummary, Person, ReviewedPerson, SavedView } from "./types.ts";

/** For one list and one person, so the row above it stays readable. */
const mostViews = 20;

/** Who works here, their teams, and what roles add up to, for people and for one item. */
export abstract class People extends EmailSignIn {
  /** Staff who hold the same roles. */
  readonly teams = new Teams({
    ...this.roleHost(),
    roles: this.roles,
    rolesOf: (team) => this.rolesHeldBy(team),
    hold: (team, roles) => this.holdRoles(team, roles),
    join: (team, person) => this.joinTeam(team, person),
    leave: (team, person) => this.leaveTeam(team, person),
    person: (id) => this.userRow(id),
    guard: (p, person) => this.guardOwner(p, person, person.name),
    mayGive: (p, role, name) => this.checkRole(p, role, name),
    inWords: (roles) => this.describeAccess(roles, []),
  });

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
