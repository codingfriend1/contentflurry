import { builtInTypes, type TypeDef } from "@contentflurry/schema";
import { confirmMinutes, isOwner, type Principal } from "../../access/principal.ts";
import {
  about,
  covers,
  type Fields,
  fieldsIn,
  type Item,
  may,
  opening,
  reserved,
  type Sentence,
  type Verb,
} from "../../access/role.ts";
import { fixedRoles, isFixed } from "../../access/starting-roles.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { keyIdPrefix } from "../api-keys.ts";
import { fixedFirst, hashToken, originOf, owns } from "./helpers.ts";
import { Store } from "./store.ts";
import type { Data, Doc, DocRow, FieldAccess, Origin } from "./types.ts";

/** Says which fields decide what a role covers, so someone knows what to fill in. */
function conditionFields(sentences: readonly Sentence[], def: TypeDef | undefined): string {
  const names = [...new Set(sentences.flatMap((s) => Object.keys(s.where ?? {})))].map(
    (f) => `“${def?.fields[f]?.label ?? f}”`,
  );
  return names.length ? ` (check ${names.join(" and ")})` : "";
}

/** What both lists open. */
const inBoth = (a: Fields, b: Fields): Fields =>
  a === "all" ? b : b === "all" ? a : a.filter((field) => b.includes(field));

/** Who may do what. Every public method of the broker asks here first (invariant 2). */
export abstract class Access extends Store {
  /** Load a stored principal with its roles, creating it on first use. */
  principal(defaults: Principal): Principal {
    const { id } = defaults;
    const row = this.db
      .prepare("SELECT kind, name, removed_at, paused_at, ends_at FROM principals WHERE id = ?")
      .get(id) as
      | {
          kind: Principal["kind"];
          name: string;
          removed_at: string | null;
          paused_at: string | null;
          ends_at: string | null;
        }
      | undefined;
    if (!row) {
      this.db
        .prepare("INSERT INTO principals (id, kind, name, created_at) VALUES (?, ?, ?, ?)")
        .run(id, defaults.kind, defaults.name, this.now());
      const roles = defaults.roles ?? (defaults.kind === "agent" ? ["claude"] : []);
      this.holdRoles(id, roles);
      return this.principal(defaults);
    }
    const base = { id, kind: row.kind, name: row.name };
    // Someone who was removed keeps their name (for the activity log) and nothing else.
    const nothing = { ...base, roles: [], sentences: [], paused: true };
    if (row.removed_at) return nothing;
    if (row.kind === "agent") {
      // A key always works for whoever made it. That's looked up here, whatever the caller says, so
      // nothing can use one without staying within its maker's access.
      const key = id.startsWith(keyIdPrefix) ? this.keyRow(id) : undefined;
      if (id.startsWith(keyIdPrefix) && (!key || key.expires_at <= this.now())) return nothing;
      const worksFor = key ? key.made_by : defaults.for?.id;
      return {
        ...base,
        ...this.withRoles(this.rolesHeldBy(id)),
        paused: row.paused_at !== null,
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
      : { id, kind: "user", name: "", roles: [], sentences: [] };
  }

  // ---------- keys for outside tools ----------

  private keyRow(id: string) {
    return this.db
      .prepare("SELECT made_by, expires_at, publishes FROM api_keys WHERE principal_id = ?")
      .get(id) as { made_by: string; expires_at: string; publishes: number } | undefined;
  }

  // ---------- webhooks ----------

  /** People only, even for an agent someone gave everything: webhooks and email send out news of the site. */
  protected runsSite(p: Principal, action: string): void {
    this.require(p, "manage", "settings", action);
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action,
        permission: "a person's account",
      });
  }

  /** Whether whoever set a webhook up can still manage the site. Like a key, it doesn't outlast them. */
  protected makerManages(id: string): boolean {
    return !this.stoppedPerson(id) && this.holds(this.knownPerson(id), "manage", "settings");
  }

  // ---------- roles ----------

