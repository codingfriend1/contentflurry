import type { TypeDef } from "@contentflurry/schema";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { keyIdPrefix } from "../api-keys.ts";
import {
  agentSwitches,
  confirmMinutes,
  type Decision,
  decide,
  isBuiltInRole,
  ownSwitches,
  type Permission,
  type Principal,
  type Role,
} from "../permissions.ts";
import { covers, meets, type RoleRule, readRules, ruleAllows } from "../role-rules.ts";
import { byStrength, hashToken, originOf, owns } from "./helpers.ts";
import { Store } from "./store.ts";
import type { Data, Doc, DocRow, FieldAccess, Origin } from "./types.ts";

/** Says which fields decide what a role covers, so someone knows what to fill in. */
function conditionFields(rules: readonly RoleRule[], def: TypeDef | undefined): string {
  const names = [...new Set(rules.flatMap((r) => r.where.map((c) => c.field)))].map(
    (f) => `“${def?.fields[f]?.label ?? f}”`,
  );
  return names.length ? ` (check ${names.join(" and ")})` : "";
}

/** Who may do what. Every public method of the broker asks here first (invariant 2). */
export abstract class Access extends Store {
  /** Load a stored principal (agents and their grants), creating it on first use. */
  principal(defaults: Principal): Principal {
    const row = this.db
      .prepare(
        "SELECT kind, name, grants, removed_at, reach, switched_off, paused_at, ends_at FROM principals WHERE id = ?",
      )
      .get(defaults.id) as
      | {
          kind: Principal["kind"];
          name: string;
          grants: string;
          removed_at: string | null;
          reach: string;
          switched_off: string;
          paused_at: string | null;
          ends_at: string | null;
        }
      | undefined;
    if (!row) {
      this.db
        .prepare(
          "INSERT INTO principals (id, kind, name, grants, created_at) VALUES (?, ?, ?, ?, ?)",
        )
        .run(
          defaults.id,
          defaults.kind,
          defaults.name,
          JSON.stringify(defaults.grants ?? []),
          this.now(),
        );
      if (defaults.role) this.holdRoles(defaults.id, [defaults.role]);
      return defaults.kind === "agent"
        ? this.principal(defaults)
        : { ...defaults, grants: defaults.grants ?? [] };
    }
    // Someone who was removed keeps their name (for the activity log) and nothing else.
    if (row.removed_at)
      return {
        id: defaults.id,
        kind: row.kind,
        name: row.name,
        grants: [],
        ...(row.kind === "agent" ? { paused: true, limits: [] } : {}),
      };
    if (row.kind === "agent") {
      const base = { id: defaults.id, name: row.name };
      // A key always works for whoever made it. That's looked up here, whatever the caller says, so
      // nothing can use one without its maker's limits.
      const isKey = defaults.id.startsWith(keyIdPrefix);
      const key = isKey ? this.keyRow(defaults.id) : undefined;
      const worksFor = isKey ? key?.made_by : defaults.for?.id;
      const over = isKey && (!key || key.expires_at <= this.now());
      return {
        ...base,
        kind: "agent",
        grants: JSON.parse(row.grants) as Permission[],
        switchedOff: JSON.parse(row.switched_off) as Permission[],
        paused: row.paused_at !== null || over,
        ...(worksFor ? { for: { id: worksFor } } : {}),
        limits: [
          // Checked as a person holding those roles, so a role means the same for Claude as for anyone.
          ...(row.reach === "roles"
            ? [{ ...base, kind: "user" as const, ...this.withRoles(this.rolesHeldBy(defaults.id)) }]
            : []),
          ...(worksFor ? [this.knownPerson(worksFor)] : []),
        ],
      };
    }
    // Looked up each time, so it takes effect at once and nothing has to run when an end date comes.
    if (row.kind === "user" && this.stopped(row))
      return { id: defaults.id, kind: row.kind, name: row.name, grants: [] };
    return {
      id: defaults.id,
      kind: row.kind,
      name: row.name,
      ...(row.kind === "user" ? this.withRoles(this.rolesOf(defaults.id)) : {}),
      grants: JSON.parse(row.grants) as Permission[],
    };
  }

  /** Whether someone's access is paused or has ended. Their roles stay, for when it's opened again. */
  protected stopped(row: {
    paused_at: string | null;
    ends_at: string | null;
  }): "paused" | "ended" | null {
    if (row.paused_at) return "paused";
    return row.ends_at && row.ends_at <= this.now() ? "ended" : null;
  }

  protected stoppedPerson(id: string): "paused" | "ended" | null {
    const row = this.db
      .prepare("SELECT paused_at, ends_at FROM principals WHERE id = ? AND kind = 'user'")
      .get(id) as { paused_at: string | null; ends_at: string | null } | undefined;
    return row ? this.stopped(row) : null;
  }

