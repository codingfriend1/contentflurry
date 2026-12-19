import { builtInTypes, startingData, type TypeDef } from "@contentflurry/schema";
import type { Action } from "../../access/action.ts";
import { confirmMinutes, type Principal } from "../../access/principal.ts";
import {
  type Ask,
  about,
  covers,
  type Facts,
  type Fields,
  fieldsIn,
  may,
  opening,
  type Permission,
  published,
  reserved,
  within,
} from "../../access/role.ts";
import { fixedRoles, isFixed } from "../../access/starting-roles.ts";
import { SignIns } from "../../accounts/sign-ins.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { keyIdPrefix } from "../api-keys.ts";
import { fixedFirst, listed, originOf } from "./helpers.ts";
import { Store } from "./store.ts";
import {
  type Audience,
  audiences,
  type Data,
  type Doc,
  type DocRow,
  type FieldAccess,
  type Origin,
} from "./types.ts";

/** Says which fields decide what a role covers, so someone knows what to fill in. */
function conditionFields(permissions: readonly Permission[], def: TypeDef | undefined): string {
  const names = [
    ...new Set(permissions.flatMap((s) => Object.keys(s.if)).filter((f) => f !== published)),
  ].map((f) => `“${def?.fields[f]?.label ?? f}”`);
  return names.length ? ` (check ${names.join(" and ")})` : "";
}

/** What both lists open. */
const inBoth = (a: Fields, b: Fields): Fields =>
  a === "all" ? b : b === "all" ? a : a.filter((field) => b.includes(field));

/** Who may do what. Every public method of the broker asks here first (invariant 2). */
export abstract class Access extends Store {
  /** How the people who run the site sign in. */
  protected readonly signIns = new SignIns({
    sessions: this.db.sessions,
    passkeys: this.db.passkeys,
    now: () => this.now(),
    confirmMinutes,
  });

  /** Load a stored principal with its roles, creating it on first use. */
  principal(defaults: Principal): Principal {
    const { id } = defaults;
    const row = this.db.principals.find({ id }).first();
    if (!row) {
      this.db.principals.add({
        id,
        kind: defaults.kind,
        name: defaults.name,
        createdAt: this.now(),
        opensAdmin: defaults.kind === "agent" && !id.startsWith(keyIdPrefix),
      });
      const roles = defaults.roles ?? (defaults.kind === "agent" ? ["claude"] : []);
      this.holdRoles(id, roles);
      return this.principal(defaults);
    }
    const base = { id, kind: row.kind, name: row.name };
    // Someone who was removed keeps their name (for the activity log) and nothing else.
    const nothing = { ...base, roles: [], permissions: [], paused: true };
    if (row.removedAt) return nothing;
    if (row.kind === "agent") {
      // A key always works for whoever made it. That's looked up here, whatever the caller says, so
      // nothing can use one without staying within its maker's access.
      const key = id.startsWith(keyIdPrefix) ? this.keyRow(id) : undefined;
      if (id.startsWith(keyIdPrefix) && (!key || key.expiresAt <= this.now())) return nothing;
      const worksFor = key ? key.madeBy : defaults.for?.id;
      return {
        ...base,
        ...this.withRoles(this.rolesHeldBy(id)),
        paused: row.pausedAt !== null,
        ...(key && !key.publishes ? { draftsOnly: true } : {}),
        ...(worksFor
          ? { for: { id: worksFor }, within: [this.knownPerson(worksFor)] }
          : { within: [] }),
      };
    }
    if (row.kind !== "user") return { ...defaults, ...base };
    // Looked up each time, so it takes effect at once and nothing has to run when an end date comes.
    if (this.stopped(row)) return nothing;
    return { ...base, ...this.withRoles(this.rolesOf(id)) };
  }

  /** Whether someone's access is paused or has ended. Their roles stay, for when it's opened again. */
  protected stopped(row: {
    pausedAt: string | null;
    endsAt: string | null;
  }): "paused" | "ended" | null {
    if (row.pausedAt) return "paused";
    return row.endsAt && row.endsAt <= this.now() ? "ended" : null;
  }

  protected stoppedPerson(id: string): "paused" | "ended" | null {
    const row = this.db.principals.find({ id, kind: "user" }).first();
    return row ? this.stopped(row) : null;
  }

