import type { FieldDef } from "@contentflurry/schema";
import { type ContentType, isCollection, linksTo } from "@contentflurry/schema";
import type { Principal } from "../access/principal.ts";
import {
  about,
  all,
  covers,
  type DataPermission,
  type Facts,
  type Fields,
  fieldsIn,
  fitsAsker,
  isData,
  may,
  type Operation,
  opening,
  type Permission,
  published,
  reserved,
  type Who,
  within,
} from "../access/role.ts";
import { isFixed, visitorsRole } from "../access/starting-roles.ts";
import { collectionDef, isForPeopleOnly, lockedPermissions } from "../collections/asking.ts";
import type { Stage } from "../collections/kinds.ts";
import { builtInTypes } from "../content/built-in-types.ts";
import { pluginKind } from "../content/type-names.ts";
import { keyIdPrefix } from "./api-keys.ts";
import {
  type Audience,
  audiences,
  type Data,
  type DocRow,
  type FieldAccess,
  type Origin,
} from "./broker/types.ts";
import type { Database } from "./database.ts";
import type { PlainItem } from "./plain-kinds.ts";

/** What deciding needs to look up. */
export interface DecisionHost {
  db: Database;
  types: Readonly<Record<string, ContentType>>;
  peopleFields: Readonly<Record<string, FieldDef>>;
  permissionsOf(role: string): readonly Permission[];
  withRoles(roles: readonly string[]): { permissions: Permission[] };
  titleOf(type: string): string;
  row(id: string): DocRow;
  /** An item of a kind that's never published, or null. */
  plainItem(id: string): PlainItem | null;
  /** What an item says: its latest draft, or what's live. */
  dataNow(id: string, live: boolean): Data;
  versionData(id: string): Data;
  /** The names of the fields that differ. */
  changed(type: string, a: Data, b: Data): string[];
  /** Whether someone who runs the site chose to ask for a passkey before this. */
  isSensitive(op: Operation, on: string): boolean;
}

/** What both lists open. */
const inBoth = (a: Fields, b: Fields): Fields =>
  a === "all" ? b : b === "all" ? a : a.filter((field) => b.includes(field));

/**
 * May this person do this, and to which items and fields? Every answer about someone's roles is worked
 * out here, and nothing else is done: it changes nothing, refuses nothing and writes nothing down. The
 * broker's `allow` and the collections ask it, and refuse when it says no.
 */
export class Decisions {
  private readonly host: DecisionHost;

  constructor(host: DecisionHost) {
    this.host = host;
  }

  /**
   * Someone with what their roles open. Their people fields are read from the database, never taken from
   * `p`, and only when a permission asks about them. An agent has none of its own, so a permission with
   * `asker` never opens anything for it.
   */
  who(p: Principal): Who {
    // One that needs approval opens nothing by itself (`mayAskFor`).
    const permissions = (p.permissions ?? this.host.withRoles(p.roles ?? []).permissions).filter(
      (s) => !isData(s) || !s.needsApproval,
    );
    if (!permissions.some((s) => s.asker !== undefined)) return { id: p.id, permissions };
    const row =
      p.kind === "user" ? this.host.db.principals.find({ id: p.id }).only("fields").first() : null;
    const who = {
      id: p.id,
      permissions,
      fields: row?.fields ?? {},
      people: { fields: this.host.peopleFields },
    };
    // Left out here, so nothing that reads `permissions` can count one that doesn't fit them.
    return { ...who, permissions: permissions.filter((s) => fitsAsker(s, who)) };
  }

