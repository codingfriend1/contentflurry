import { asking, type Checks } from "@contentflurry/collections";
import { type Records, recordsOf, singleOf } from "@contentflurry/query";
import { type ContentType, startingData } from "@contentflurry/schema";
import { type AbilityName, type SiteAbility, siteAbilities } from "../../access/abilities.ts";
import type { Action } from "../../access/action.ts";
import { type CheckName, siteChecks } from "../../access/checks.ts";
import { confirmMinutes, type Principal } from "../../access/principal.ts";
import {
  asksToConfirm,
  covers,
  type DataPermission,
  decide,
  isData,
  type Operation,
  type Permission,
  published,
  type Table,
  type Told,
  type Use,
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
  type SiteRole,
  siteJob,
  tableFor,
} from "../../collections/asking.ts";
import { itemFields, KindViews, type Stage } from "../../collections/kinds.ts";
import { htmlBlocksIn } from "../../content/html-blocks.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { keyIdPrefix } from "../api-keys.ts";
import { Decisions } from "../decisions.ts";
import type { BrokerHost } from "../members.ts";
import type { PlainItem } from "../plain-kinds.ts";
import { AbilityUses } from "../staff/ability-uses.ts";
import { stopped, stoppedPerson } from "../staff/checks.ts";
import { RoleAssignments } from "../staff/role-assignments.ts";
import { type RoleHost, Roles } from "../staff/roles.ts";
import { SensitiveActions } from "../staff/sensitive-actions.ts";
import { originOf } from "./helpers.ts";
import { Store } from "./store.ts";
import type { Data, Doc, DocRow, Origin } from "./types.ts";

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

/**
 * Refusing what someone may not do. Every public method of the broker asks here first (invariant 2).
 * `decisions` works out the answer, and this refuses, asks for a passkey and writes it in the activity log.
 */
export abstract class Access extends Store {
  /** What someone's roles let them do. */
  protected readonly decisions = new Decisions({
    db: this.db,
    types: this.types,
    peopleFields: this.peopleFields,
    permissionsOf: (role) => this.permissionsOf(role),
    withRoles: (roles) => this.withRoles(roles),
    titleOf: (type) => this.titleOf(type),
    row: (id) => this.row(id),
    plainItem: (id) => this.plainItem(id),
    dataNow: (id, live) => this.dataNow(id, live),
    versionData: (id) => this.versionData(id),
    changed: (...versions) => this.changed(...versions),
    isSensitive: (op, on) => this.isSensitive(op, on),
  });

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
    return asks && Boolean(person) && this.decisions.holds(person as Principal, "write", table);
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
      !stoppedPerson(this.context(), id) &&
      this.decisions.holds(this.knownPerson(id), "write", "settings")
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
   * Who looks after a kind: people, in the admin, or the plugin that brings it. It only decides where
   * the admin lists it. Who may see it is up to roles, and whether it's private to `isCollected`.
   */
  managedBy(type: string): "admin" | "plugin" {
    return this.pluginDefs.get(type)?.managedBy ?? "admin";
  }