  /** Every role someone holds, directly or through a group. */
  protected rolesOf(id: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT role FROM role_holders
         WHERE holder = ?1 OR holder IN (SELECT group_id FROM group_members WHERE principal_id = ?1)`,
      )
      .all(id) as { role: string }[];
    return fixedFirst(rows.map((r) => r.role));
  }

  /** The roles given to one person, agent or group itself. */
  protected rolesHeldBy(holder: string): string[] {
    const rows = this.db.prepare("SELECT role FROM role_holders WHERE holder = ?").all(holder) as {
      role: string;
    }[];
    return fixedFirst(rows.map((r) => r.role));
  }

  protected holdRoles(holder: string, roles: readonly string[]): void {
    this.db.prepare("DELETE FROM role_holders WHERE holder = ?").run(holder);
    for (const role of new Set(roles))
      this.db.prepare("INSERT INTO role_holders (holder, role) VALUES (?, ?)").run(holder, role);
  }

  /** What holding these roles adds up to. */
  protected withRoles(roles: readonly string[]): {
    roles: readonly string[];
    sentences: Sentence[];
  } {
    return { roles, sentences: roles.flatMap((role) => this.sentencesOf(role)) };
  }

  /** A role that was deleted opens nothing, so nobody keeps access by accident. */
  protected sentencesOf(role: string): readonly Sentence[] {
    if (isFixed(role)) return fixedRoles[role]?.sentences ?? [];
    const row = this.db.prepare("SELECT sentences FROM roles WHERE id = ?").get(role) as
      | { sentences: string }
      | undefined;
    return row ? (JSON.parse(row.sentences) as Sentence[]) : [];
  }

  private who(p: Principal): { id: string; sentences: readonly Sentence[] } {
    return { id: p.id, sentences: p.sentences ?? this.withRoles(p.roles ?? []).sentences };
  }

  /** The kinds of content a role can open: all of them, except the site's own settings. */
  roleTypes(): string[] {
    return Object.keys(this.types).filter((t) => !(reserved as readonly string[]).includes(t));
  }

  /** Whether what's live of this kind is for anyone to read: it has pages, or every page shows it. */
  private isPublic(type: string): boolean {
    return Boolean(this.types[type]?.route) || Object.hasOwn(builtInTypes, type);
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

  private roleRow(id: string): { name: string; description: string } | undefined {
    if (isFixed(id)) return fixedRoles[id];
    return this.db.prepare("SELECT name, description FROM roles WHERE id = ?").get(id) as
      | { name: string; description: string }
      | undefined;
  }

  protected roleExists(id: string): boolean {
    return this.roleRow(id) !== undefined;
  }

  /** What a role is called. Names of roles aren't secret, so anyone's page can show them. */
  roleLabel(id: string): string {
    return this.roleRow(id)?.name ?? "a deleted role";
  }

  roleAbout(id: string): string {
    return this.roleRow(id)?.description ?? "";
  }

  protected describeAccess(roles: readonly string[], groups: readonly string[]): string {
    return (
      [
        ...fixedFirst(roles).map((r) => this.roleLabel(r)),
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
      p.for !== undefined &&
      this.holds(p, "open", "admin") &&
      this.rolesOf(p.for.id).includes("owner")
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
    return this.holds(p, "see", type, doc);
  }

  protected opens(p: Principal, row: DocRow): boolean {
    return row.audience === "everyone" || this.seesMembersOnly(p, row.type, row);
  }

  /** Whether `p` can see a field on every item they can open, so a list can show it or filter by it. */
  sees(p: Principal, type: string, field: string): boolean {
    return (
      field === this.titleOf(type) ||
      field === "slug" ||
      this.everyone(p).every((q) =>
        about(this.who(q), "see", type).every((s) => covers(fieldsIn([s], "see"), field)),
      )
    );
  }

  /** Sharing is for people, and for whoever the item belongs to: a share can't be passed on. */
  protected mayShare(p: Principal, row: { type: string; created_by: string }): boolean {
    if (p.kind !== "user" || this.types[row.type]?.kind !== "collection") return false;
    const others = { created_by: "", type: row.type };
    return (
      (row.created_by === p.id && this.holds(p, "write", row.type, row)) ||
      // Someone limited to some fields or items can pass on only what they made.
      (this.holds(p, "write", row.type) && this.fieldsOf(p, others).edit === "all")
    );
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
   * One item, as a role looks at it, or with parts of it as they would be. What has to be looked up
   * is only looked up when a sentence asks for it.
   */
  private item(row: Origin, as: Partial<Item> = {}): Item {
    const { id = "" } = row;
    const shares = () =>
      (
        this.db.prepare("SELECT principal_id AS id FROM shares WHERE document_id = ?").all(id) as {
          id: string;
        }[]
      ).map((s) => s.id);
    const saved = () => (id ? this.headData(id) : undefined);
    return {
      by: row.agent_id ? [row.created_by, row.agent_id] : [row.created_by],
      get sharedWith() {
        return as.sharedWith ?? shares();
      },
      get data() {
        return as.data ?? saved();
      },
    } as Item;
  }

  /** Whether `p` can do this to a document. Without one, to everything of its kind. */
  protected holds(p: Principal, verb: Verb, on: string, doc?: Origin): boolean {
    return this.everyone(p).every((q) => this.holdsAlone(q, verb, on, doc));
  }

  private holdsAlone(p: Principal, verb: Verb, on: string, doc?: Origin): boolean {
    if (this.never(p, verb, on)) return false;
    // What's live on the site is there for anyone, except that a plugin asks before it reads it.
    if (verb === "read" && p.kind !== "plugin" && this.isPublic(on)) return true;
    return may(this.who(p), verb, on, doc && this.item(doc), this.types[on]);
  }

  /** What's closed to someone whatever their roles say. */
  private never(p: Principal, verb: Verb, on: string): boolean {
    if (p.paused) return true;
    if (p.kind !== "agent" && p.kind !== "plugin") return false;
    // Nobody is there to confirm, so a sensitive action is for people only.
    if (this.isSensitive(verb, on)) return true;
    if (p.kind === "plugin") return false;
    return (
      verb === "delete" ||
      (verb === "publish" && Boolean(p.draftsOnly)) ||
      // Themes and plugins are code, so a person decides which ones run.
      (verb === "manage" && (on === "themes" || on === "plugins")) ||
      (verb !== "read" && (reserved as readonly string[]).includes(on))
    );
  }

  /**
   * Whether `p` may do this, so a page can leave out what would be refused. `on` is one item, or a
   * kind of content or part of the site, where it's enough that a role opens some of it. The action
   * itself checks again.
   */
  may(p: Principal, verb: Verb, on: string | { id: string }): boolean {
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
        !this.never(q, "write", type) &&
        covers(fieldsIn(this.sentencesAbout(q, "write", type), "write"), this.titleOf(type)),
    );
  }

  /** Who stops an agent doing something: its own role, or the person it works for. */
  protected stoppedBy(
    p: Principal,
    verb: Verb,
    on: string,
    doc?: Origin,
  ): "paused" | "role" | "person" | undefined {
    if (p.kind !== "agent") return undefined;
    if (p.paused) return "paused";
    if (!this.holdsAlone(p, verb, on, doc)) return "role";
    return this.holds(p, verb, on, doc) ? undefined : "person";
  }

  /** The sentences of their roles that are about doing this to a kind of content. */
  protected sentencesAbout(p: Principal, verb: Verb, type: string): Sentence[] {
    return about(this.who(p), verb, type);
  }

  /** The ones that open this item, as it is now or as `data`. */
  protected sentencesFor(
    p: Principal,
    verb: Verb,
    item: Origin & { type: string },
    as: Partial<Item> = {},
  ): Sentence[] {
    return opening(this.who(p), verb, item.type, this.item(item, as), this.types[item.type]);
  }

  /** Fields someone can see and change on an item. Its title and address always show, to tell it apart. */
  protected fieldsOf(p: Principal, item: Origin & { type: string }, data?: Data): FieldAccess {
    const as = data ? { data } : {};
    const always = [this.titleOf(item.type), "slug"];
    return this.everyone(p)
      .map((q) => {
        const read = fieldsIn(this.sentencesFor(q, "see", item, as), "see");
        return {
          read: read === "all" ? read : ([...new Set([...always, ...read])] as Fields),
          edit: fieldsIn(this.sentencesFor(q, "write", item, as), "write"),
        };
      })
      .reduce((a, b) => ({ read: inBoth(a.read, b.read), edit: inBoth(a.edit, b.edit) }));
  }

  /**
   * The fields of an item that `p` can read. Someone who can't see drafts of its kind only gets
   * what's live, which hides nothing.
   */
  protected readable(p: Principal, item: Origin & { type: string }): Fields {
    const hides = this.everyone(p).some((q) =>
      about(this.who(q), "see", item.type).some((s) => fieldsIn([s], "see") !== "all"),
    );
    return hides ? this.fieldsOf(p, item).read : "all";
  }

  /** A document with only the fields `p` can read. Everything that leaves the broker goes through here. */
  protected view(p: Principal, doc: Doc): Doc {
    const read = this.readable(p, this.row(doc.id));
    return read === "all" ? doc : { ...doc, data: this.visible(read, doc.data) };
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
   * A change to an item. Each changed field needs a sentence that opens it and covers the item both
   * before and after, so a change can't pull an item into reach or push it out.
   */
  protected checkEdit(
    p: Principal,
    row: DocRow,
    before: Data,
    after: Data,
    sent: readonly string[] = [],
  ): void {
    const refuse = (reason: string) => this.refuse(p, row.type, `save this ${row.type}`, reason);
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

  /** A new item. Without a title nobody could tell it apart, so a role that can't write one can't start items. */
  protected checkCreate(p: Principal, type: string, data: Data): void {
    const refuse = (reason: string) => this.refuse(p, type, `create this ${type}`, reason);
    const { edit } = this.fieldsOf(p, { type, ...originOf(p) }, data);
    for (const q of this.everyone(p)) {
      const possible = this.sentencesAbout(q, "write", type);
      for (const field of new Set([this.titleOf(type), ...this.changed(type, {}, data)])) {
        if (!covers(fieldsIn(possible, "write"), field))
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
    if (!row.draft_version_id) return null;
    const { read, edit } = this.fieldsOf(p, row);
    const writes = this.everyone(p).every((q) => this.sentencesAbout(q, "write", row.type).length);
    const open = writes ? edit : read;
    if (open === "all") return null;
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

  /**
   * Which drafts of a type `p` may see, as a condition on `documents d` for a list: all of them, or
   * the ones its sentences open. `null` when none. A type with a single document (the site's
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
    const sentences = this.sentencesAbout(p, "see", type);
    if (!sentences.length || this.never(p, "see", type) || this.types[type]?.kind === "singleton")
      return null;
    const parts = sentences.map(({ whose, where }) => {
      const sql: string[] = [];
      const params: string[] = [];
      if (whose) {
        const shared = " OR d.id IN (SELECT document_id FROM shares WHERE principal_id = ?)";
        sql.push(`(d.created_by = ? OR d.agent_id = ?${whose === "shared" ? shared : ""})`);
        params.push(p.id, p.id, ...(whose === "shared" ? [p.id] : []));
      }
      if (where) {
        sql.push(
          "cf_matches(?, ?, (SELECT data FROM versions WHERE id = COALESCE(d.draft_version_id, d.published_version_id)))",
        );
        params.push(type, JSON.stringify(where));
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
    if (!scope) this.require(p, "see", type, `see ${type} drafts`);
    return scope ?? { sql: "1 = 0", params: [] };
  }

  protected require(p: Principal, verb: Verb, on: string, action: string, doc?: Origin): void {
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

  /**
   * For changes to who has access, what code runs, or that can't be taken back: allowed, and the
   * person proved who they are in the last few minutes. It's checked here, with the permission, so
   * no page or route can forget it. Taking access away from a session or a plugin doesn't ask, so
   * stopping trouble is never slower.
   */
  protected requireConfirmed(p: Principal, verb: Verb, on: string, action: string): void {
    this.require(p, verb, on, action);
    this.confirmed(p, action);
  }

  protected confirmed(p: Principal, action: string): void {
    if (this.confirmChanges && p.confirmed === false)
      throw new ContentFlurryError("CF-AUTH008", { action });
  }

  /** Whether someone who runs the site chose to ask for a passkey before this. */
  protected isSensitive(verb: Verb, on: string): boolean {
    if (verb !== "publish" && verb !== "delete" && !(verb === "manage" && on === "themes"))
      return false;
    return Boolean(
      this.db.prepare("SELECT 1 FROM sensitive_actions WHERE action = ?").get(`${verb} ${on}`),
    );
  }

  /**
   * The actions that can be made to ask for a passkey, such as `publish post`: publishing and
   * trashing each kind of content, changing the design or site settings, and switching the theme.
   * Changes to people, roles, plugins, Claude and backups always ask, and aren't here, so nobody can
   * turn that off.
   */
  sensitiveActions(p: Principal): { verb: Verb; on: string; asks: boolean }[] {
    this.require(p, "manage", "people", "see which actions ask for a passkey");
    const one = (verb: Verb, on: string) => ({ verb, on, asks: this.isSensitive(verb, on) });
    return [
      ...Object.entries(this.types).flatMap(([type, def]) =>
        this.isCollected(type)
          ? []
          : [one("publish", type), ...(def.kind === "collection" ? [one("delete", type)] : [])],
      ),
      one("manage", "themes"),
    ];
  }

  /**
   * Choose which of those ask for a passkey. An action that does is for people only: Claude and
   * plugins can't confirm, so they leave it to someone who can.
   */
  setSensitiveActions(p: Principal, actions: readonly string[]): void {
    this.requireConfirmed(p, "manage", "people", "choose which actions ask for a passkey");
    const now = this.sensitiveActions(p).map((a) => ({ ...a, action: `${a.verb} ${a.on}` }));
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
  confirmBefore(p: Principal, steps: readonly (readonly [Verb, string])[], action: string): void {
    if (steps.some(([verb, on]) => this.isSensitive(verb, on))) this.confirmed(p, action);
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