  /** Someone who already has an account. Anyone else can do nothing, and isn't added by being asked about. */
  protected knownPerson(id: string): Principal {
    const known = this.db.principals.find({ id, kind: "user" }).any();
    return known
      ? this.principal({ id, kind: "user", name: "" })
      : { id, kind: "user", name: "", roles: [], permissions: [] };
  }

  // ---------- keys for outside tools ----------

  private keyRow(id: string) {
    return this.db.apiKeys
      .find({ principalId: id })
      .only("madeBy", "expiresAt", "publishes")
      .first();
  }

  // ---------- webhooks ----------

  /** Whether whoever set a webhook up can still manage the site. Like a key, it doesn't outlast them. */
  protected makerManages(id: string): boolean {
    return !this.stoppedPerson(id) && this.holds(this.knownPerson(id), "write", "settings");
  }

  // ---------- roles ----------

  /** Every role someone holds, directly or through a team. */
  protected rolesOf(id: string): string[] {
    const rows = this.db.ask<{ role: string }>(
      `SELECT DISTINCT role FROM role_holders
         WHERE holder = ?1 OR holder IN (SELECT team_id FROM team_members WHERE principal_id = ?1)`,
      id,
    );
    return fixedFirst(rows.map((r) => r.role));
  }

  /** The roles given to one person, agent or team itself. */
  protected rolesHeldBy(holder: string): string[] {
    const rows = this.db.roleHolders.find({ holder }).all();
    return fixedFirst(rows.map((r) => r.role));
  }

  protected holdRoles(holder: string, roles: readonly string[]): void {
    this.db.roleHolders.find({ holder }).remove();
    for (const role of new Set(roles)) this.db.roleHolders.add({ holder, role });
    this.emitTags(["names"]);
  }

  /** What holding these roles adds up to. */
  protected withRoles(roles: readonly string[]): {
    roles: readonly string[];
    permissions: Permission[];
  } {
    return { roles, permissions: roles.flatMap((role) => this.permissionsOf(role)) };
  }

  /** A role that was deleted opens nothing, so nobody keeps access by accident. */
  protected permissionsOf(role: string): readonly Permission[] {
    if (isFixed(role)) return fixedRoles[role]?.permissions ?? [];
    const row = this.db.roles.find({ id: role }).first();
    return row?.permissions ?? [];
  }

  private who(p: Principal): { id: string; permissions: readonly Permission[] } {
    return { id: p.id, permissions: p.permissions ?? this.withRoles(p.roles ?? []).permissions };
  }

  /** The kinds of content a role can open: all of them, except the site's own settings. */
  roleTypes(): string[] {
    return Object.keys(this.types).filter((t) => !(reserved as readonly string[]).includes(t));
  }

  /** Whether what's live of this kind is for anyone to read: it has pages, or pages show it. */
  private isPublic(on: string): boolean {
    const def = this.types[on];
    return Boolean(def?.route || def?.shown) || Object.hasOwn(builtInTypes, on) || on === "images";
  }

  protected teamsOf(principalId: string): { id: string; name: string }[] {
    return this.db.ask<{ id: string; name: string }>(
      "SELECT g.id, g.name FROM teams g JOIN team_members m ON m.team_id = g.id WHERE m.principal_id = ? ORDER BY g.name",
      principalId,
    );
  }

  protected teamName(id: string): string {
    return this.db.teams.find({ id }).first()?.name ?? "";
  }

  protected joinTeam(team: string, principalId: string): void {
    this.db.teamMembers.addOnce({ teamId: team, principalId, addedAt: this.now() });
    this.emitTags(["names"]);
  }

  protected leaveTeam(team: string, principalId: string): void {
    this.db.teamMembers.find({ teamId: team, principalId }).remove();
    this.emitTags(["names"]);
  }

  private roleRow(id: string): { name: string; description: string } | null {
    if (isFixed(id)) return fixedRoles[id] ?? null;
    return this.db.roles.find({ id }).only("name", "description").first();
  }

  protected roleExists(id: string): boolean {
    return this.roleRow(id) !== null;
  }

  /** What a role is called. Names of roles aren't secret, so anyone's page can show them. */
  roleLabel(id: string): string {
    return this.roleRow(id)?.name ?? "a deleted role";
  }

  roleAbout(id: string): string {
    return this.roleRow(id)?.description ?? "";
  }

