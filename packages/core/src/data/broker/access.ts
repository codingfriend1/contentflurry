import { asking, type Checks } from "@contentflurry/collections";
import { type Records, recordsOf, singleOf } from "@contentflurry/query";
import { type ContentType, isCollection, linksTo, startingData } from "@contentflurry/schema";
import { type AbilityName, type SiteAbility, siteAbilities } from "../../access/abilities.ts";
import type { Action } from "../../access/action.ts";
import { type CheckName, siteChecks } from "../../access/checks.ts";
import { confirmMinutes, type Principal } from "../../access/principal.ts";
import {
  about,
  all,
  asksToConfirm,
  covers,
  type DataPermission,
  decide,
  type Facts,
  type Fields,
  fieldsIn,
  fitsAsker,
  isData,
  linkOf,
  may,
  type Operation,
  opening,
  type Permission,
  published,
  reserved,
  type Table,
  type Told,
  type Use,
  type Who,
  within,
} from "../../access/role.ts";
import { fixedRoles, isFixed, visitorsAlways, visitorsRole } from "../../access/starting-roles.ts";
import { signInsFor } from "../../accounts/accounts.ts";
import {
  askedEachTime,
  asksAlways,
  type Content,
  collectionDef,
  contentAs,
  isForPeopleOnly,
  lockedPermissions,
  type SiteRole,
  siteJob,
  tableFor,
} from "../../collections/asking.ts";
import { itemFields, KindViews, type Stage } from "../../collections/kinds.ts";
import { builtInTypes } from "../../content/built-in-types.ts";
import { htmlBlocksIn } from "../../content/html-blocks.ts";
import { pluginKind } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { keyIdPrefix } from "../api-keys.ts";
import type { BrokerHost } from "../members.ts";
import { AbilityUses } from "../staff/ability-uses.ts";
import { stopped, stoppedPerson } from "../staff/checks.ts";
import { RoleAssignments } from "../staff/role-assignments.ts";
import { type RoleHost, Roles } from "../staff/roles.ts";
import { SensitiveActions } from "../staff/sensitive-actions.ts";
import { originOf, type Where } from "./helpers.ts";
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
function conditionFields(
  permissions: readonly DataPermission[],
  def: ContentType | undefined,
): string {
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
  protected readonly signIns = signInsFor({
    // Asked again each time, as the sign-in job, which opens only these.
    sessions: askedEachTime(() => this.asRole("sign-in").content.sessions),
    passkeys: askedEachTime(() => this.asRole("sign-in").content.passkeys),
    now: () => this.now(),
    confirmMinutes,
  });

  /** The roles people, teams, Claude and keys can be given. */
  readonly roles = new Roles(this.roleHost());

  /** Who holds which roles, and who is in which team. */
  protected readonly roleAssignments = new RoleAssignments({
    ...this.roleHost(),
    roles: this.roles,
  });

  /** What every subject with a class of its own is given. */
  protected context(): BrokerHost {
    return {
      db: this.db,
      now: () => this.now(),
      allow: (p, action) => this.allow(p, action),
      able: (p, ability, use) => this.able(p, ability, use),
      change: (run) => this.change(run),
      tx: (fn) => this.tx(fn),
      audit: (...line) => this.audit(...line),
      asPerson: (p) => this.asPerson(p),
      asRole: (role) => this.asRole(role),
    };
  }

  /** How often each ability was used, for the caps on it. */
  private readonly abilityUses = new AbilityUses(this.db);

  /** The actions someone who runs the site chose to ask for a passkey before. */
  readonly sensitiveActions = new SensitiveActions({
    ...this.context(),
    types: () => this.types,
    isCollected: (type) => this.isCollected(type),
    confirmed: (p, action) => this.confirmed(p, action),
  });

  protected roleHost(): RoleHost {
    return {
      ...this.context(),
      types: () => this.types,
      typeDef: (type) => this.typeDef(type),
      changed: (tags) => this.emitTags(tags),
      peopleFields: () => this.peopleFields,
      held: (p) => (p.kind === "system" ? null : (this.principal(p).permissions ?? [])),
    };
  }

  /**
   * Helpers that may make one change a person approved, for as long as the site makes it: the table it's
   * in. Kept here, keyed by the very object, so no code can claim one by writing it on a principal.
   */
  private readonly approved = new WeakMap<Principal, string>();

  /** Run `make` as `p`, with one approved change to `table` open to it, and nothing after. */
  protected withApproval<T>(p: Principal, table: string, make: (q: Principal) => T): T {
    const q = { ...p };
    this.approved.set(q, table);
    try {
      return make(q);
    } finally {
      this.approved.delete(q);
    }
  }

  /** Whether `p`, an AI helper or a key, may ask the person it works for to approve a change to `table`. */
  mayAskFor(p: Principal, table: string): boolean {
    if (p.kind !== "agent" || !p.for || p.paused) return false;
    const asks = this.withRoles(p.roles ?? []).permissions.some(
      (s) => isData(s) && s.needsApproval && s.tables.includes(table),
    );
    const person = p.within?.find((q) => q.kind === "user");
    return asks && Boolean(person) && this.holds(person as Principal, "write", table);
  }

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
      this.roleAssignments.set(id, roles);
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
        ...this.withRoles(this.roleAssignments.by(id)),
        paused: row.pausedAt !== null,
        ...(key && !key.publishes ? { draftsOnly: true } : {}),
        ...(worksFor
          ? { for: { id: worksFor }, within: [this.knownPerson(worksFor)] }
          : { within: [] }),
      };
    }
    if (row.kind !== "user") return { ...defaults, ...base };
    // Looked up each time, so it takes effect at once and nothing has to run when an end date comes.
    if (stopped(row, this.now())) return nothing;
    return { ...base, ...this.withRoles(this.roleAssignments.all(id)) };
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
    return this.asRole("sign-in").content.apiKeys.get({ principalId: id });
  }

  // ---------- webhooks ----------

  /** Whether whoever set a webhook up can still manage the site. Like a key, it doesn't outlast them. */
  protected makerManages(id: string): boolean {
    return (
      !stoppedPerson(this.context(), id) && this.holds(this.knownPerson(id), "write", "settings")
    );
  }

  // ---------- roles ----------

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
    if (role === visitorsRole) return [...(row?.permissions ?? []), ...visitorsAlways.permissions];
    return row?.permissions ?? [];
  }

  /** What a role opens, for a plugin that has to stay within it. */
  openedBy(role: string): readonly Permission[] {
    return this.permissionsOf(role);
  }

  /**
   * Someone with what their roles open. Their people fields are read from the database, never taken from
   * `p`, and only when a permission asks about them. An agent has none of its own, so a permission with
   * `asker` never opens anything for it.
   */
  private who(p: Principal): Who {
    // One that needs approval opens nothing by itself (`mayAskFor`).
    const permissions = (p.permissions ?? this.withRoles(p.roles ?? []).permissions).filter(
      (s) => !isData(s) || !s.needsApproval,
    );
    if (!permissions.some((s) => s.asker !== undefined)) return { id: p.id, permissions };
    const row =
      p.kind === "user" ? this.db.principals.find({ id: p.id }).only("fields").first() : null;
    const who = {
      id: p.id,
      permissions,
      fields: row?.fields ?? {},
      people: { fields: this.peopleFields },
    };
    // Left out here, so nothing that reads `permissions` can count one that doesn't fit them.
    return { ...who, permissions: permissions.filter((s) => fitsAsker(s, who)) };
  }

  /**
   * Whether what's live of this kind is for anyone to read: it can be published, and the Visitors role
   * opens it. A kind that's never published stays closed, whatever that role says.
   */
  private isPublic(on: string): boolean {
    const def = this.types[on];
    const published =
      Boolean(def?.route || def?.drafts) || Object.hasOwn(builtInTypes, on) || on === "images";
    return (
      published &&
      this.permissionsOf(visitorsRole).some(
        (s) =>
          isData(s) &&
          (s.can as readonly string[]).includes("see") &&
          (s.tables.includes(all) || s.tables.includes(on)),
      )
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
  protected seenSql(p: Principal, type: string, as = "d"): Where {
    const at = as ? `${as}.` : "";
    const open = {
      sql: `${at}audience IN (SELECT value FROM json_each(?))`,
      params: [JSON.stringify(this.audiencesOf(p, type))],
    };
    const group = this.groupSql(p, type, as);
    return group
      ? { sql: `${open.sql} AND ${group.sql}`, params: [...open.params, ...group.params] }
      : open;
  }

  /** SQL for the items kept for groups `p` is in, on a table called `as`, or null when groups don't limit them. */
  protected groupSql(p: Principal, type: string, as = "d"): Where | null {
    if (!p.member || !this.byGroup(p, type)) return null;
    const at = as ? `${as}.` : "";
    return {
      sql: `(${at}for_group IS NULL OR ${at}for_group IN (SELECT value FROM json_each(?)))`,
      params: [JSON.stringify(p.groups ?? [])],
    };
  }

  /** Whether `p` can see a field on every item they can open, so a list can show it or filter by it. */
  sees(p: Principal, type: string, field: string, live = false): boolean {
    if (field === this.titleOf(type) || field === "slug") return true;
    const def = this.types[type]?.fields[field];
    return this.everyone(p).every((q) => {
      const some = about(this.who(q), "read", type);
      // What's public is no way round a field that has to be named.
      const apart = def?.sensitive || (def?.explicit && (this.isCode(q) || !live));
      if (apart && !some.length) return false;
      const byName = this.byName(q, type, "see").includes(field);
      // Whatever opens some of the items, something else may open the field on all of those.
      return some.every((one) => {
        const when = live && one.if === true ? { [published]: true } : one.if;
        const look = { ...one, can: ["see"], tables: [type], fields: [field], if: when } as const;
        return this.who(q).permissions.some(
          (other) =>
            isData(other) && within(look, other) && (!byName || other.fields?.includes(field)),
        );
      });
    });
  }

  /** The sensitive fields of a type. */
  protected sensitiveIn(type: string): string[] {
    const { fields = {} } = this.types[type] ?? {};
    return Object.keys(fields).filter((name) => fields[name]?.sensitive);
  }

  /** The fields of a type with words from outside, which a role has to name. */
  private explicitIn(type: string): string[] {
    const { fields = {} } = this.types[type] ?? {};
    return Object.keys(fields).filter((name) => fields[name]?.explicit);
  }

  /** Whether `p` is code: an AI helper, a key or a plugin. */
  private isCode(p: Principal): boolean {
    return p.kind === "agent" || p.kind === "plugin";
  }

  /**
   * The fields that a permission for `all` doesn't open to `p`, so it has to name them (D-228). A person
   * has what their role says. What the site does by itself may save them, and never shows them.
   */
  private byName(p: Principal, type: string, op: "see" | "write"): string[] {
    const free = p.kind === "user" || (p.kind === "system" && op === "write");
    // Words from outside are for the Owner, a Manager and the site itself, or a role that names them.
    const all = p.kind === "system" || Boolean(p.roles?.some(isFixed));
    return [...(free ? [] : this.sensitiveIn(type)), ...(all ? [] : this.explicitIn(type))];
  }

  private openTo(
    p: Principal,
    type: string,
    permissions: readonly Permission[],
    op: "see" | "write",
  ): Fields {
    const fields = this.types[type]?.fields ?? {};
    const every = Object.keys(fields);
    const open = fieldsIn(permissions, op, { every, named: this.byName(p, type, op) });
    // What only the site knows, such as who sent something, is never sent in a request.
    const bySite =
      op === "write" && !this.siteSets(p, type) ? every.filter((n) => fields[n]?.bySite) : [];
    if (!bySite.length) return open;
    return (open === "all" ? every : open).filter((name) => !bySite.includes(name));
  }

  /** Whether `p` is what sets a type's `bySite` fields: the site itself, or the plugin the type is from. */
  private siteSets(p: Principal, type: string): boolean {
    return (
      p.kind === "system" ||
      (p.kind === "plugin" && type.startsWith(pluginKind(p.id.replace(/^plugin:/, ""), "")))
    );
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
    return isCollection(this.types[row.type]) && this.holds(p, "share", row.type, row);
  }

  /** Whether a plugin keeps this kind to itself, such as the messages its form collects. */
  isCollected(type: string): boolean {
    return this.collectedTypes.has(type);
  }

  /** The site's collections, asked as this person: every request is checked by their roles (D-253). */
  asPerson(p: Principal): { content: Content } {
    return {
      content: contentAs(
        {
          holds: (q, op, on, record) => {
            // A change the person it works for approved with their passkey is as if they made it.
            const person = this.approvedFor(q, op, on);
            const asker = person ?? q;
            return !isForPeopleOnly(asker, on) && this.holdsRecord(asker, op, on, record);
          },
          fields: (q, op, on, record) =>
            this.everyone(q)
              .map((r) =>
                fieldsIn(opening(this.withLocked(r), op, on, record, collectionDef(on)), op),
              )
              .reduce(inBoth),
          asks: (q, op, on, record, changed) =>
            !this.approvedFor(q, op, on) &&
            ((q.kind !== "system" && asksAlways(on, op, record, changed)) ||
              this.isSensitive(op, on) ||
              asksToConfirm(this.withLocked(q), op, on, record, collectionDef(on), changed)),
          confirm: (q, action) => {
            // Nobody is there to confirm for Claude, a key or a plugin, so it's for people only.
            if (q.kind === "agent" || q.kind === "plugin")
              throw new ContentFlurryError("CF-AUTH009", { principal: q.name, action });
            this.confirmed(q, action);
          },
          denied: (q, op, on, action) => this.denied(q, op, on, action),
          opens: (q, op, on, whose) => this.openFor(q, op, on, whose),
          check: (name, row, before) => {
            if (name === "roles") this.roles.check(row, before);
          },
          rows: (name) => recordsOf(this.db[tableFor(name)] as never),
          single: (name) => singleOf(this.db[tableFor(name)] as never),
        },
        p,
      ),
    };
  }

  private kindViews?: KindViews;

  /**
   * A kind of content's items as `p` may read them: what's `live`, or the `drafts` people work on.
   * Each item is checked like any collection's records, by the same permissions as the rest of the
   * broker, and what visitors can't open stays out (D-253). Only for reading, for now.
   */
  asKind(p: Principal, type: string, stage: Stage = "live"): Records<Record<string, unknown>> {
    const def = this.typeDef(type);
    const op = stage === "live" ? "read" : "see";
    const action = stage === "live" ? `read ${this.one(type)}` : `see ${this.one(type)} drafts`;
    const item = (row: Readonly<Record<string, unknown>> = {}): DocRow =>
      ({
        ...row,
        type,
        agentId: row.agentId ?? undefined,
        forGroup: row.forGroup ?? undefined,
      }) as DocRow;
    const checks: Checks<Principal> = {
      holds: (q, _op, _on, record) => {
        if (!record) return this.holds(q, op, type);
        const row = item(record.data);
        return this.holds(q, op, type, row) && (stage === "drafts" || this.opens(q, row));
      },
      // The same fields as every item that leaves the broker (`view`).
      fields: (q, _op, _on, record) => this.readable(q, item(record.data), stage === "live"),
      confirm: () => {},
      refused: (q) => this.denied(q, op, type, action),
      opens: (q) => this.kindOpens(q, op, type, stage),
    };
    this.kindViews ??= new KindViews(this.db);
    return asking(
      checks,
      p,
      type,
      { always: itemFields },
      this.kindViews.records(type, def, stage),
    );
  }

  /**
   * Which items of a kind `p` may ask about, as conditions on its records, so a list's limit counts
   * only those. What a condition can't say, such as a link to another item, opens them all here, and
   * each item found is still checked.
   */
  private kindOpens(
    p: Principal,
    op: "read" | "see",
    type: string,
    stage: Stage,
  ): readonly Record<string, unknown>[] | "all" {
    const each = this.everyone(p).map((q) => this.kindOpensAlone(q, op, type, stage));
    const limited = each.filter((opens) => opens !== "all");
    const [only] = limited;
    let opens = limited.length === 0 ? [{}] : limited.length === 1 && only ? only : null;
    if (!opens) return "all";
    if (stage === "live") {
      // What's live for members, a team or a group is for those who can open it.
      const audience = { $in: [...this.audiencesOf(p, type)] };
      opens = opens.map((one) => ({ ...one, audience }));
      if (this.groupSql(p, type))
        opens = opens.flatMap((one) => [
          { ...one, forGroup: { $exists: false } },
          { ...one, forGroup: { $in: [...(p.groups ?? [])] } },
        ]);
    }
    return opens;
  }

  /**
   * How the items of a kind that's never published are asked, in the table each is kept in (D-255): by
   * the same permissions as all content. None of them is live, so reading one is seeing it.
   */
  protected plainChecks(type: string): Checks<Principal> {
    const item = (row: Readonly<Record<string, unknown>> = {}): Origin & { type: string } => ({
      type,
      id: String(row.id ?? ""),
      createdBy: String(row.createdBy ?? ""),
      agentId: typeof row.agentId === "string" ? row.agentId : null,
    });
    const seeing = (op: Operation): Operation => (op === "read" ? "see" : op);
    return {
      holds: (q, op, _on, record) =>
        record
          ? this.holds(q, seeing(op), type, item(record.data), { data: record.data as Data })
          : this.holds(q, seeing(op), type),
      fields: (q, op, _on, record) =>
        op === "see"
          ? this.readable(q, item(record.data), false, record.data as Data)
          : this.fieldsOf(q, item(record.data), record.data as Data).edit,
      confirm: () => {},
      refused: (q, op) => this.denied(q, seeing(op), type, `${seeing(op)} ${this.one(type)}`),
      opens: (q) => this.plainOpens(q, type),
    };
  }

  /**
   * Which items of a kind that's never published `p` may see, as conditions on the table it's kept in.
   * None of them is live, so a condition that needs it to be opens none.
   */
  protected plainOpens(p: Principal, type: string): readonly Record<string, unknown>[] | "all" {
    const opens = this.kindOpens(p, "see", type, "drafts");
    if (opens === "all") return opens;
    return opens.flatMap(({ published, ...rest }) => (published === true ? [] : [rest]));
  }

  private kindOpensAlone(
    p: Principal,
    op: "read" | "see",
    type: string,
    stage: Stage,
  ): readonly Record<string, unknown>[] | "all" {
    if (this.holdsAlone(p, op, type)) return "all";
    if (this.never(p, op, type) || this.types[type]?.single) return [];
    const def = this.types[type];
    const opens: Record<string, unknown>[] = [];
    for (const { whose, if: conditions } of this.permissionsAbout(p, op, type)) {
      const theirs = [{ createdBy: p.id }, { agentId: p.id }];
      const owners =
        whose === "any"
          ? [{}]
          : whose === "own"
            ? theirs
            : whose === "shared"
              ? [
                  ...theirs,
                  {
                    id: {
                      $in: this.db.shares
                        .find({ principalId: p.id })
                        .all()
                        .map((s) => s.documentId),
                    },
                  },
                ]
              : [{ createdBy: { $in: this.teamMembers(whose) } }];
      const { published: live, ...rest } = conditions === true ? {} : conditions;
      const wanted: Record<string, unknown> = {};
      if (live !== undefined) {
        if (stage === "live" && !live) continue;
        if (stage === "drafts") wanted.published = live;
      }
      for (const [name, value] of Object.entries(rest)) {
        const field = def?.fields[name];
        // A link, a list or a comparison is checked item by item.
        if (!field || "many" in field || (value !== null && typeof value === "object"))
          return "all";
        wanted[name] = value;
      }
      opens.push(...owners.map((owner) => ({ ...owner, ...wanted })));
    }
    return opens;
  }

  /** Everyone in the teams a permission names, such as `{ desk: ["news"] }`. */
  private teamMembers(teams: Readonly<Record<string, string | { $in: readonly string[] }>>) {
    return Object.entries(teams).flatMap(([kind, names]) =>
      this.db
        .ask<{ principalId: string }>(
          "SELECT m.principal_id FROM team_members m JOIN teams g ON g.id = m.team_id WHERE g.kind = ? AND g.name IN (SELECT value FROM json_each(?))",
          kind,
          JSON.stringify(typeof names === "string" ? [names] : names.$in),
        )
        .map((m) => m.principalId),
    );
  }

  /** The site's collections, asked as one of its own jobs, which can do only what that job's role opens. */
  asRole(role: SiteRole): { content: Content } {
    return this.asPerson(siteJob(role));
  }

  /**
   * Which records `p` may ask about, as conditions the database can check, so a list's limit counts
   * only those. A permission that can't be said that way, such as one about a team, opens them all
   * here: each record found is still checked, so that's only slower.
   */
  private openFor(
    p: Principal,
    op: Operation,
    on: string,
    whose: string | undefined,
  ): readonly Record<string, unknown>[] | "all" {
    const asker = this.approvedFor(p, op, on) ?? p;
    if (isForPeopleOnly(asker, on) || this.never(asker, op, on)) return [];
    const opening: Record<string, unknown>[] = [];
    for (const permission of about(this.withLocked(asker), op, on)) {
      const theirs =
        permission.whose === "any"
          ? {}
          : permission.whose === "own" && whose
            ? { [whose]: asker.id }
            : null;
      const plain =
        permission.if === true ||
        Object.entries(permission.if).every(
          ([field, value]) =>
            field !== "published" &&
            !field.includes(".") &&
            (value === null || typeof value !== "object"),
        );
      if (!theirs || !plain) return "all";
      const open = { ...(permission.if === true ? {} : permission.if), ...theirs };
      if (!Object.keys(open).length) return "all";
      opening.push(open);
    }
    return opening;
  }

  private holdsRecord(p: Principal, op: Operation, on: string, record?: Facts): boolean {
    return this.everyone(p).every(
      (q) => !this.never(q, op, on) && may(this.withLocked(q), op, on, record, collectionDef(on)),
    );
  }

  /** Their permissions, with the locked ones every person has. */
  private withLocked(p: Principal): Who {
    const who = this.who(p);
    if (p.kind !== "user") return who;
    return {
      ...who,
      permissions: [...who.permissions, ...lockedPermissions.flatMap((l) => l.permissions)],
    };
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
  private facts(row: Origin, as: Partial<Facts> = {}, live = false, type?: string): Facts {
    const { id = "" } = row;
    const { db } = this;
    const data = () => (id ? this.dataNow(id, live) : undefined);
    return {
      // What a condition such as `post.allowComments` looks at: the linked item as it's live, so a
      // change nobody published yet can't open anything.
      linked: (field) => {
        const to = type ? this.types[type]?.fields[field] : undefined;
        const linkedId = (as.data ?? data())?.[field];
        if (to?.kind !== "reference" || to.many || typeof linkedId !== "string") return undefined;
        const doc = db.documents
          .find({ id: linkedId, type: { $in: [...linksTo(to)] }, deletedAt: { $exists: false } })
          .first();
        if (!doc?.publishedVersionId) return undefined;
        return { data: this.versionData(doc.publishedVersionId), def: this.types[doc.type] };
      },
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

  /** Whether `p` can do this to a document, as it is or with the fields in `as`. Without one, to everything of its kind. */
  protected holds(
    p: Principal,
    op: Operation,
    on: string,
    doc?: Origin,
    as: Partial<Facts> = {},
  ): boolean {
    return this.everyone(p).every((q) => this.holdsAlone(q, op, on, doc, as));
  }

  private holdsAlone(
    p: Principal,
    op: Operation,
    on: string,
    doc?: Origin,
    as: Partial<Facts> = {},
  ): boolean {
    if (this.never(p, op, on)) return false;
    // What's live on the site is there for anyone, except that a plugin asks before it reads it.
    if (op === "read" && p.kind !== "plugin" && this.isPublic(on)) return true;
    return may(this.who(p), op, on, doc && this.facts(doc, as, op === "read", on), this.types[on]);
  }

  /** What's closed to someone whatever their roles say. */
  private never(p: Principal, op: Operation, on: string): boolean {
    if (p.paused) return true;
    if (p.kind === "user" || p.kind === "system") return false;
    // Nobody is there to confirm, so a sensitive action is for people only.
    if (this.isSensitive(op, on)) return true;
    if (p.kind === "plugin") return op === "share";
    // An AI helper or a key does what its role opens, within what its person can do: trashing, sharing
    // and switching the theme too. Which plugins run and what they're allowed, who has access, the
    // site's settings, backups and the activity log are for people (D-248).
    return (
      (op === "publish" && Boolean(p.draftsOnly)) ||
      ((op === "write" || op === "publish") && on === "plugins") ||
      (op !== "read" && (reserved as readonly string[]).includes(on))
    );
  }

  /**
   * Whether `p` may do this, so a page can leave out what would be refused. `on` is one item, or a
   * kind of content or part of the site, where it's enough that a role opens some of it. The action
   * itself checks again.
   */
  may(p: Principal, op: Operation, on: string | { id: string }): boolean {
    if (typeof on === "string")
      return this.everyone(p).every(
        (q) =>
          !this.never(q, op, on) &&
          (about(this.who(q), op, on).length > 0 || this.holdsAlone(q, op, on)),
      );
    const row = this.row(on.id);
    return (
      this.holds(p, op, row.type, row) && (op !== "publish" || this.othersWaiting(p, row) === null)
    );
  }

  /** HTML blocks already in an item may stay or go; adding or changing one takes a permission. */
  protected checkHtml(p: Principal, before: Data, after: Data): void {
    const had = new Set(htmlBlocksIn(before));
    if (htmlBlocksIn(after).some((html) => !had.has(html)))
      this.allow(p, "add or change an HTML block");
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
    op: Operation,
    on: string,
    doc?: Origin,
  ): "paused" | "role" | "person" | undefined {
    if (p.kind !== "agent") return undefined;
    if (p.paused) return "paused";
    if (!this.holdsAlone(p, op, on, doc)) return "role";
    return this.holds(p, op, on, doc) ? undefined : "person";
  }

  /** The permissions of their roles that are about doing this to a kind of content. */
  protected permissionsAbout(p: Principal, op: Operation, type: string): DataPermission[] {
    return about(this.who(p), op, type);
  }

  /** The ones that open this item, as it is now or as `data`. */
  protected permissionsFor(
    p: Principal,
    op: Operation,
    item: Origin & { type: string },
    as: Partial<Facts> = {},
  ): Permission[] {
    return opening(
      this.who(p),
      op,
      item.type,
      this.facts(item, as, op === "read", item.type),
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
  protected readable(
    p: Principal,
    item: Origin & { type: string },
    live: boolean,
    data?: Data,
  ): Fields {
    // Someone whose roles say nothing about its kind only gets what's public, which hides nothing.
    const hides = this.everyone(p).some((q) =>
      about(this.who(q), "read", item.type).some((s) => fieldsIn([s], "see") !== "all"),
    );
    const looking = live ? "read" : "see";
    // Words from outside are for anyone once they're live, except code, which needs them named.
    const shown =
      live && !this.everyone(p).some((q) => this.isCode(q)) ? this.explicitIn(item.type) : [];
    if (hides) {
      const read = this.fieldsOf(p, item, data, looking).read;
      return read === "all" ? read : [...new Set([...read, ...shown])];
    }
    // What's public doesn't include what's sensitive, or words from outside that aren't live.
    const apart = [...this.sensitiveIn(item.type), ...this.explicitIn(item.type)];
    const closed = apart
      .filter((name) => !shown.includes(name))
      .filter((name) =>
        this.everyone(p).some((q) => {
          const permissions = this.permissionsFor(q, looking, item, data ? { data } : {});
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
    row: Origin & { type: string },
    before: Data,
    after: Data,
    sent: readonly string[] = [],
  ): void {
    const refuse = (reason: string) =>
      this.refuse(p, row.type, `save this ${this.one(row.type)}`, reason);
    const label = (field: string) => `“${this.types[row.type]?.fields[field]?.label ?? field}”`;
    const now = this.fieldsOf(p, row, before);
    const then = this.fieldsOf(p, row, after);
    // Refused even when nothing changed, or sending guesses would reveal what a hidden field holds.
    if (sent.some((field) => !covers(now.read, field) && !covers(now.edit, field)))
      refuse("it includes a field your role doesn't open");
    for (const field of this.changed(row.type, before, after)) {
      if (!covers(now.edit, field))
        refuse(
          this.types[row.type]?.fields[field]?.bySite && covers(now.read, field)
            ? `${label(field)} is set by the site, never by hand`
            : covers(now.read, field)
              ? `your role can't change ${label(field)}`
              : "it changes a field your role doesn't open",
        );
      if (!covers(then.edit, field))
        refuse(`changing ${label(field)} would take it outside what your role covers`);
    }
  }

  /** What starting one takes. There's always one of a singleton, so its first version is a change. */
  protected makes(type: string): "create" | "write" {
    return this.types[type]?.single === true ? "write" : "create";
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
        const def = this.types[type]?.fields[field];
        if (def?.bySite && !this.siteSets(q, type))
          refuse(`“${def.label ?? field}” is set by the site, never by hand`);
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
  protected draftScope(p: Principal, type: string) {
    return this.scopeOf(p, "see", type);
  }

  /** The same for what's live, for whoever may only see some of that, such as a plugin. */
  protected liveScope(p: Principal, type: string) {
    return this.scopeOf(p, "read", type);
  }

  private scopeOf(p: Principal, op: "see" | "read", type: string): Where | null {
    const scopes = this.everyone(p).map((q) => this.scopeAlone(q, op, type));
    return scopes.some((scope) => !scope)
      ? null
      : {
          sql: `(${scopes.map((scope) => scope?.sql).join(" AND ")})`,
          params: scopes.flatMap((scope) => scope?.params ?? []),
        };
  }

  private scopeAlone(p: Principal, op: "see" | "read", type: string): Where | null {
    if (this.holdsAlone(p, op, type)) return { sql: "1 = 1", params: [] };
    const permissions = this.permissionsAbout(p, op, type);
    if (!permissions.length || this.never(p, op, type) || this.types[type]?.single === true)
      return null;
    const version =
      op === "see"
        ? "COALESCE(d.draft_version_id, d.published_version_id)"
        : "d.published_version_id";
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
      const own = Object.entries(rest).filter(([name]) => !linkOf(name));
      if (own.length)
        add(
          `cf_matches(?, ?, (SELECT data FROM versions WHERE id = ${version}))`,
          type,
          JSON.stringify(Object.fromEntries(own)),
        );
      // `post.allowComments`: the same question, about the linked item as it's live.
      for (const [name, wanted] of Object.entries(rest)) {
        const [via = "", inner = ""] = linkOf(name) ?? [];
        const to = this.types[type]?.fields[via];
        if (!via) continue;
        if (to?.kind !== "reference" || to.many) {
          add("1 = 0");
          continue;
        }
        // The linked item can be of any type the field names; each has the field, as `problem` checks.
        const each = linksTo(to).map(
          () =>
            `cf_matches(?, ?, (SELECT lv.data FROM documents ld JOIN versions lv ON lv.id = ld.published_version_id
            WHERE ld.type = ? AND ld.deleted_at IS NULL
              AND ld.id = (SELECT json_extract(data, '$.' || ?) FROM versions WHERE id = ${version})))`,
        );
        add(
          `(${each.join(" OR ")})`,
          ...linksTo(to).flatMap((t) => [t, JSON.stringify({ [inner]: wanted }), t, via]),
        );
      }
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
  /**
   * The person `p` works for, as if they made this change themselves, when they approved it with their
   * passkey (`withApproval`). Never for deleting.
   */
  private approvedFor(p: Principal, op: Operation, on: string): Principal | undefined {
    if (op === "delete" || this.approved.get(p) !== on) return undefined;
    const person = p.within?.find((q) => q.kind === "user");
    if (!person) throw new Error("An approval is for a helper working for someone.");
    return { ...person, confirmed: true };
  }

  protected allow(p: Principal, asked: Action | CheckName): void {
    const action: Action = typeof asked === "string" ? { ...siteChecks[asked], to: asked } : asked;
    const person = action.can !== "anyone" && this.approvedFor(p, action.can, action.table);
    if (person) {
      this.allow(person, action);
      return;
    }
    if (action.can !== "anyone") this.opened(p, action);
    if (action.person && p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: action.to,
        permission: "a person's account",
      });
    if (action.confirm) this.confirmed(p, action.to);
  }

  /**
   * The one check for an ability (D-254): whether a role of theirs opens it, within its limits. Each
   * refusal is in the activity log, and each use a cap counts is kept. `use` says what this one is.
   */
  protected able(
    p: Principal,
    ability: AbilityName,
    use: Omit<Use, "at"> = {},
  ): { tell: readonly Told[] } {
    const def: SiteAbility = siteAbilities[ability];
    const refuse = (reason: string) => {
      this.recordSecurity({
        action: "request.denied",
        principalId: p.id,
        forId: p.for?.id,
        target: `do ${ability}`,
        summary: `Not allowed to ${def.says}`,
      });
      return new ContentFlurryError("CF-AUTH017", { action: def.says, reason });
    };
    if (p.kind === "system") return { tell: [] };
    if (def.person && p.kind !== "user") throw refuse("only a person can, from their own account");
    const now = new Date(this.now());
    const decided = decide(
      this.who(p),
      ability,
      { ...use, at: now },
      {
        timeZone: this.zone(),
        used: (name, cap) => this.abilityUses.used(p, name, cap, now),
        table: (name) => this.types[name] as Table | undefined,
      },
      siteAbilities,
    );
    if (!decided.ok) throw refuse(decided.why);
    if (decided.confirm === "secondPerson")
      throw refuse(
        "someone else who may do it has to say yes first, which the site can't ask for yet",
      );
    if (decided.confirm === "passkey" || def.passkey) this.confirmed(p, def.says);
    if (!decided.counted) return { tell: decided.tell };
    this.abilityUses.record(p, ability, use, now);
    return { tell: decided.tell };
  }

  protected abstract zone(): string;

  private opened(p: Principal, asked: Exclude<Action, { can: "anyone" }>): void {
    const { can: verb, table: on, to: action, record: doc } = asked;
    const sensitive = this.isSensitive(verb, on);
    if (!this.holds(p, verb, on, doc)) throw this.denied(p, verb, on, action, doc);
    if (sensitive) this.confirmed(p, action);
  }

  /**
   * The error for a request `p` may not make, after it's written in the activity log. Every refusal
   * comes through here, from a method or from asking a collection, so each says the same why.
   */
  protected denied(p: Principal, verb: Operation, on: string, action: string, doc?: Origin): Error {
    this.recordSecurity({
      action: "request.denied",
      principalId: p.id,
      forId: p.for?.id,
      target: `${verb} ${on}`,
      summary: `Not allowed to ${action}`,
    });
    if (this.isSensitive(verb, on) && (p.kind === "agent" || p.kind === "plugin"))
      return new ContentFlurryError("CF-AUTH009", { principal: p.name, action });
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
      return new ContentFlurryError(key ? "CF-API002" : "CF-AUTH011", {
        principal: p.name,
        action,
        reason,
      });
    }
    return new ContentFlurryError("CF-AUTH001", {
      principal: p.name,
      action,
      permission: `${verb} ${on}`,
    });
  }

  private confirmed(p: Principal, action: string): void {
    if (this.confirmChanges && p.confirmed === false)
      throw new ContentFlurryError("CF-AUTH008", { action });
  }

  /** Whether someone who runs the site chose to ask for a passkey before this. */
  protected isSensitive(op: Operation, on: string): boolean {
    return this.sensitiveActions.asks(op, on);
  }

  /** See `SensitiveActions.before`. */
  confirmBefore(
    p: Principal,
    steps: readonly (readonly [Operation, string])[],
    action: string,
  ): void {
    this.sensitiveActions.before(p, steps, action);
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