  /** Whether a plugin keeps this kind private, such as the messages its form collects: never published. */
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
            return !isForPeopleOnly(asker, on) && this.decisions.holdsRecord(asker, op, on, record);
          },
          fields: (q, op, on, record) => this.decisions.recordFields(q, op, on, record),
          asks: (q, op, on, record, changed) =>
            !this.approvedFor(q, op, on) &&
            ((q.kind !== "system" && asksAlways(on, op, record, changed)) ||
              this.isSensitive(op, on) ||
              asksToConfirm(
                this.decisions.withLocked(q),
                op,
                on,
                record,
                collectionDef(on),
                changed,
              )),
          confirm: (q, action) => {
            // Nobody is there to confirm for Claude, a key or a plugin, so it's for people only.
            if (q.kind === "agent" || q.kind === "plugin")
              throw new ContentFlurryError("CF-AUTH009", { principal: q.name, action });
            this.confirmed(q, action);
          },
          denied: (q, op, on, action) => this.denied(q, op, on, action),
          opens: (q, op, on, whose) =>
            this.decisions.openFor(this.approvedFor(q, op, on) ?? q, op, on, whose),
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
    const action =
      stage === "live"
        ? `read ${this.one(type)}`
        : stage === "drafts"
          ? `see ${this.one(type)} drafts`
          : `see ${this.one(type)} in the trash`;
    const item = (row: Readonly<Record<string, unknown>> = {}): DocRow =>
      ({
        ...row,
        type,
        agentId: row.agentId ?? undefined,
        forGroup: row.forGroup ?? undefined,
      }) as DocRow;
    const checks: Checks<Principal> = {
      holds: (q, _op, _on, record) => {
        if (!record) return this.decisions.holds(q, op, type);
        const row = item(record.data);
        return (
          this.decisions.holds(q, op, type, row) &&
          (stage !== "live" || this.decisions.opens(q, row))
        );
      },
      // The same fields as every item that leaves the broker (`view`).
      fields: (q, _op, _on, record) =>
        this.decisions.readable(q, item(record.data), stage === "live"),
      confirm: () => {},
      refused: (q) => this.denied(q, op, type, action),
      opens: (q) => this.decisions.kindOpens(q, op, type, stage),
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
          ? this.decisions.holds(q, seeing(op), type, item(record.data), {
              data: record.data as Data,
            })
          : this.decisions.holds(q, seeing(op), type),
      fields: (q, op, _on, record) =>
        op === "see"
          ? this.decisions.readable(q, item(record.data), false, record.data as Data)
          : this.decisions.fieldsOf(q, item(record.data), record.data as Data).edit,
      confirm: () => {},
      refused: (q, op) => this.denied(q, seeing(op), type, `${seeing(op)} ${this.one(type)}`),
      opens: (q) => this.decisions.plainOpens(q, type),
    };
  }

  /** The site's collections, asked as one of its own jobs, which can do only what that job's role opens. */
  asRole(role: SiteRole): { content: Content } {
    return this.asPerson(siteJob(role));
  }

  /** Whether `p` may do this, so a page can leave out what would be refused (see `Decisions.may`). */
  may(p: Principal, op: Operation, on: string | { id: string }): boolean {
    return this.decisions.may(p, op, on);
  }

  /** Whether `p` could make a new item of this kind, before anything is written in it. */
  mayCreate(p: Principal, type: string): boolean {
    return this.decisions.mayCreate(p, type);
  }

  /** Whether `p` can see a field on every item they can open, so a list can show it or filter by it. */
  sees(p: Principal, type: string, field: string, live = false): boolean {
    return this.decisions.sees(p, type, field, live);
  }

  /** What an item says, without what's sensitive in it: all that a page, a theme or a search gets. */
  withoutSensitive(type: string, data: Data): Data {
    return this.decisions.withoutSensitive(type, data);
  }

  /** The item, when it's of a kind that's never published. Those are kept by a later layer. */
  protected plainItem(_id: string): PlainItem | null {
    return null;
  }

  /** HTML blocks already in an item may stay or go; adding or changing one takes a permission. */
  protected checkHtml(p: Principal, before: Data, after: Data): void {
    const had = new Set(htmlBlocksIn(before));
    if (htmlBlocksIn(after).some((html) => !had.has(html)))
      this.allow(p, "add or change an HTML block");
  }

  /** A document with only the fields `p` can read. Everything that leaves the broker goes through here. */
  protected view(p: Principal, doc: Doc, row = this.row(doc.id)): Doc {
    const read = this.decisions.readable(p, row, doc.versionId === doc.publishedVersionId);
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
    const now = this.decisions.fieldsOf(p, row, before);
    const then = this.decisions.fieldsOf(p, row, after);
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

  /** A new item. Without a title nobody could tell it apart, so a role that can't write one can't start items. */
  protected checkCreate(p: Principal, type: string, data: Data): void {
    const refuse = (reason: string) =>
      this.refuse(p, type, `create this ${this.one(type)}`, reason);
    const item = { type, ...originOf(p) };
    const { edit } = this.decisions.fieldsOf(p, item, data);
    const making = this.decisions.makes(type);
    for (const q of this.decisions.everyone(p)) {
      if (!this.decisions.permissionsFor(q, making, item, { data }).length)
        refuse(
          `it isn't one your role covers yet${conditionFields(this.decisions.permissionsAbout(q, making, type), this.types[type])}`,
        );
      const possible = this.decisions.permissionsAbout(q, "write", type);
      // What every new item starts with isn't something they wrote.
      const started = startingData(this.typeDef(type));
      for (const field of new Set([this.titleOf(type), ...this.changed(type, started, data)])) {
        const def = this.types[type]?.fields[field];
        if (def?.bySite && !this.decisions.siteSets(q, type))
          refuse(`“${def.label ?? field}” is set by the site, never by hand`);
        if (!covers(this.decisions.openTo(q, type, possible, "write"), field))
          refuse("it needs a field your role doesn't open");
        if (!covers(edit, field))
          refuse(`it isn't one your role covers yet${conditionFields(possible, this.types[type])}`);
      }
    }
  }

  protected checkWaiting(p: Principal, row: DocRow): void {
    const reason = this.decisions.othersWaiting(p, row);
    if (reason) this.refuse(p, row.type, `publish this ${this.one(row.type)}`, reason);
  }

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

  /**
   * Refuse unless `p` may do this (see `Action`). It's checked here, behind every page, route and
   * tool, so none of them can forget it. A sensitive action may also ask for a passkey.
   */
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
      this.decisions.who(p),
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
    if (!this.decisions.holds(p, verb, on, doc)) throw this.denied(p, verb, on, action, doc);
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
    const stoppedBy = this.decisions.stoppedBy(p, verb, on, doc);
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