  protected describeAccess(roles: readonly string[], teams: readonly string[]): string {
    return (
      [
        ...fixedFirst(roles).map((r) => this.roleLabel(r)),
        ...teams.map((g) => `the team ${this.teamName(g)}`),
      ].join(", ") || "no role"
    );
  }

  /**
   * Whether this session proved who it is recently (it was just started, or the person confirmed
   * with a passkey or an email code). Adding or removing a passkey needs it, so a stolen cookie
   * alone can't take over an account.
   */
  sessionIsFresh(token: string): boolean {
    return this.signIns.find(token)?.fresh ?? false;
  }

  /** Whether the owner can sign in without a link. */
  ownerHasPasskey(): boolean {
    return Boolean(
      this.db.ask<object>(
        "SELECT 1 FROM passkeys k JOIN role_holders h ON h.holder = k.person_id WHERE h.role = 'owner'",
      )[0],
    );
  }

  /**
   * Whether an agent may open the admin signed in as the owner: only when it's the owner it works
   * for, and the owner lets it (the switch on Claude's page).
   */
  mayOpenAdmin(p: Principal): boolean {
    return (
      p.for !== undefined &&
      !p.paused &&
      this.db.principals.find({ id: p.id, opensAdmin: true }).any() &&
      this.rolesOf(p.for.id).includes("owner")
    );
  }

  /**
   * Whose live pages `p` can open. All of them for the people who work here and the AI agents that help
   * them, and members' pages for a signed-in member. Everything else (the public site, keys for outside
   * tools, plugins) has to be allowed to see drafts. Anything new is refused by default.
   */
  protected audiencesOf(p: Principal, type: string, doc?: Origin): readonly Audience[] {
    const worksHere = p.kind === "user" || (p.kind === "agent" && !p.id.startsWith(keyIdPrefix));
    if (worksHere || this.holds(p, "see", type, doc)) return audiences;
    return p.member ? ["everyone", "members"] : ["everyone"];
  }

  protected opens(p: Principal, row: DocRow): boolean {
    if (!this.audiencesOf(p, row.type, row).includes(row.audience)) return false;
    return (
      !row.forGroup || !this.byGroup(p, row.type, row) || Boolean(p.groups?.includes(row.forGroup))
    );
  }

  /** Whether a page kept for a group is only for members who are in it, for `p`: not for who works here. */
  private byGroup(p: Principal, type: string, doc?: Origin): boolean {
    return this.audiencesOf(p, type, doc).length < audiences.length;
  }

  /** SQL for the items `p` can open, as `opens` says, on a table called `as`. */
  protected seenSql(p: Principal, type: string, as = "d"): string {
    const at = as ? `${as}.` : "";
    const open = `${at}audience IN (${listed(this.audiencesOf(p, type))})`;
    const group = this.groupSql(p, type, as);
    return group ? `${open} AND ${group}` : open;
  }

  /** SQL for the items kept for groups `p` is in, on a table called `as`, or "" when groups don't limit them. */
  protected groupSql(p: Principal, type: string, as = "d"): string {
    if (!p.member || !this.byGroup(p, type)) return "";
    const at = as ? `${as}.` : "";
    const groups = (p.groups ?? []).map((g) => `'${g.replaceAll("'", "''")}'`).join(", ");
    return `(${at}for_group IS NULL${groups ? ` OR ${at}for_group IN (${groups})` : ""})`;
  }

  /** Whether `p` can see a field on every item they can open, so a list can show it or filter by it. */
  sees(p: Principal, type: string, field: string, live = false): boolean {
    if (field === this.titleOf(type) || field === "slug") return true;
    const sensitive = Boolean(this.types[type]?.fields[field]?.sensitive);
    return this.everyone(p).every((q) => {
      const some = about(this.who(q), "read", type);
      if (sensitive && !some.length) return false;
      const byName = this.byName(q, type, "see").includes(field);
      // Whatever opens some of the items, something else may open the field on all of those.
      return some.every((one) => {
        const when = live && one.if === true ? { [published]: true } : one.if;
        const look = { ...one, can: ["see"], tables: [type], fields: [field], if: when } as const;
        return this.who(q).permissions.some(
          (other) => within(look, other) && (!byName || other.fields?.includes(field)),
        );
      });
    });
  }

  /** The sensitive fields of a type. */
  protected sensitiveIn(type: string): string[] {
    const { fields = {} } = this.types[type] ?? {};
    return Object.keys(fields).filter((name) => fields[name]?.sensitive);
  }

