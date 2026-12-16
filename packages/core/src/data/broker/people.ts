import { isOwner, type Principal } from "../../access/principal.ts";
import { covers, listed, problem, reserved, type Sentence, type Verb } from "../../access/role.ts";
import { fixedRoles, isFixed } from "../../access/starting-roles.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { empty, filled, over } from "../../query/compare.ts";
import { keyIdPrefix } from "../api-keys.ts";
import { dropViews, endKeys, keysMadeBy } from "../erase.ts";
import { Accounts } from "./accounts.ts";
import { fixedFirst, owns, uuidv7 } from "./helpers.ts";
import type {
  AccessCheck,
  AccessSummary,
  Group,
  Person,
  ReviewedPerson,
  SavedRole,
  SavedView,
} from "./types.ts";

/** For one list and one person, so the row above it stays readable. */
const mostViews = 20;

/** A sentence for the activity log. It names the fields compared, never the values, which can be private. */
function summary(s: Sentence): string {
  const when = Object.keys(s.where ?? {});
  return [
    `${listed(s.can).join(", ")} ${listed(s.on).join(", ")}`,
    s.whose && `(${s.whose})`,
    when.length && `by ${when.join(" and ")}`,
    s.fields && `only ${s.fields.join(", ")}`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Roles, groups and what they add up to, for people and for one item. */
export abstract class People extends Accounts {
  /** What a key with these choices could do, to look at before it's made. */
  apiKeySummary(
    p: Principal,
    choice: { roles: readonly string[]; publish?: boolean },
  ): AccessSummary {
    const all = this.accessSummary(p, choice);
    // It never deletes, publishes only if that's chosen, and can't confirm with a passkey.
    const opens = (verb: Verb, on: string) =>
      verb !== "delete" && (verb !== "publish" || (choice.publish && !this.isSensitive(verb, on)));
    return {
      ...all,
      sentences: all.sentences.flatMap(({ role, sentence }) => {
        const same = Map.groupBy(listed(sentence.on), (on) =>
          listed(sentence.can)
            .filter((verb) => opens(verb, on))
            .join(" "),
        );
        same.delete("");
        return [...same].map(([can, on]) => ({
          role,
          sentence: { ...sentence, can: can.split(" ") as Verb[], on },
        }));
      }),
    };
  }

  /** Every role, with who holds each: the Owner and Manager, then the site's own by name. */
  roles(p: Principal): SavedRole[] {
    this.allow(p, { can: "manage", on: "people", to: "see the site's roles" });
    const rows = this.db.ask<{ role: string; people: number; groups: number }>(
      `SELECT h.role, count(DISTINCT p.id) AS people, count(DISTINCT g.id) AS "groups" FROM role_holders h
         LEFT JOIN "groups" g ON g.id = h.holder LEFT JOIN group_members m ON m.group_id = h.holder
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
        .only("id", "name", "description", "sentences")
        .all()
        .map((r) => ({ ...r, fixed: false })),
    ].map((r) => ({
      ...r,
      ...(holders.get(r.id) ?? { people: 0, groups: 0 }),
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
      sentences: readonly Sentence[];
    },
  ): string {
    this.allow(p, { can: "manage", on: "people", to: "make or change roles", confirm: true });
    const name = input.name.trim().slice(0, 60);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-AUTH004", { name: name || "(unnamed)", reason });
    if (!name) throw stop("it needs a name");
    if (input.id && isFixed(input.id)) throw stop("this role always opens everything");
    const wrong = input.sentences.map((s) => problem(s, this.types)).find(Boolean);
    if (wrong) throw stop(wrong);
    if (input.sentences.length > 100) throw stop("it has more than 100 lines");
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
    role: { id: string; name: string; description?: string; sentences: readonly Sentence[] },
    isNew = false,
  ): void {
    const { id, name, sentences } = role;
    const description = (role.description ?? "").trim().slice(0, 200);
    const at = this.now();
    const said = { name, description, sentences: [...sentences], updatedAt: at };
    if (isNew) this.db.roles.add({ id, ...said, createdAt: at });
    else this.db.roles.find({ id }).set(said);
    this.audit(
      p,
      isNew ? "role.create" : "role.update",
      id,
      `${isNew ? "Made" : "Changed"} the role ${name}: ${sentences.map(summary).join("; ") || "nothing yet"}`,
    );
  }

  /** The kinds of content no role opens, so only the Owner and Managers work with them. */
  unopened(p: Principal): string[] {
    const named = new Set(this.roles(p).flatMap((r) => r.sentences.flatMap((s) => listed(s.on))));
    return this.roleTypes().filter((type) => !named.has(type));
  }

  /** Let everyone who works with one kind of content do the same with another. */
  openLike(p: Principal, type: string, like: string): void {
    this.allow(p, { can: "manage", on: "people", to: "make or change roles", confirm: true });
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
        const sentences = role.sentences.map((s) =>
          listed(s.on).includes(like) && !listed(s.on).includes(type) && !s.where && !s.fields
            ? { ...s, on: [...listed(s.on), type] }
            : s,
        );
        if (sentences.some((s, i) => s !== role.sentences[i]))
          this.writeRole(p, { ...role, sentences });
      }
    });
  }

  /** Delete a role nobody holds. */
  deleteRole(p: Principal, id: string): void {
    this.allow(p, { can: "manage", on: "people", to: "delete roles", confirm: true });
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
    this.change(() => {
      this.db.roles.find({ id }).remove();
      this.audit(p, "role.delete", id, `Deleted the role ${role.name}`);
    });
  }

  // Tokens are random and only their SHA-256 is stored, so a copy of the database (or a backup)
  // can't be used to sign in.

  /** Everyone who can sign in to the admin, with their sessions. Needs to manage people. */
  people(p: Principal): Person[] {
    this.allow(p, { can: "manage", on: "people", to: "see who can sign in" });
    const rows = this.db.principals
      .find({ kind: "user", removedAt: empty })
      .oldest("createdAt")
      .all();
    const sessions = this.db.sessions
      .find({ expiresAt: over(this.now()) })
      .newest("lastSeenAt")
      .all();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      held: this.rolesOf(r.id),
      roles: this.rolesHeldBy(r.id),
      groups: this.groupsOf(r.id),
      createdAt: r.createdAt,
      endsAt: r.endsAt,
      stopped: this.stopped(r),
      sessions: sessions
        .filter((s) => s.principalId === r.id)
        .map((s) => ({ startedAt: s.createdAt, lastSeenAt: s.lastSeenAt, device: s.device })),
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
          this.db.sessions.find({ principalId }).newest("lastSeenAt").first()?.lastSeenAt,
          this.db.passkeys.find({ principalId, lastUsedAt: filled }).newest("lastUsedAt").first()
            ?.lastUsedAt,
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
    this.allow(p, { can: "manage", on: "people", to: "review who has access" });
    this.audit(p, "access.review", "", "Reviewed who has access");
  }

  /** The site's groups, with their roles and who's in them. */
  groups(p: Principal): Group[] {
    this.allow(p, { can: "manage", on: "people", to: "see the site's groups" });
    const rows = this.db.groups.oldest("name").all();
    return rows.map((g) => ({
      ...g,
      roles: this.rolesHeldBy(g.id),
      members: this.db.ask<{ id: string; name: string }>(
        "SELECT p.id, p.name FROM group_members m JOIN principals p ON p.id = m.principal_id WHERE m.group_id = ? ORDER BY p.name",
        g.id,
      ),
    }));
  }

  /** Only the owner decides who is a manager, so a group that has that role is the owner's to change. */
  private guardGroup(p: Principal, roles: readonly string[], name: string): void {
    if (roles.includes("manager") && !isOwner(p))
      throw new ContentFlurryError("CF-AUTH010", {
        name,
        reason: "only the owner can change a group of managers",
      });
  }

  /** Make or change a group. Its members get its roles, on top of their own, at their next request. */
  saveGroup(
    p: Principal,
    input: {
      id?: string;
      name: string;
      description?: string;
      roles: readonly string[];
      members: readonly string[];
    },
  ): string {
    this.allow(p, { can: "manage", on: "people", to: "make or change groups", confirm: true });
    const name = input.name.trim().slice(0, 60);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-AUTH010", { name: name || "(unnamed)", reason });
    if (!name) throw stop("it needs a name");
    const before = input.id ? this.groups(p).find((g) => g.id === input.id) : undefined;
    if (input.id && !before)
      throw new ContentFlurryError("CF-DOC001", { what: "group", id: input.id });
    const id = input.id ?? `group:${uuidv7()}`;
    if (
      this.db.ask<object>(
        "SELECT 1 FROM groups WHERE lower(name) = lower(?) AND id != ?",
        name,
        id,
      )[0]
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
    const owner = joining.find((m) => m.roles.includes("owner"));
    if (owner) throw stop(`${owner.name} owns the site and can already do everything`);
    this.change(() => {
      const at = this.now();
      const said = {
        name,
        description: (input.description ?? "").trim().slice(0, 200),
        updatedAt: at,
      };
      if (before) this.db.groups.find({ id }).set(said);
      else this.db.groups.add({ id, ...said, createdAt: at });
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
    this.allow(p, { can: "manage", on: "people", to: "delete groups", confirm: true });
    const group = this.groups(p).find((g) => g.id === id);
    if (!group) throw new ContentFlurryError("CF-DOC001", { what: "group", id });
    this.guardGroup(p, group.roles, group.name);
    this.change(() => {
      this.holdRoles(id, []);
      this.db.groupMembers.find({ groupId: id }).remove();
      this.db.groups.find({ id }).remove();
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
    access: { roles: readonly string[]; groups?: readonly string[]; endsAt?: Date | null },
  ): void {
    this.allow(p, {
      can: "manage",
      on: "people",
      to: "change people's roles and groups",
      confirm: true,
    });
    const target = this.userRow(principalId);
    this.guardOwner(p, target, target.name);
    if (target.roles.includes("owner"))
      throw new ContentFlurryError("CF-AUTH003", {
        name: target.name,
        reason: "the owner can already do everything, and a site always needs one",
      });
    const now = this.groupsOf(principalId).map((g) => g.id);
    const roles = [...new Set(access.roles)];
    const groups = [...new Set(access.groups ?? now)];
    this.checkAccessChoice(p, roles, groups, target.name);
    const before = this.db.principals.find({ id: principalId }).first()?.endsAt ?? null;
    // A date that isn't changing may be in the past, so an ended account's roles can still be edited.
    const same =
      access.endsAt === undefined ||
      (access.endsAt?.getTime() ?? null) === (before ? Date.parse(before) : null);
    const ends = same ? before : this.endDate(access.endsAt, target.name);
    this.change(() => {
      this.db.principals.find({ id: principalId }).set({ endsAt: ends });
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
    if (paused) this.allow(p, { can: "manage", on: "people", to: action });
    else this.allow(p, { can: "manage", on: "people", to: action, confirm: true });
    const target = this.userRow(principalId);
    this.guardOwner(p, target, target.name);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-AUTH003", { name: target.name, reason });
    if (principalId === p.id) throw stop("you can't pause yourself");
    if (target.roles.includes("owner")) throw stop("a site always needs its owner");
    this.change(() => {
      this.db.principals.find({ id: principalId }).set({ pausedAt: paused ? this.now() : null });
      if (paused) this.db.sessions.find({ principalId }).remove();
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
    this.allow(p, { can: "manage", on: "people", to: "remove people", confirm: true });
    const target = this.userRow(principalId);
    this.guardOwner(p, target, target.name);
    if (principalId === p.id)
      throw new ContentFlurryError("CF-AUTH003", {
        name: target.name,
        reason: "you can't remove yourself",
      });
    this.change(() => {
      this.db.principals.find({ id: principalId }).set({ removedAt: this.now() });
      this.db.sessions.find({ principalId }).remove();
      this.db.passkeys.find({ principalId }).remove();
      endKeys(this.db, keysMadeBy(this.db, principalId), this.now());
      this.db.shares.find({ principalId }).remove();
      dropViews(this.db, principalId);
      this.db.roleHolders.find({ holder: principalId }).remove();
      this.db.groupMembers.find({ principalId }).remove();
      this.db.invites.find({ principalId, usedAt: empty }).set({ usedAt: this.now() });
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
    const manages = this.holds(p, "manage", "people");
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
      this.allow(p, { can: "manage", on: "people", to: "remove a view someone shared" });
    }
    this.db.savedViews.find({ id }).remove();
  }

  /** The people and agents whose access can be checked. */
  accessSubjects(
    p: Principal,
  ): { id: string; name: string; kind: "user" | "agent"; roles: string[] }[] {
    this.allow(p, { can: "manage", on: "people", to: "check what people can do" });
    const rows = this.db.ask<{ id: string; name: string; kind: "user" | "agent" }>(
      "SELECT id, name, kind FROM principals WHERE kind IN ('user', 'agent') AND removed_at IS NULL ORDER BY kind DESC, name",
    );
    return rows.map((r) => ({ ...r, roles: this.rolesOf(r.id) }));
  }

  /**
   * What someone, or anyone with a role or in a group, can do with an item. It asks the same question as the
   * action itself, so it can't disagree with what really happens, and it changes nothing.
   */
  checkAccess(
    p: Principal,
    who: { id: string } | { role: string } | { group: string },
    itemId: string,
  ): AccessCheck {
    this.allow(p, { can: "manage", on: "people", to: "check what people can do" });
    const subject = "id" in who ? this.accessSubjects(p).find((s) => s.id === who.id) : undefined;
    if ("id" in who && !subject)
      throw new ContentFlurryError("CF-DOC001", { what: "person", id: who.id });
    if ("role" in who && !this.roleExists(who.role))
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
    const checks = (["read", "see", "write", "publish", "delete"] as const).map((verb) => {
      const holds = this.holds(them, verb, row.type, row);
      const waiting = verb === "publish" && holds && this.othersWaiting(them, row) !== null;
      const allowed = holds && !waiting && (verb !== "read" || this.opens(them, row));
      const stoppedBy = allowed ? undefined : this.stoppedBy(them, verb, row.type, row);
      return {
        verb,
        allowed,
        sentences: (them.roles ?? []).flatMap((role) => {
          const mine = { ...them, ...this.withRoles([role]) };
          return this.sentencesAbout(mine, verb, row.type).map((sentence) => ({
            role,
            sentence,
            applies: this.sentencesFor(mine, verb, row).includes(sentence),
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
            ...(group ? { group: group.name } : {}),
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
      can: [
        ...checks,
        {
          verb: "share" as const,
          allowed: this.mayShare(them, row),
          sentences: [],
        },
      ],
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
   * What roles and groups add up to, so a choice can be looked at before it's saved.
   */
  accessSummary(
    p: Principal,
    choice: { roles: readonly string[]; groups?: readonly string[] },
  ): AccessSummary {
    this.allow(p, { can: "manage", on: "people", to: "check what people can do" });
    const fromGroups = this.groups(p).flatMap((g) =>
      choice.groups?.includes(g.id) ? g.roles : [],
    );
    const roles = fixedFirst([...new Set([...choice.roles, ...fromGroups])]);
    return {
      roles,
      everything: roles.some(isFixed),
      sentences: roles.flatMap((role) =>
        this.sentencesOf(role).map((sentence) => ({ role, sentence })),
      ),
    };
  }
}