  /**
   * Whether what's live of this kind is for anyone to read: it can be published, and the Visitors role
   * opens it. A kind that's never published stays closed, whatever that role says.
   */
  private isPublic(on: string): boolean {
    const def = this.host.types[on];
    const published =
      Boolean(def?.route || def?.drafts) || Object.hasOwn(builtInTypes, on) || on === "images";
    return (
      published &&
      this.host
        .permissionsOf(visitorsRole)
        .some(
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
  private audiencesOf(p: Principal, type: string, doc?: Origin): readonly Audience[] {
    const worksHere = p.kind === "user" || (p.kind === "agent" && !p.id.startsWith(keyIdPrefix));
    if (worksHere || this.holds(p, "see", type, doc)) return audiences;
    return p.member ? ["everyone", "members"] : ["everyone"];
  }

  opens(p: Principal, row: DocRow): boolean {
    if (!this.audiencesOf(p, row.type, row).includes(row.audience)) return false;
    return (
      !row.forGroup || !this.byGroup(p, row.type, row) || Boolean(p.groups?.includes(row.forGroup))
    );
  }

  /** Whether a page kept for a group is only for members who are in it, for `p`: not for who works here. */
  private byGroup(p: Principal, type: string, doc?: Origin): boolean {
    return this.audiencesOf(p, type, doc).length < audiences.length;
  }

  /** Whether `p` can see a field on every item they can open, so a list can show it or filter by it. */
  sees(p: Principal, type: string, field: string, live = false): boolean {
    if (field === this.host.titleOf(type) || field === "slug") return true;
    const def = this.host.types[type]?.fields[field];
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
  sensitiveIn(type: string): string[] {
    const { fields = {} } = this.host.types[type] ?? {};
    return Object.keys(fields).filter((name) => fields[name]?.sensitive);
  }

  /** The fields of a type with words from outside, which a role has to name. */
  private explicitIn(type: string): string[] {
    const { fields = {} } = this.host.types[type] ?? {};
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

  openTo(
    p: Principal,
    type: string,
    permissions: readonly Permission[],
    op: "see" | "write",
  ): Fields {
    const fields = this.host.types[type]?.fields ?? {};
    const every = Object.keys(fields);
    const open = fieldsIn(permissions, op, { every, named: this.byName(p, type, op) });
    // What only the site knows, such as who sent something, is never sent in a request.
    const bySite =
      op === "write" && !this.siteSets(p, type) ? every.filter((n) => fields[n]?.bySite) : [];
    if (!bySite.length) return open;
    return (open === "all" ? every : open).filter((name) => !bySite.includes(name));
  }

  /** Whether `p` is what sets a type's `bySite` fields: the site itself, or the plugin the type is from. */
  siteSets(p: Principal, type: string): boolean {
    return (
      p.kind === "system" ||
      (p.kind === "plugin" && type.startsWith(pluginKind(p.id.replace(/^plugin:/, ""), "")))
    );
  }

  /** Whether that's every field but the sensitive ones, which is all that a page or a search shows. */
  opensAPage(read: Fields, type: string): boolean {
    const { fields = {} } = this.host.types[type] ?? {};
    return Object.keys(fields).every((name) => fields[name]?.sensitive || covers(read, name));
  }

  /** What an item says, without what's sensitive in it: all that a page, a theme or a search gets. */
  withoutSensitive(type: string, data: Data): Data {
    const apart = this.sensitiveIn(type);
    return apart.length
      ? Object.fromEntries(Object.entries(data).filter(([name]) => !apart.includes(name)))
      : data;
  }

  mayShare(p: Principal, row: Origin & { type: string }): boolean {
    return isCollection(this.host.types[row.type]) && this.holds(p, "share", row.type, row);
  }

  /**
   * Which items of a kind `p` may ask about, as conditions on its records, so a list's limit counts
   * only those. What a condition can't say, such as a link to another item, opens them all here, and
   * each item found is still checked.
   */
  kindOpens(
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
      if (p.member && this.byGroup(p, type))
        opens = opens.flatMap((one) => [
          { ...one, forGroup: { $exists: false } },
          { ...one, forGroup: { $in: [...(p.groups ?? [])] } },
        ]);
    }
    return opens;
  }

  /**
   * Which items of a kind that's never published `p` may see, as conditions on the table it's kept in.
   * None of them is live, so a condition that needs it to be opens none.
   */
  plainOpens(p: Principal, type: string): readonly Record<string, unknown>[] | "all" {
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
    if (this.never(p, op, type) || this.host.types[type]?.single) return [];
    const def = this.host.types[type];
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
                      $in: this.host.db.shares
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
        if (stage !== "live") wanted.published = live;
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
      this.host.db
        .ask<{ principalId: string }>(
          "SELECT m.principal_id FROM team_members m JOIN teams g ON g.id = m.team_id WHERE g.kind = ? AND g.name IN (SELECT value FROM json_each(?))",
          kind,
          JSON.stringify(typeof names === "string" ? [names] : names.$in),
        )
        .map((m) => m.principalId),
    );
  }

  /**
   * Which records `p` may ask about, as conditions the database can check, so a list's limit counts
   * only those. A permission that can't be said that way, such as one about a team, opens them all
   * here: each record found is still checked, so that's only slower.
   */
  openFor(
    p: Principal,
    op: Operation,
    on: string,
    whose: string | undefined,
  ): readonly Record<string, unknown>[] | "all" {
    if (isForPeopleOnly(p, on) || this.never(p, op, on)) return [];
    const opening: Record<string, unknown>[] = [];
    for (const permission of about(this.withLocked(p), op, on)) {
      const theirs =
        permission.whose === "any"
          ? {}
          : permission.whose === "own" && whose
            ? { [whose]: p.id }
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

  holdsRecord(p: Principal, op: Operation, on: string, record?: Facts): boolean {
    return this.everyone(p).every(
      (q) => !this.never(q, op, on) && may(this.withLocked(q), op, on, record, collectionDef(on)),
    );
  }

  /** Their permissions, with the locked ones every person has. */
  withLocked(p: Principal): Who {
    const who = this.who(p);
    if (p.kind !== "user") return who;
    return {
      ...who,
      permissions: [...who.permissions, ...lockedPermissions.flatMap((l) => l.permissions)],
    };
  }

  /** `p`, and everyone whose access it has to stay within. */
  everyone(p: Principal): Principal[] {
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
    const { db } = this.host;
    const data = () => (id ? this.host.dataNow(id, live) : undefined);
    return {
      // What a condition such as `post.allowComments` looks at: the linked item as it's live, so a
      // change nobody published yet can't open anything.
      linked: (field) => {
        const to = type ? this.host.types[type]?.fields[field] : undefined;
        const linkedId = (as.data ?? data())?.[field];
        if (to?.kind !== "reference" || to.many || typeof linkedId !== "string") return undefined;
        const doc = db.documents
          .find({ id: linkedId, type: { $in: [...linksTo(to)] }, deletedAt: { $exists: false } })
          .first();
        if (!doc?.publishedVersionId) return undefined;
        return {
          data: this.host.versionData(doc.publishedVersionId),
          def: this.host.types[doc.type],
        };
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
  holds(p: Principal, op: Operation, on: string, doc?: Origin, as: Partial<Facts> = {}): boolean {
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
    return may(
      this.who(p),
      op,
      on,
      doc && this.facts(doc, as, op === "read", on),
      this.host.types[on],
    );
  }

  /** What's closed to someone whatever their roles say. */
  private never(p: Principal, op: Operation, on: string): boolean {
    if (p.paused) return true;
    if (p.kind === "user" || p.kind === "system") return false;
    // Nobody is there to confirm, so a sensitive action is for people only.
    if (this.host.isSensitive(op, on)) return true;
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
    // An item of a kind that's never published is in a table of its own, and nobody publishes it.
    const plain = this.host.plainItem(on.id);
    if (plain) return op !== "publish" && this.holds(p, op, plain.type, plain);
    const row = this.host.row(on.id);
    return (
      this.holds(p, op, row.type, row) && (op !== "publish" || this.othersWaiting(p, row) === null)
    );
  }

  /** Whether `p` could make a new item of this kind, before anything is written in it. */
  mayCreate(p: Principal, type: string): boolean {
    return this.everyone(p).every(
      (q) =>
        !this.never(q, "create", type) &&
        about(this.who(q), this.makes(type), type).length > 0 &&
        covers(fieldsIn(this.permissionsAbout(q, "write", type), "write"), this.host.titleOf(type)),
    );
  }

  /** Who stops an agent doing something: its own role, or the person it works for. */
  stoppedBy(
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
  permissionsAbout(p: Principal, op: Operation, type: string): DataPermission[] {
    return about(this.who(p), op, type);
  }

  /** The ones that open this item, as it is now or as `data`. */
  permissionsFor(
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
      this.host.types[item.type],
    );
  }

  /** Fields someone can see and change on an item. Its title and address always show, to tell it apart. */
  fieldsOf(
    p: Principal,
    item: Origin & { type: string },
    data?: Data,
    looking: "see" | "read" = "see",
  ): FieldAccess {
    const as = data ? { data } : {};
    const always = [this.host.titleOf(item.type), "slug"];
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
  readable(p: Principal, item: Origin & { type: string }, live: boolean, data?: Data): Fields {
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
    return Object.keys(this.host.types[item.type]?.fields ?? {}).filter((f) => !closed.includes(f));
  }

  /** What starting one takes. There's always one of a singleton, so its first version is a change. */
  makes(type: string): "create" | "write" {
    return this.host.types[type]?.single === true ? "write" : "create";
  }

  /**
   * Publishing puts every waiting change live. Someone whose role opens only some fields can't
   * publish another person's changes to the rest. Says what's in the way, or null.
   */
  othersWaiting(p: Principal, row: DocRow): string | null {
    if (!row.draftVersionId) return null;
    const { read, edit } = this.fieldsOf(p, row);
    const writes = this.everyone(p).every(
      (q) => this.permissionsAbout(q, "write", row.type).length,
    );
    const open = writes ? edit : read;
    if (open === "all") return null;
    const live = row.publishedVersionId ? this.host.versionData(row.publishedVersionId) : {};
    const others = this.host
      .changed(row.type, live, this.host.versionData(row.draftVersionId))
      .filter((field) => !covers(open, field));
    return others.length
      ? "it has changes waiting in fields your role doesn't open, so someone who can change those has to publish it"
      : null;
  }

  /** Whether some role of `p`'s opens items of a kind to them, so a list for them can hold some. */
  opensSome(p: Principal, op: "see" | "read", type: string): boolean {
    return this.everyone(p).every((q) => {
      const opens = this.kindOpensAlone(q, op, type, op === "see" ? "drafts" : "live");
      return opens === "all" || opens.length > 0;
    });
  }

  /** The fields of one of the site's own records that `p` may see or change. */
  recordFields(p: Principal, op: "see" | "write", on: string, record: Facts): Fields {
    return this.everyone(p)
      .map((q) => fieldsIn(opening(this.withLocked(q), op, on, record, collectionDef(on)), op))
      .reduce(inBoth);
  }
}