  /**
   * The fields that a permission for `all` doesn't open to `p`, so it has to name them (D-228). A person
   * has what their role says. What the site does by itself may save them, and never shows them.
   */
  private byName(p: Principal, type: string, ask: "see" | "write"): string[] {
    const free = p.kind === "user" || (p.kind === "system" && ask === "write");
    return free ? [] : this.sensitiveIn(type);
  }

  private openTo(
    p: Principal,
    type: string,
    permissions: readonly Permission[],
    ask: "see" | "write",
  ): Fields {
    const every = Object.keys(this.types[type]?.fields ?? {});
    return fieldsIn(permissions, ask, { every, named: this.byName(p, type, ask) });
  }

  /** Whether that's every field but the sensitive ones, which is all that a page or a search shows. */
  protected opensAPage(read: Fields, type: string): boolean {
    const { fields = {} } = this.types[type] ?? {};
    return Object.keys(fields).every((name) => fields[name]?.sensitive || covers(read, name));
  }

  /** What an item says, without what's sensitive in it: all that a page, a theme or a search gets. */
  withoutSensitive(type: string, data: Data): Data {
    const apart = this.sensitiveIn(type);
    return apart.length
      ? Object.fromEntries(Object.entries(data).filter(([name]) => !apart.includes(name)))
      : data;
  }

  protected mayShare(p: Principal, row: Origin & { type: string }): boolean {
    return this.types[row.type]?.kind === "collection" && this.holds(p, "share", row.type, row);
  }

  /** Whether a plugin keeps this kind to itself, such as the messages its form collects. */
  isCollected(type: string): boolean {
    return this.collectedTypes.has(type);
  }

  /** `p`, and everyone whose access it has to stay within. */
  private everyone(p: Principal): Principal[] {
    // Only `principal` fills that in, so one that skipped it is a mistake, not a way round it.
    if (p.for && !p.within)
      throw new Error("An agent working for someone has to come from broker.principal().");
    return [p, ...(p.within ?? [])];
  }

  /**
   * One record, as a role looks at it: as it's live, as it would be with `as`, or else as its latest
   * draft. What has to be looked up is only looked up when a permission asks for it.
   */
  private facts(row: Origin, as: Partial<Facts> = {}, live = false): Facts {
    const { id = "" } = row;
    const { db } = this;
    const data = () => (id ? this.dataNow(id, live) : undefined);
    return {
      by: row.agentId ? [row.createdBy, row.agentId] : [row.createdBy],
      get sharedWith() {
        return (
          as.sharedWith ??
          db.shares
            .find({ documentId: id })
            .all()
            .map((s) => s.principalId)
        );
      },
      get teams() {
        return db.ask<{ kind: string; name: string }>(
          "SELECT g.kind, g.name FROM teams g JOIN team_members m ON m.team_id = g.id WHERE m.principal_id = ?",
          row.createdBy,
        );
      },
      get published() {
        return db.documents.find({ id, publishedVersionId: { $exists: true } }).any();
      },
      get data() {
        return as.data ?? data();
      },
    };
  }

  /** Whether `p` can do this to a document. Without one, to everything of its kind. */
  protected holds(p: Principal, verb: Ask, on: string, doc?: Origin): boolean {
    return this.everyone(p).every((q) => this.holdsAlone(q, verb, on, doc));
  }

  private holdsAlone(p: Principal, verb: Ask, on: string, doc?: Origin): boolean {
    if (this.never(p, verb, on)) return false;
    // What's live on the site is there for anyone, except that a plugin asks before it reads it.
    if (verb === "read" && p.kind !== "plugin" && this.isPublic(on)) return true;
    return may(this.who(p), verb, on, doc && this.facts(doc, {}, verb === "read"), this.types[on]);
  }

  /** What's closed to someone whatever their roles say. */
  private never(p: Principal, verb: Ask, on: string): boolean {
    if (p.paused) return true;
    if (p.kind === "user" || p.kind === "system") return false;
    // Nobody is there to confirm, so a sensitive action is for people only.
    if (this.isSensitive(verb, on)) return true;
    if (verb === "share") return true;
    if (p.kind === "plugin") return false;
    return (
      verb === "delete" ||
      (verb === "publish" && Boolean(p.draftsOnly)) ||
      // Themes and plugins are code, so a person decides which ones run.
      ((verb === "write" || verb === "publish") && (on === "themes" || on === "plugins")) ||
      (verb !== "read" && (reserved as readonly string[]).includes(on))
    );
  }