  /** Someone who already has an account. Anyone else can do nothing, and isn't added by being asked about. */
  protected knownPerson(id: string): Principal {
    const known = this.db
      .prepare("SELECT 1 FROM principals WHERE id = ? AND kind = 'user'")
      .get(id);
    return known
      ? this.principal({ id, kind: "user", name: "" })
      : { id, kind: "user", name: "", roles: [], grants: [] };
  }

  // ---------- keys for outside tools ----------

  private keyRow(id: string): { made_by: string; expires_at: string } | undefined {
    return this.db
      .prepare("SELECT made_by, expires_at FROM api_keys WHERE principal_id = ?")
      .get(id) as { made_by: string; expires_at: string } | undefined;
  }

  // ---------- webhooks ----------

  /** People only, even for an agent someone gave everything: webhooks and email send out news of the site. */
  protected peopleManaging(p: Principal, action: string): void {
    this.require(p, "principals:manage", action);
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action,
        permission: "a person's account",
      });
  }

  /** Whether whoever set a webhook up can still manage the site. Like a key, it doesn't outlast them. */
  protected makerManages(id: string): boolean {
    return !this.stoppedPerson(id) && this.holds(this.knownPerson(id), "principals:manage");
  }

  // ---------- custom roles ----------

  /** Every role someone holds, directly or through a group, strongest first. */
  protected rolesOf(id: string): Role[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT role FROM role_holders
         WHERE holder = ?1 OR holder IN (SELECT group_id FROM group_members WHERE principal_id = ?1)`,
      )
      .all(id) as { role: Role }[];
    return byStrength(rows.map((r) => r.role));
  }

  /** The roles given to one person or group itself. */
  protected rolesHeldBy(holder: string): Role[] {
    const rows = this.db.prepare("SELECT role FROM role_holders WHERE holder = ?").all(holder) as {
      role: Role;
    }[];
    return byStrength(rows.map((r) => r.role));
  }

  protected holdRoles(holder: string, roles: readonly Role[]): void {
    this.db.prepare("DELETE FROM role_holders WHERE holder = ?").run(holder);
    for (const role of new Set(roles))
      this.db.prepare("INSERT INTO role_holders (holder, role) VALUES (?, ?)").run(holder, role);
  }

  /** What holding these roles adds up to. */
  protected withRoles(
    roles: readonly Role[],
  ): Pick<Principal, "role" | "roles" | "rolePermissions" | "roleRules"> {
    const custom = roles.filter((r) => !isBuiltInRole(r)).map((r) => this.customRole(r));
    return {
      ...(roles[0] ? { role: roles[0] } : {}),
      roles,
      rolePermissions: custom.flatMap((r) => r.rolePermissions),
      roleRules: custom.flatMap((r) => r.roleRules),
    };
  }

  private customRole(role: string): { rolePermissions: Permission[]; roleRules: RoleRule[] } {
    const row = this.db.prepare("SELECT permissions, rules FROM roles WHERE id = ?").get(role) as
      | { permissions: string; rules: string }
      | undefined;
    // A role that was deleted grants nothing, so nobody keeps access by accident.
    return row
      ? {
          rolePermissions: JSON.parse(row.permissions) as Permission[],
          roleRules: readRules(row.rules),
        }
      : { rolePermissions: [], roleRules: [] };
  }

  /**
   * Content types a role can be given. Site-wide singletons (settings, design) stay with the owner
   * and admins, and types a plugin keeps to itself stay out.
   */
  roleTypes(): string[] {
    return Object.entries(this.types)
      .filter(([t, def]) => def.kind === "collection" && !this.privateTypes.has(t))
      .map(([t]) => t);
  }

  /** Who works with each kind of content. `new` ones are closed to everyone but the owner and admins. */
  typeAccess(
    p: Principal,
  ): { type: string; choice: "usual" | "chosen" | "new"; agents: boolean }[] {
    this.require(p, "principals:manage", "see who can work with each kind of content");
    return this.roleTypes().map((type) => {
      const row = this.typeChoice(type);
      return { type, choice: row?.choice ?? "new", agents: Boolean(row?.agents) };
    });
  }

  /**
   * Choose who works with a kind of content: everyone whose role covers it (`usual`), or only the
   * owner, admins and roles that name it (`chosen`), with or without AI agents.
   */
  setTypeAccess(p: Principal, type: string, choice: "usual" | "chosen", agents = true): void {
    this.requireConfirmed(p, "roles:manage", "choose who can work with each kind of content");
    if (!this.roleTypes().includes(type))
      throw new ContentFlurryError("CF-DOC005", { type, known: this.roleTypes().join(", ") });
    const claude = choice === "usual" || agents;
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO type_access (type, choice, agents, decided_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (type) DO UPDATE SET choice = excluded.choice, agents = excluded.agents, decided_at = excluded.decided_at`,
        )
        .run(type, choice, claude ? 1 : 0, this.now());
      this.audit(
        p,
        "type.access",
        type,
        choice === "usual"
          ? `The usual roles can work with ${type}`
          : `Only chosen roles can work with ${type}${claude ? ", and Claude can draft" : ""}`,
      );
    });
  }

  private typeChoice(type: string): { choice: "usual" | "chosen"; agents: number } | undefined {
    return this.db.prepare("SELECT choice, agents FROM type_access WHERE type = ?").get(type) as
      | { choice: "usual" | "chosen"; agents: number }
      | undefined;
  }

  /** Whether only permissions that name this type reach it, for `p`. What's live stays readable. */
  private namedOnly(p: Principal, permission: Permission): boolean {
    const [area, verb, type] = permission.split(":");
    // The site itself renders previews and publishes on schedule.
    if (
      p.kind === "system" ||
      area !== "content" ||
      verb === "read" ||
      !type ||
      !this.roleTypes().includes(type)
    )
      return false;
    const row = this.typeChoice(type);
    return !row || (row.choice === "chosen" && !(p.kind === "agent" && row.agents));
  }

  protected decide(
    p: Principal,
    permission: Permission,
    isOwner = false,
    isShared = false,
  ): Decision {
    return decide(p, permission, isOwner, isShared, this.namedOnly(p, permission));
  }

  protected groupsOf(principalId: string): { id: string; name: string }[] {
    return this.db
      .prepare(
        "SELECT g.id, g.name FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.principal_id = ? ORDER BY g.name",
      )
      .all(principalId) as { id: string; name: string }[];
  }

  protected groupName(id: string): string {
    return (
      (
        this.db.prepare("SELECT name FROM groups WHERE id = ?").get(id) as
          | { name: string }
          | undefined
      )?.name ?? ""
    );
  }

  protected joinGroup(group: string, principalId: string): void {
    this.db
      .prepare(
        "INSERT OR IGNORE INTO group_members (group_id, principal_id, added_at) VALUES (?, ?, ?)",
      )
      .run(group, principalId, this.now());
  }

  protected leaveGroup(group: string, principalId: string): void {
    this.db
      .prepare("DELETE FROM group_members WHERE group_id = ? AND principal_id = ?")
      .run(group, principalId);
  }

  protected roleLabel(role: Role): string {
    if (isBuiltInRole(role)) return role;
    return (
      (
        this.db.prepare("SELECT name FROM roles WHERE id = ?").get(role) as
          | { name: string }
          | undefined
      )?.name ?? "a deleted role"
    );
  }

  protected describeAccess(roles: readonly Role[], groups: readonly string[]): string {
    return (
      [
        ...byStrength(roles).map((r) => this.roleLabel(r)),
        ...groups.map((g) => `the group ${this.groupName(g)}`),
      ].join(", ") || "no role"
    );
  }

  /**
   * Whether this session proved who it is recently (it was just started, or the person confirmed
   * with a passkey or an email code). Adding or removing a passkey needs it, so a stolen cookie
   * alone can't take over an account.
   */
  sessionIsFresh(token: string, minutes = confirmMinutes): boolean {
    const row = this.db
      .prepare("SELECT verified_at FROM sessions WHERE id = ?")
      .get(hashToken(token)) as { verified_at: string | null } | undefined;
    return Boolean(
      row?.verified_at && Date.parse(this.now()) - Date.parse(row.verified_at) < minutes * 60_000,
    );
  }

  /** Change what another principal (usually an agent) may do. Only principals with `principals:manage` can. */
  setGrants(
    p: Principal,
    principalId: string,
    grants: readonly Permission[],
    limits?: {
      /** Keep it within these roles, as a person holding them would be. Null for its usual reach. */
      roles: readonly Role[] | null;
      /** Which of `agentSwitches` are off. */
      off: readonly Permission[];
    },
  ): void {
    this.requireConfirmed(p, "principals:manage", "change what an AI agent is allowed to do");
    if (limits) this.checkLimits(principalId, limits);
    this.tx(() => {
      this.db
        .prepare("UPDATE principals SET grants = ? WHERE id = ?")
        .run(JSON.stringify(grants), principalId);
      if (limits) {
        this.db
          .prepare("UPDATE principals SET reach = ?, switched_off = ? WHERE id = ?")
          .run(limits.roles ? "roles" : "usual", JSON.stringify(limits.off), principalId);
        this.holdRoles(principalId, limits.roles ?? []);
        const roles = limits.roles
          ? `Limited to ${this.describeAccess(limits.roles, [])}`
          : "Not limited to roles";
        this.audit(
          p,
          "principal.limits",
          principalId,
          `${roles}${limits.off.length ? `; switched off ${limits.off.join(", ")}` : ""}`,
        );
      }
      // Its scheduled publishes were allowed under the old permissions, so they don't carry over.
      this.db.prepare("DELETE FROM schedules WHERE created_by = ?").run(principalId);
      this.audit(
        p,
        "principal.grants",
        principalId,
        `Set permissions to ${grants.join(", ") || "defaults"}`,
      );
    });
  }

  protected checkLimits(
    principalId: string,
    limits: { roles: readonly Role[] | null; off: readonly Permission[] },
  ): void {
    const row = this.db
      .prepare("SELECT name FROM principals WHERE id = ? AND kind = 'agent'")
      .get(principalId) as { name: string } | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "agent", id: principalId });
    const stop = (reason: string) =>
      new ContentFlurryError("CF-AUTH003", { name: row.name, reason });
    if (limits.roles && !limits.roles.length) throw stop("choose at least one role to limit it to");
    for (const role of limits.roles ?? []) {
      const known = isBuiltInRole(role)
        ? role !== "owner" && role !== "admin"
        : this.db.prepare("SELECT 1 FROM roles WHERE id = ?").get(role);
      if (!known) throw stop("that isn't a role it can be limited to");
    }
    if (limits.off.some((o) => !agentSwitches.includes(o)))
      throw stop("that can't be switched off here");
    if (limits.off.includes("admin:open") && !this.ownerHasPasskey())
      throw stop(
        "add a passkey on your account page before you stop Claude opening the admin, or you could be locked out",
      );
  }

  /** Whether the owner can sign in without a link. */
  ownerHasPasskey(): boolean {
    return Boolean(
      this.db
        .prepare(
          "SELECT 1 FROM passkeys k JOIN role_holders h ON h.holder = k.principal_id WHERE h.role = 'owner'",
        )
        .get(),
    );
  }

  /** Whether an agent may open the admin signed in as the owner: only when it's the owner it works for. */
  mayOpenAdmin(p: Principal): boolean {
    return (
      p.for !== undefined && this.holds(p, "admin:open") && this.rolesOf(p.for.id)[0] === "owner"
    );
  }

  /**
   * Whether `p` sees live pages that only members can open: signed-in members do, and so do the
   * people who work here and the AI agents that help them. Everything else (the public site, keys
   * for outside tools, plugins) has to be allowed to see drafts. Anything new is refused by default.
   */
  protected seesMembersOnly(p: Principal, type: string, doc?: Origin): boolean {
    if (p.members || p.kind === "user" || (p.kind === "agent" && !p.id.startsWith(keyIdPrefix)))
      return true;
    return this.holds(p, `content:readDrafts:${type}`, doc);
  }

  protected opens(p: Principal, row: DocRow): boolean {
    return row.audience === "everyone" || this.seesMembersOnly(p, row.type, row);
  }

  /** Whether `p` can see a field on every item they can open, so a list can show it or filter by it. */
  sees(p: Principal, type: string, field: string): boolean {
    if (
      field === this.titleOf(type) ||
      field === "slug" ||
      this.holdsPlain(p, `content:readDrafts:${type}`)
    )
      return true;
    if (p.limits?.length) return p.limits.every((limit) => this.sees(limit, type, field));
    return this.typeRules(p, type).every((r) => covers(r.read, field) || covers(r.edit, field));
  }

  /** Sharing is for people, and for whoever the item belongs to: a share can't be passed on. */
  protected mayShare(p: Principal, row: { type: string; created_by: string }): boolean {
    return (
      p.kind === "user" &&
      this.roleTypes().includes(row.type) &&
      (this.holdsPlain(p, `content:write:${row.type}`, { created_by: row.created_by }) ||
        // Someone limited to some fields or items can pass on only what they made.
        (row.created_by === p.id &&
          this.holds(p, `content:write:${row.type}`, { created_by: row.created_by })))
    );
  }

  /** Whether a type holds people's personal data (a plugin's), kept away from AI agents by default. */
  isPrivateType(type: string): boolean {
    return this.privateTypes.has(type);
  }

  /** Whether an AI agent may see this type at all (see `privateTypes`). */
  agentMaySee(p: Principal, type: string): boolean {
    if (p.kind !== "agent") return true;
    if (this.beyondKeys(p, type)) return false;
    if (p.paused || (p.limits ?? []).some((limit) => !this.holds(limit, `content:read:${type}`)))
      return false;
    if (!this.privateTypes.has(type)) return true;
    return (p.grants ?? []).some((g) => g.startsWith("content:") && g.endsWith(`:${type}`));
  }

  /** The same check as `require`, as a yes or no. */
  protected allowed(p: Principal, permission: Permission): boolean {
    return this.holds(p, permission);
  }

  /** Whether `p` has a permission, for everything of its kind or for one document. */
  protected holds(p: Principal, permission: Permission, doc?: Origin): boolean {
    return (
      this.holdsAlone(p, permission, doc) &&
      this.limitsOn(p, permission).every((limit) => this.holds(limit, permission, doc))
    );
  }

  /**
   * Whose access an agent has to stay within for this. The roles it's limited to are about content;
   * whether it may suggest theme or plugin changes has its own switch.
   */
  private limitsOn(p: Principal, permission: Permission): readonly Principal[] {
    // Only `principal` fills in the limits, so one that skipped it is a mistake, not a way round them.
    if (p.for && !p.limits)
      throw new Error("An agent working for someone has to come from broker.principal().");
    const limits = p.limits ?? [];
    return ownSwitches.includes(permission) ? limits.filter((limit) => limit.id !== p.id) : limits;
  }

  /** Which of an agent's limits stops it doing something it could otherwise do. */
  protected limitOn(
    p: Principal,
    permission: Permission,
    doc?: Origin,
  ): "paused" | "reach" | "person" | undefined {
    if (p.kind !== "agent") return undefined;
    if (p.paused) return "paused";
    if (!this.holdsAlone(p, permission, doc)) return undefined;
    const limit = this.limitsOn(p, permission).find((l) => !this.holds(l, permission, doc));
    return limit && (limit.id === p.id ? "reach" : "person");
  }

  /** `holds`, without an agent's limits. */
  private holdsAlone(p: Principal, permission: Permission, doc?: Origin): boolean {
    // Nobody is there to confirm, so a sensitive action isn't open to them whatever they were granted.
    if ((p.kind === "agent" || p.kind === "plugin") && this.isSensitive(permission)) return false;
    const [area, verb, type] = permission.split(":");
    if (area === "content" && type && this.beyondKeys(p, type)) return false;
    if (this.plainAlone(p, permission, doc)) return true;
    if (!doc || area !== "content" || !verb || !type) return false;
    return this.rulesFor(p, { ...doc, type }).some((r) => ruleAllows(r, verb));
  }

  /** Outside tools only reach what a role can be given: not the site's settings, its design or what plugins keep. */
  private beyondKeys(p: Principal, type: string): boolean {
    return p.id.startsWith(keyIdPrefix) && type !== "*" && !this.roleTypes().includes(type);
  }

  /** The "Some" rules a person's role has for a type. */
  protected typeRules(p: Principal, type: string): RoleRule[] {
    if (p.kind !== "user" || !p.roleRules?.length || !this.roleTypes().includes(type)) return [];
    return p.roleRules.filter((r) => r.type === type);
  }

  /**
   * The "Some" rules that cover an item as it is now, or as `data`. For one that isn't saved yet,
   * the conditions are left for when it is.
   */
  protected rulesFor(
    p: Principal,
    item: Origin & { type: string },
    as: { data?: Data; own?: boolean; shared?: boolean } = {},
  ): RoleRule[] {
    const rules = this.typeRules(p, item.type);
    if (!rules.length) return [];
    const own = as.own ?? owns(p, item);
    const shared = as.shared ?? Boolean(item.id && this.isShared(item.id, p.id));
    const data = as.data ?? (item.id ? this.headData(item.id) : null);
    return rules.filter(
      (r) =>
        (r.reach === "all" || own || (r.reach === "shared" && shared)) &&
        (!data || meets(r.where, data, this.types[item.type])),
    );
  }

  /** Fields someone can see and change on an item. Plain permissions cover them all. */
  protected fieldsOf(p: Principal, item: Origin & { type: string }): FieldAccess {
    if (p.limits?.length) {
      const within = p.limits.map((limit) => this.fieldsOf(limit, item));
      const shared = (lists: ("all" | string[])[]) =>
        lists.reduce(
          (a, b) => (a === "all" ? b : b === "all" ? a : a.filter((field) => b.includes(field))),
          "all",
        );
      return { read: shared(within.map((w) => w.read)), edit: shared(within.map((w) => w.edit)) };
    }
    if (!this.typeRules(p, item.type).length) return { read: "all", edit: "all" };
    const full = (verb: string) => this.holdsPlain(p, `content:${verb}:${item.type}`, item);
    const rules = this.rulesFor(p, item);
    const union = (lists: ("all" | string[])[]) =>
      lists.includes("all") ? ("all" as const) : [...new Set(lists.flat())];
    const edit = full("write") ? "all" : union(rules.map((r) => r.edit));
    const read =
      edit === "all" || full("readDrafts")
        ? "all"
        : union([[this.titleOf(item.type), "slug"], edit, ...rules.map((r) => r.read)]);
    return { read, edit };
  }

  /** A document with only the fields `p` can see. Everything that leaves the broker goes through here. */
  protected view(p: Principal, doc: Doc): Doc {
    if (![p, ...(p.limits ?? [])].some((q) => this.typeRules(q, doc.type).length)) return doc;
    const { read } = this.fieldsOf(p, this.row(doc.id));
    return { ...doc, data: this.visible(read, doc.data) };
  }

  protected refuse(p: Principal, type: string, action: string, reason: string): never {
    this.recordSecurity({
      action: "request.denied",
      principalId: p.id,
      forId: p.for?.id,
      target: `content:write:${type}`,
      summary: `Not allowed to ${action}`,
    });
    throw new ContentFlurryError("CF-AUTH007", { principal: p.name, action, reason });
  }

  /**
   * A change by someone whose role opens only some fields or items. Each changed field needs a rule
   * that opens it and covers the item both before and after, so a change can't pull an item into
   * reach or push it out.
   */
  protected checkEdit(
    p: Principal,
    row: DocRow,
    before: Data,
    after: Data,
    sent: readonly string[] = [],
    actor = p,
  ): void {
    if (p.kind === "agent") {
      for (const limit of p.limits ?? [])
        if (!this.holdsPlain(limit, `content:write:${row.type}`, row))
          this.checkEdit(limit, row, before, after, sent, actor);
      return;
    }
    const action = `save this ${row.type}`;
    const { read } = this.fieldsOf(p, row);
    const rules = this.rulesFor(p, row);
    // Two rules mean "or", so a change may leave one as long as another opens the same field.
    const then = this.rulesFor(p, row, { data: after });
    const opening = (field: string) => rules.filter((r) => covers(r.edit, field));
    const label = (field: string) => `“${this.types[row.type]?.fields[field]?.label ?? field}”`;
    // Refused even when nothing changed, or sending guesses would reveal what a hidden field holds.
    if (sent.some((field) => !covers(read, field) && !opening(field).length))
      this.refuse(actor, row.type, action, "it includes a field your role doesn't open");
    for (const field of this.changed(row.type, before, after)) {
      const open = opening(field);
      if (!open.length)
        this.refuse(
          actor,
          row.type,
          action,
          covers(read, field)
            ? `your role can't change ${label(field)}`
            : "it changes a field your role doesn't open",
        );
      if (!then.some((r) => covers(r.edit, field)))
        this.refuse(
          actor,
          row.type,
          action,
          `changing ${label(field)} would take it outside what your role covers`,
        );
    }
  }

  /** A new item by someone whose role opens only some fields or items. */
  protected checkCreate(p: Principal, type: string, data: Data, actor = p): void {
    const action = `create this ${type}`;
    const own = { type, ...originOf(actor) };
    if (p.kind === "agent") {
      for (const limit of p.limits ?? [])
        if (!this.holdsPlain(limit, `content:write:${type}`, own))
          this.checkCreate(limit, type, data, actor);
      return;
    }
    const possible = this.rulesFor(p, own);
    const now = this.rulesFor(p, own, { data });
    // Without a title nobody could tell it apart, so a role that can't write one can't start items.
    for (const field of new Set([this.titleOf(type), ...this.changed(type, {}, data)])) {
      if (!possible.some((r) => covers(r.edit, field)))
        this.refuse(actor, type, action, "it needs a field your role doesn't open");
      if (!now.some((r) => covers(r.edit, field)))
        this.refuse(
          actor,
          type,
          action,
          `it isn't one your role covers yet${conditionFields(possible, this.types[type])}`,
        );
    }
  }

  /**
   * Publishing puts every waiting change live. Someone whose role opens only some fields can't
   * publish another person's changes to the rest. Says what's in the way, or null.
   */
  protected othersWaiting(p: Principal, row: DocRow): string | null {
    for (const limit of p.limits ?? []) {
      const reason = this.othersWaiting(limit, row);
      if (reason) return reason;
    }
    if (!row.draft_version_id || !this.typeRules(p, row.type).length) return null;
    const { read, edit } = this.fieldsOf(p, row);
    const writes = this.typeRules(p, row.type).some((r) => ruleAllows(r, "write"));
    const open = writes || edit === "all" ? edit : read;
    const live = row.published_version_id ? this.versionData(row.published_version_id) : {};
    const others = this.changed(row.type, live, this.versionData(row.draft_version_id)).filter(
      (field) => !covers(open, field),
    );
    return others.length
      ? "it has changes waiting in fields your role doesn't open, so someone who can change those has to publish it"
      : null;
  }

  protected checkWaiting(p: Principal, row: DocRow): void {
    const reason = this.othersWaiting(p, row);
    if (reason) this.refuse(p, row.type, `publish this ${row.type}`, reason);
  }

  /** `holds`, from the role's plain permissions alone: everything about the item, or nothing. */
  protected holdsPlain(p: Principal, permission: Permission, doc?: Origin): boolean {
    return (
      this.plainAlone(p, permission, doc) &&
      this.limitsOn(p, permission).every((limit) => this.holdsPlain(limit, permission, doc))
    );
  }

  protected plainAlone(p: Principal, permission: Permission, doc?: Origin): boolean {
    const [area, verb, target] = permission.split(":");
    // What a plugin keeps about people isn't part of "all content": a role, agent or other plugin
    // needs it by name. People who manage the site have it, since they chose the plugin.
    if (area === "content" && target !== undefined && this.privateTypes.has(target)) {
      const named = (p.grants ?? []).includes(`content:${verb}:${target}`);
      if (p.kind === "agent" || p.kind === "plugin") return !p.paused && named;
      if (p.kind === "user" && !named && !this.decide(p, "principals:manage", false).allowed)
        return false;
    }
    const own = doc !== undefined && owns(p, doc);
    if (this.decide(p, permission, own).allowed) return true;
    // Only look for a share when it could matter.
    return Boolean(
      doc?.id && this.decide(p, permission, false, true).allowed && this.isShared(doc.id, p.id),
    );
  }

  /**
   * Which drafts of a type `p` may see, as a condition on `documents d` for a list: all of them, or
   * only their own, or also those shared with them. `null` when none. A type with a single document
   * (the site's settings, the design) isn't anyone's own, so it needs the full permission.
   */
  protected draftScope(p: Principal, type: string): { sql: string; params: string[] } | null {
    const permission = `content:readDrafts:${type}`;
    if (this.holds(p, permission)) return { sql: "1 = 1", params: [] };
    if (p.limits?.length) {
      const within = [
        this.draftScope({ ...p, limits: [] }, type),
        ...p.limits.map((limit) => this.draftScope(limit, type)),
      ];
      const scopes = within.flatMap((scope) => (scope ? [scope] : []));
      if (scopes.length < within.length) return null;
      return {
        sql: `(${scopes.map((scope) => scope.sql).join(" AND ")})`,
        params: scopes.flatMap((scope) => scope.params),
      };
    }
    if (this.types[type]?.kind === "singleton" || !this.holds(p, permission, originOf(p)))
      return null;
    const reaching = (reach: "all" | "shared" | "own") =>
      reach === "shared"
        ? {
            sql: "(d.created_by = ? OR d.agent_id = ? OR d.id IN (SELECT document_id FROM shares WHERE principal_id = ?))",
            params: [p.id, p.id, p.id],
          }
        : reach === "own"
          ? { sql: "(d.created_by = ? OR d.agent_id = ?)", params: [p.id, p.id] }
          : { sql: "1 = 1", params: [] };
    const plain = this.decide(p, permission, true).reach;
    const parts = plain === "none" ? [] : [reaching(plain)];
    for (const rule of this.typeRules(p, type)) {
      const { sql, params } = reaching(rule.reach);
      parts.push({
        sql: `(${sql} AND cf_meets(?, ?, (SELECT data FROM versions WHERE id = COALESCE(d.draft_version_id, d.published_version_id))))`,
        params: [...params, type, JSON.stringify(rule.where)],
      });
    }
    return {
      sql: `(${parts.map((part) => part.sql).join(" OR ")})`,
      params: parts.flatMap((part) => part.params),
    };
  }

  /** `draftScope`, refusing someone who may see none. */
  protected requireDrafts(p: Principal, type: string): { sql: string; params: string[] } {
    const scope = this.draftScope(p, type);
    if (!scope) this.require(p, `content:readDrafts:${type}`, `see ${type} drafts`);
    return scope ?? { sql: "1 = 0", params: [] };
  }

  protected require(p: Principal, permission: Permission, action: string, doc?: Origin): void {
    if (!this.holds(p, permission, doc)) {
      const unattended =
        (p.kind === "agent" || p.kind === "plugin") && this.isSensitive(permission);
      this.recordSecurity({
        action: "request.denied",
        principalId: p.id,
        forId: p.for?.id,
        target: permission,
        summary: `Not allowed to ${action}`,
      });
      if (unattended) throw new ContentFlurryError("CF-AUTH009", { principal: p.name, action });
      const limit = this.limitOn(p, permission, doc);
      if (p.id.startsWith(keyIdPrefix))
        throw new ContentFlurryError("CF-API002", {
          principal: p.name,
          action,
          reason:
            limit === "person"
              ? "the person who made it can't do that either"
              : limit === "paused"
                ? "it has ended"
                : "it isn't something this key allows",
        });
      if (limit)
        throw new ContentFlurryError("CF-AUTH011", {
          principal: p.name,
          action,
          reason: {
            paused: "it's paused",
            reach: "it's outside the roles Claude is limited to on this site",
            person: "the person it's working for can't do that either",
          }[limit],
        });
      const [area, , type] = permission.split(":");
      if (area === "content" && type && this.roleTypes().includes(type) && !this.typeChoice(type))
        throw new ContentFlurryError("CF-AUTH006", { principal: p.name, action, type });
      throw new ContentFlurryError("CF-AUTH001", { principal: p.name, action, permission });
    }
    if (this.isSensitive(permission)) this.confirmed(p, action);
  }

  /**
   * For changes to who has access, what code runs, or that can't be taken back: allowed, and the
   * person proved who they are in the last few minutes. It's checked here, with the permission, so
   * no page or route can forget it. Taking access away from a session or a plugin doesn't ask, so
   * stopping trouble is never slower.
   */
  protected requireConfirmed(p: Principal, permission: Permission, action: string): void {
    this.require(p, permission, action);
    this.confirmed(p, action);
  }

  protected confirmed(p: Principal, action: string): void {
    if (this.confirmChanges && p.confirmed === false)
      throw new ContentFlurryError("CF-AUTH008", { action });
  }

  /** Whether the owner or an admin chose to ask for a passkey before this. */
  protected isSensitive(permission: Permission): boolean {
    if (!/^(content:(publish|delete):|theme:activate$)/.test(permission)) return false;
    return Boolean(
      this.db.prepare("SELECT 1 FROM sensitive_actions WHERE action = ?").get(permission),
    );
  }

  /**
   * The actions that can be made to ask for a passkey: publishing and trashing each kind of content,
   * changing the design or site settings, and switching the theme. Changes to people, roles,
   * plugins, Claude and backups always ask, and aren't here, so nobody can turn that off.
   */
  sensitiveActions(p: Principal): { action: Permission; asks: boolean }[] {
    this.require(p, "principals:manage", "see which actions ask for a passkey");
    const singletons = Object.keys(this.types).filter(
      (t) => this.types[t]?.kind === "singleton" && !this.privateTypes.has(t),
    );
    return [
      ...this.roleTypes().flatMap((t) => [`content:publish:${t}`, `content:delete:${t}`]),
      ...singletons.map((t) => `content:publish:${t}`),
      "theme:activate",
    ].map((action) => ({ action, asks: this.isSensitive(action) }));
  }

  /**
   * Choose which of those ask for a passkey. An action that does is for people only: Claude and
   * plugins can't confirm, so they leave it to someone who can.
   */
  setSensitiveActions(p: Principal, actions: readonly Permission[]): void {
    this.requireConfirmed(p, "roles:manage", "choose which actions ask for a passkey");
    const now = this.sensitiveActions(p);
    const unknown = actions.find((a) => !now.some((n) => n.action === a));
    if (unknown) throw new ContentFlurryError("CF-DOC001", { what: "action", id: unknown });
    const on = now.filter((n) => !n.asks && actions.includes(n.action)).map((n) => n.action);
    const off = now.filter((n) => n.asks && !actions.includes(n.action)).map((n) => n.action);
    if (!on.length && !off.length) return;
    this.tx(() => {
      for (const a of on)
        this.db
          .prepare("INSERT INTO sensitive_actions (action, decided_at) VALUES (?, ?)")
          .run(a, this.now());
      for (const a of off) this.db.prepare("DELETE FROM sensitive_actions WHERE action = ?").run(a);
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
  confirmBefore(p: Principal, permissions: readonly Permission[], action: string): void {
    if (permissions.some((x) => this.isSensitive(x))) this.confirmed(p, action);
  }

  protected load(id: string, which: "head" | "published"): Doc {
    const row = this.row(id);
    const versionId =
      which === "published"
        ? row.published_version_id
        : (row.draft_version_id ?? row.published_version_id);
    if (!versionId) throw new ContentFlurryError("CF-DOC001", { what: row.type, id });
    return {
      id: row.id,
      type: row.type,
      locale: row.locale,
      status: row.status,
      audience: row.audience,
      slug: row.slug,
      versionId,
      data: this.versionData(versionId),
      publishedVersionId: row.published_version_id,
      draftVersionId: row.draft_version_id,
      createdBy: row.created_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