  /**
   * Whether `p` may do this, so a page can leave out what would be refused. `on` is one item, or a
   * kind of content or part of the site, where it's enough that a role opens some of it. The action
   * itself checks again.
   */
  may(p: Principal, verb: Ask, on: string | { id: string }): boolean {
    if (typeof on === "string")
      return this.everyone(p).every(
        (q) =>
          !this.never(q, verb, on) &&
          (about(this.who(q), verb, on).length > 0 || this.holdsAlone(q, verb, on)),
      );
    const row = this.row(on.id);
    return (
      this.holds(p, verb, row.type, row) &&
      (verb !== "publish" || this.othersWaiting(p, row) === null)
    );
  }

  /** Whether `p` could make a new item of this kind, before anything is written in it. */
  mayCreate(p: Principal, type: string): boolean {
    return this.everyone(p).every(
      (q) =>
        !this.never(q, "create", type) &&
        about(this.who(q), this.makes(type), type).length > 0 &&
        covers(fieldsIn(this.permissionsAbout(q, "write", type), "write"), this.titleOf(type)),
    );
  }

  /** Who stops an agent doing something: its own role, or the person it works for. */
  protected stoppedBy(
    p: Principal,
    verb: Ask,
    on: string,
    doc?: Origin,
  ): "paused" | "role" | "person" | undefined {
    if (p.kind !== "agent") return undefined;
    if (p.paused) return "paused";
    if (!this.holdsAlone(p, verb, on, doc)) return "role";
    return this.holds(p, verb, on, doc) ? undefined : "person";
  }

  /** The permissions of their roles that are about doing this to a kind of content. */
  protected permissionsAbout(p: Principal, verb: Ask, type: string): Permission[] {
    return about(this.who(p), verb, type);
  }

  /** The ones that open this item, as it is now or as `data`. */
  protected permissionsFor(
    p: Principal,
    verb: Ask,
    item: Origin & { type: string },
    as: Partial<Facts> = {},
  ): Permission[] {
    return opening(
      this.who(p),
      verb,
      item.type,
      this.facts(item, as, verb === "read"),
      this.types[item.type],
    );
  }

  /** Fields someone can see and change on an item. Its title and address always show, to tell it apart. */
  protected fieldsOf(
    p: Principal,
    item: Origin & { type: string },
    data?: Data,
    looking: "see" | "read" = "see",
  ): FieldAccess {
    const as = data ? { data } : {};
    const always = [this.titleOf(item.type), "slug"];
    return this.everyone(p)
      .map((q) => {
        const read = this.openTo(q, item.type, this.permissionsFor(q, looking, item, as), "see");
        return {
          read: read === "all" ? read : ([...new Set([...always, ...read])] as Fields),
          edit: this.openTo(q, item.type, this.permissionsFor(q, "write", item, as), "write"),
        };
      })
      .reduce((a, b) => ({ read: inBoth(a.read, b.read), edit: inBoth(a.edit, b.edit) }));
  }

  /** The fields of an item that `p` can read in its latest draft, or in what's live. */
  protected readable(p: Principal, item: Origin & { type: string }, live: boolean): Fields {
    // Someone whose roles say nothing about its kind only gets what's public, which hides nothing.
    const hides = this.everyone(p).some((q) =>
      about(this.who(q), "read", item.type).some((s) => fieldsIn([s], "see") !== "all"),
    );
    const looking = live ? "read" : "see";
    if (hides) return this.fieldsOf(p, item, undefined, looking).read;
    // What's public doesn't include what's sensitive.
    const closed = this.sensitiveIn(item.type).filter((name) =>
      this.everyone(p).some((q) => {
        const permissions = this.permissionsFor(q, looking, item);
        return !covers(this.openTo(q, item.type, permissions, "see"), name);
      }),
    );
    if (!closed.length) return "all";
    return Object.keys(this.types[item.type]?.fields ?? {}).filter((f) => !closed.includes(f));
  }

  /** A document with only the fields `p` can read. Everything that leaves the broker goes through here. */
  protected view(p: Principal, doc: Doc, row = this.row(doc.id)): Doc {
    const read = this.readable(p, row, doc.versionId === doc.publishedVersionId);
    return read === "all" ? doc : { ...doc, data: this.visible(read, doc.data) };
  }

  protected refuse(p: Principal, type: string, action: string, reason: string): never {
    this.recordSecurity({
      action: "request.denied",
      principalId: p.id,
      forId: p.for?.id,
      target: `write ${this.one(type)}`,
      summary: `Not allowed to ${action}`,
    });
    throw new ContentFlurryError("CF-AUTH007", { principal: p.name, action, reason });
  }

  /**
   * A change to an item. Each changed field needs a permission that opens it and covers the item both
   * before and after, so a change can't pull an item into reach or push it out.
   */
  protected checkEdit(
    p: Principal,
    row: DocRow,
    before: Data,
    after: Data,
    sent: readonly string[] = [],
  ): void {
    const refuse = (reason: string) =>
      this.refuse(p, row.type, `save this ${this.one(row.type)}`, reason);
    const label = (field: string) => `“${this.types[row.type]?.fields[field]?.label ?? field}”`;
    const now = this.fieldsOf(p, row);
    const then = this.fieldsOf(p, row, after);
    // Refused even when nothing changed, or sending guesses would reveal what a hidden field holds.
    if (sent.some((field) => !covers(now.read, field) && !covers(now.edit, field)))
      refuse("it includes a field your role doesn't open");
    for (const field of this.changed(row.type, before, after)) {
      if (!covers(now.edit, field))
        refuse(
          covers(now.read, field)
            ? `your role can't change ${label(field)}`
            : "it changes a field your role doesn't open",
        );
      if (!covers(then.edit, field))
        refuse(`changing ${label(field)} would take it outside what your role covers`);
    }
  }

  /** What starting one takes. There's always one of a singleton, so its first version is a change. */
  protected makes(type: string): "create" | "write" {
    return this.types[type]?.kind === "singleton" ? "write" : "create";
  }

  /** A new item. Without a title nobody could tell it apart, so a role that can't write one can't start items. */
  protected checkCreate(p: Principal, type: string, data: Data): void {
    const refuse = (reason: string) =>
      this.refuse(p, type, `create this ${this.one(type)}`, reason);
    const item = { type, ...originOf(p) };
    const { edit } = this.fieldsOf(p, item, data);
    const making = this.makes(type);
    for (const q of this.everyone(p)) {
      if (!this.permissionsFor(q, making, item, { data }).length)
        refuse(
          `it isn't one your role covers yet${conditionFields(this.permissionsAbout(q, making, type), this.types[type])}`,
        );
      const possible = this.permissionsAbout(q, "write", type);
      // What every new item starts with isn't something they wrote.
      const started = startingData(this.typeDef(type));
      for (const field of new Set([this.titleOf(type), ...this.changed(type, started, data)])) {
        if (!covers(this.openTo(q, type, possible, "write"), field))
          refuse("it needs a field your role doesn't open");
        if (!covers(edit, field))
          refuse(`it isn't one your role covers yet${conditionFields(possible, this.types[type])}`);
      }
    }
  }

  /**
   * Publishing puts every waiting change live. Someone whose role opens only some fields can't
   * publish another person's changes to the rest. Says what's in the way, or null.
   */
  protected othersWaiting(p: Principal, row: DocRow): string | null {
    if (!row.draftVersionId) return null;
    const { read, edit } = this.fieldsOf(p, row);
    const writes = this.everyone(p).every(
      (q) => this.permissionsAbout(q, "write", row.type).length,
    );
    const open = writes ? edit : read;
    if (open === "all") return null;
    const live = row.publishedVersionId ? this.versionData(row.publishedVersionId) : {};
    const others = this.changed(row.type, live, this.versionData(row.draftVersionId)).filter(
      (field) => !covers(open, field),
    );
    return others.length
      ? "it has changes waiting in fields your role doesn't open, so someone who can change those has to publish it"
      : null;
  }

  protected checkWaiting(p: Principal, row: DocRow): void {
    const reason = this.othersWaiting(p, row);
    if (reason) this.refuse(p, row.type, `publish this ${this.one(row.type)}`, reason);
  }

  /**
   * Which drafts of a type `p` may see, as a condition on `documents d` for a list: all of them, or
   * the ones its permissions open. `null` when none. A type with a single document (the site's
   * settings, the design) isn't anyone's own, so it has to be open as a whole.
   */
  protected draftScope(p: Principal, type: string): { sql: string; params: string[] } | null {
    const scopes = this.everyone(p).map((q) => this.draftsOf(q, type));
    return scopes.some((scope) => !scope)
      ? null
      : {
          sql: `(${scopes.map((scope) => scope?.sql).join(" AND ")})`,
          params: scopes.flatMap((scope) => scope?.params ?? []),
        };
  }

  private draftsOf(p: Principal, type: string): { sql: string; params: string[] } | null {
    if (this.holdsAlone(p, "see", type)) return { sql: "1 = 1", params: [] };
    const permissions = this.permissionsAbout(p, "see", type);
    if (!permissions.length || this.never(p, "see", type) || this.types[type]?.kind === "singleton")
      return null;
    const parts = permissions.map(({ whose, if: conditions }) => {
      const sql = ["1 = 1"];
      const params: string[] = [];
      const add = (test: string, ...values: string[]) => {
        sql.push(test);
        params.push(...values);
      };
      if (typeof whose === "object")
        for (const [kind, names] of Object.entries(whose))
          add(
            "EXISTS (SELECT 1 FROM team_members m JOIN teams g ON g.id = m.team_id WHERE m.principal_id = d.created_by AND g.kind = ? AND g.name IN (SELECT value FROM json_each(?)))",
            kind,
            JSON.stringify(typeof names === "string" ? [names] : names.$in),
          );
      if (whose === "own") add("(d.created_by = ? OR d.agent_id = ?)", p.id, p.id);
      if (whose === "shared")
        add(
          "(d.created_by = ? OR d.agent_id = ? OR d.id IN (SELECT document_id FROM shares WHERE principal_id = ?))",
          p.id,
          p.id,
          p.id,
        );
      const { published: live, ...rest } = conditions === true ? {} : conditions;
      if (live !== undefined) add(`d.published_version_id IS ${live ? "NOT NULL" : "NULL"}`);
      if (Object.keys(rest).length)
        add(
          "cf_matches(?, ?, (SELECT data FROM versions WHERE id = COALESCE(d.draft_version_id, d.published_version_id)))",
          type,
          JSON.stringify(rest),
        );
      return { sql: `(${sql.join(" AND ")})`, params };
    });
    return {
      sql: `(${parts.map((part) => part.sql).join(" OR ")})`,
      params: parts.flatMap((part) => part.params),
    };
  }

  /** `draftScope`, refusing someone who may see none. */
  protected requireDrafts(p: Principal, type: string): { sql: string; params: string[] } {
    const scope = this.draftScope(p, type);
    if (!scope) this.allow(p, { can: "see", table: type, to: `see ${this.one(type)} drafts` });
    return scope ?? { sql: "1 = 0", params: [] };
  }

  /**
   * Refuse unless `p` may do this (see `Action`). It's checked here, behind every page, route and
   * tool, so none of them can forget it. A sensitive action may also ask for a passkey.
   */
  protected allow(p: Principal, action: Action): void {
    if (action.can !== "anyone") this.opened(p, action);
    if (action.person && p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: action.to,
        permission: "a person's account",
      });
    if (action.confirm) this.confirmed(p, action.to);
  }

  private opened(p: Principal, asked: Exclude<Action, { can: "anyone" }>): void {
    const { can: verb, table: on, to: action, record: doc } = asked;
    const sensitive = this.isSensitive(verb, on);
    if (!this.holds(p, verb, on, doc)) {
      this.recordSecurity({
        action: "request.denied",
        principalId: p.id,
        forId: p.for?.id,
        target: `${verb} ${on}`,
        summary: `Not allowed to ${action}`,
      });
      if (sensitive && (p.kind === "agent" || p.kind === "plugin"))
        throw new ContentFlurryError("CF-AUTH009", { principal: p.name, action });
      const stoppedBy = this.stoppedBy(p, verb, on, doc);
      if (stoppedBy) {
        const key = p.id.startsWith(keyIdPrefix);
        const reason = {
          paused: key ? "it has ended" : "it's paused",
          role: key ? "it isn't something this key allows" : "Claude's role doesn't open that",
          person: key
            ? "the person who made it can't do that either"
            : "the person it's working for can't do that either",
        }[stoppedBy];
        throw new ContentFlurryError(key ? "CF-API002" : "CF-AUTH011", {
          principal: p.name,
          action,
          reason,
        });
      }
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action,
        permission: `${verb} ${on}`,
      });
    }
    if (sensitive) this.confirmed(p, action);
  }

  private confirmed(p: Principal, action: string): void {
    if (this.confirmChanges && p.confirmed === false)
      throw new ContentFlurryError("CF-AUTH008", { action });
  }

  /** Whether someone who runs the site chose to ask for a passkey before this. */
  protected isSensitive(verb: Ask, on: string): boolean {
    if (verb !== "publish" && verb !== "delete") return false;
    // Removing a theme is as big a step as choosing one.
    const action = on === "themes" ? "publish themes" : `${verb} ${on}`;
    return this.db.sensitiveActions.find({ action }).any();
  }

  /**
   * The actions that can be made to ask for a passkey, such as `publish post`: publishing and
   * trashing each kind of content, changing the design or site settings, and switching the theme.
   * Changes to people, roles, plugins, Claude and backups always ask, and aren't here, so nobody can
   * turn that off.
   */
  sensitiveActions(p: Principal): { verb: Ask; on: string; asks: boolean }[] {
    this.allow(p, { can: "see", table: "people", to: "see which actions ask for a passkey" });
    const one = (verb: Ask, on: string) => ({ verb, on, asks: this.isSensitive(verb, on) });
    return [
      ...Object.entries(this.types).flatMap(([type, def]) =>
        this.isCollected(type)
          ? []
          : [one("publish", type), ...(def.kind === "collection" ? [one("delete", type)] : [])],
      ),
      one("publish", "themes"),
    ];
  }

  /**
   * Choose which of those ask for a passkey. An action that does is for people only: Claude and
   * plugins can't confirm, so they leave it to someone who can.
   */
  setSensitiveActions(p: Principal, actions: readonly string[]): void {
    this.allow(p, {
      can: "write",
      table: "people",
      to: "choose which actions ask for a passkey",
      confirm: true,
    });
    const now = this.sensitiveActions(p).map((a) => ({ ...a, action: `${a.verb} ${a.on}` }));
    const unknown = actions.find((a) => !now.some((n) => n.action === a));
    if (unknown) throw new ContentFlurryError("CF-DOC001", { what: "action", id: unknown });
    const on = now.filter((n) => !n.asks && actions.includes(n.action)).map((n) => n.action);
    const off = now.filter((n) => n.asks && !actions.includes(n.action)).map((n) => n.action);
    if (!on.length && !off.length) return;
    this.change(() => {
      for (const a of on) this.db.sensitiveActions.add({ action: a, decidedAt: this.now() });
      for (const a of off) this.db.sensitiveActions.find({ action: a }).remove();
      this.audit(
        p,
        "roles.sensitive",
        "sensitive-actions",
        [
          on.length && `Ask for a passkey before ${on.join(", ")}`,
          off.length && `No longer ask before ${off.join(", ")}`,
        ]
          .filter(Boolean)
          .join(". "),
      );
    });
  }

  /**
   * Stop now if any of these would ask for a passkey partway through, for work done in several
   * steps. Without it, the first steps would be saved and the last one refused.
   */
  confirmBefore(p: Principal, steps: readonly (readonly [Ask, string])[], action: string): void {
    if (steps.some(([verb, on]) => this.isSensitive(verb, on))) this.confirmed(p, action);
  }

  protected load(id: string, which: "head" | "published"): Doc {
    const row = this.row(id);
    const versionId =
      which === "published"
        ? row.publishedVersionId
        : (row.draftVersionId ?? row.publishedVersionId);
    if (!versionId) throw new ContentFlurryError("CF-DOC001", { what: row.type, id });
    return this.asDoc(row, versionId, this.versionData(versionId), this.versionEditedAt(versionId));
  }

  /** An item as it leaves the broker, before `view` takes out what someone may not read. */
  protected asDoc(row: DocRow, versionId: string, data: Data, editedAt: string): Doc {
    return {
      id: row.id,
      type: row.type,
      locale: row.locale,
      status: row.status,
      audience: row.audience,
      group: row.forGroup ?? null,
      slug: row.slug,
      versionId,
      data: this.withoutRemoved(row.type, data),
      publishedVersionId: row.publishedVersionId,
      draftVersionId: row.draftVersionId,
      createdBy: row.createdBy,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      editedAt,
    };
  }
}
