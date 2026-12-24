import type { ContentType, FieldDef } from "@contentflurry/schema";
import { siteAbilities } from "../../access/abilities.ts";
import type { CheckName } from "../../access/checks.ts";
import type { Principal } from "../../access/principal.ts";
import {
  all,
  beyond,
  type DataPermission,
  isData,
  type Permission,
  problem,
  reserved,
  withTeam,
} from "../../access/role.ts";

const tablesOf = (p: Permission): readonly string[] => (isData(p) ? p.tables : []);

import { fixedRoles, isFixed, seenByVisitors, visitorsRole } from "../../access/starting-roles.ts";
import { builtInTypes } from "../../content/built-in-types.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { keyIdPrefix } from "../api-keys.ts";
import { uuidv7 } from "../broker/helpers.ts";
import type { SavedRole, Team } from "../broker/types.ts";
import type { BrokerHost } from "../members.ts";

/** What a role is called, what it's for and what it opens. */
export interface RoleWords {
  name: string;
  description: string;
  permissions: readonly Permission[];
}

/** What roles need from the broker besides. */
export interface RoleHost extends BrokerHost {
  types(): Readonly<Record<string, ContentType>>;
  /** A kind of content, or an error when there's none called that. */
  typeDef(type: string): ContentType;
  /** What changed, so pages that show it are drawn again. */
  changed(tags: string[]): void;
  /** The fields people have, for a permission's `asker`. */
  peopleFields(): Readonly<Record<string, FieldDef>>;
  /** What `p`'s roles open now, looked up each time. Null for the site's own code, which holds everything. */
  held(p: Principal): readonly Permission[] | null;
}

/** A line for the activity log. It names the fields compared, never the values, which can be private. */
function summary(p: Permission): string {
  if (!isData(p)) return `do ${p.abilities.join(", ")}`;
  const { can, tables, fields, whose, if: conditions } = p;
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

const refused = (name: string, reason: string) =>
  new ContentFlurryError("CF-AUTH004", { name: name || "(unnamed)", reason });

/** The roles people, teams, Claude and keys can be given, and what each opens. */
export class Roles {
  private readonly host: RoleHost;

  constructor(host: RoleHost) {
    this.host = host;
  }

  private get db() {
    return this.host.db;
  }

  /** Every role, with who holds each: the Owner and Manager, then the site's own by name. */
  find(p: Principal): SavedRole[] {
    this.host.allow(p, "see the site's roles");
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
      ...this.host
        .asPerson(p)
        .content.roles.find({ sort: { name: 1 } })
        // Visitors aren't given to anyone: it's whoever opens the site (`visitors`).
        .filter(({ id }) => id !== visitorsRole)
        .map(({ id, name, description, permissions }) => ({
          id,
          name,
          description,
          permissions,
          fixed: false,
        })),
    ].map((r) => ({
      ...r,
      ...(holders.get(r.id) ?? { people: 0, teams: 0 }),
      agents: agents.filter((a) => a.role === r.id).map(({ id, name }) => ({ id, name })),
    }));
  }

  get(p: Principal, id: string): SavedRole | null {
    return this.find(p).find((r) => r.id === id) ?? null;
  }

  /**
   * Make a role. People, settings and backups stay with the Owner and Manager, so nobody can give
   * themselves more.
   */
  create(p: Principal, words: Partial<RoleWords> & { name: string }): SavedRole {
    this.mayChange(p, "make or change roles");
    const said = this.checked(p, { description: "", permissions: [], ...words });
    const id = `role:${uuidv7()}`;
    this.host.change(() => writeRole(this.host, p, { id, ...said }, true));
    return this.known(p, id);
  }

  /** Change a role. What isn't said stays, and people who hold it get the change at their next request. */
  update(p: Principal, id: string, words: Partial<RoleWords>): SavedRole {
    this.mayChange(p, "make or change roles");
    const role = this.known(p, id);
    if (role.fixed) throw refused(role.name, "this role always opens everything");
    const said = this.checked(p, { ...role, ...words }, role);
    this.host.change(() => writeRole(this.host, p, { id, ...said }));
    return this.known(p, id);
  }

  /** Delete a role nobody holds. */
  remove(p: Principal, id: string): void {
    this.mayChange(p, "delete roles");
    const role = this.get(p, id);
    if (!role || role.fixed) throw new ContentFlurryError("CF-DOC001", { what: "role", id });
    const { name, teams, people } = role;
    const [agent] = role.agents;
    if (agent)
      throw refused(
        name,
        agent.id.startsWith(keyIdPrefix)
          ? `the key “${agent.name}” uses it; end that key on the Outside tools page first`
          : "Claude has it; give Claude another role on the Claude page first",
      );
    if (teams)
      throw refused(
        name,
        `${teams} ${teams === 1 ? "team has" : "teams have"} it; take it out of ${teams === 1 ? "that team" : "those teams"} first`,
      );
    if (people)
      throw refused(
        name,
        `${people} ${people === 1 ? "person has" : "people have"} it; give them another role first`,
      );
    const [plugin] = this.db.plugins.find({ role: id }).only("name").all();
    if (plugin)
      throw refused(
        name,
        `the plugin “${plugin.name}” stays within it; change that on the Plugins page first`,
      );
    this.host.change(() => {
      this.host.asPerson(p).content.roles.remove({ id });
      this.host.audit(p, "role.delete", id, `Deleted the role ${name}`);
    });
  }

  /**
   * What visitors see: what's published of `everything`, or of some kinds. Everyone else who opens the
   * site sees it too. The site's name, menus, design and images they always see.
   */
  visitors(p: Principal): { everything: boolean; types: string[] } {
    this.host.allow(p, "see what visitors see");
    const tables = this.visitorTables();
    return tables.includes(all)
      ? { everything: true, types: this.published() }
      : { everything: false, types: this.published().filter((t) => tables.includes(t)) };
  }

  /** Let visitors see what's published of every kind, or of these. None leaves them the site's name, menus and design. */
  setVisitors(p: Principal, seen: "everything" | readonly string[]): void {
    this.mayChange(p, "choose what visitors see");
    const known = this.published();
    if (seen !== "everything") {
      const wrong = seen.find((t) => !known.includes(t));
      if (wrong)
        throw refused("Visitors", `“${wrong}” is never published, so visitors can't see it`);
    }
    const tables = seen === "everything" ? [all] : known.filter((t) => seen.includes(t));
    this.host.change(() => {
      const at = this.host.now();
      this.host
        .asPerson(p)
        .content.roles.update(
          { id: visitorsRole },
          { permissions: seenByVisitors(tables), updatedAt: at },
        );
      // What a page shows can change everywhere.
      this.host.changed(["*"]);
      this.host.audit(
        p,
        "role.update",
        visitorsRole,
        `Visitors now see ${seen === "everything" ? "everything that's published" : tables.join(", ") || "only the site's name, menus and design"}`,
      );
    });
  }

  /** Let visitors see one kind of content, or not, leaving the rest as they are. */
  showToVisitors(p: Principal, type: string, seen: boolean): void {
    const now = this.visitors(p);
    if (now.everything && seen) return;
    const types = now.types.filter((t) => t !== type);
    this.setVisitors(p, seen ? [...types, type] : types);
  }

  /** The kinds of content that can be published, so visitors could see them. */
  published(): string[] {
    const always = ["branding", "menus", "design"];
    return Object.entries(this.host.types())
      .filter(
        ([type, def]) =>
          !always.includes(type) &&
          !isReserved(type) &&
          (Boolean(def.route || def.drafts) || Object.hasOwn(builtInTypes, type)),
      )
      .map(([type]) => type);
  }

  private visitorTables(): readonly string[] {
    const row = this.db.roles.find({ id: visitorsRole }).first();
    return row?.permissions.flatMap(tablesOf) ?? [];
  }

  /** The kinds of content a role can open: all of them, except the site's own settings. */
  types(): string[] {
    return Object.keys(this.host.types()).filter((t) => !isReserved(t));
  }

  /** The kinds of content no role opens, so only the Owner and Managers work with them. */
  unopened(p: Principal): string[] {
    const named = new Set(this.find(p).flatMap((r) => r.permissions.flatMap(tablesOf)));
    return this.types().filter((type) => !named.has(type));
  }

  /** Let everyone who works with one kind of content do the same with another. */
  openLike(p: Principal, type: string, like: string): void {
    this.mayChange(p, "make or change roles");
    this.host.typeDef(type);
    if (isReserved(type)) throw refused(type, "only the Owner and Manager can have it");
    this.host.change(() => {
      for (const role of this.find(p)) {
        if (role.fixed) continue;
        // One about some fields or items of the other kind doesn't say anything about this one.
        const whole = (s: DataPermission) => s.if === true && (!s.fields || s.fields.includes(all));
        rewriteRole(this.host, p, role, (s) =>
          isData(s) && s.tables.includes(like) && !s.tables.includes(type) && whole(s)
            ? { ...s, tables: [...s.tables, type] }
            : s,
        );
      }
    });
  }

  /** The ones with a permission about what the members of a team made. */
  naming(p: Principal, team: Pick<Team, "kind" | "name">): SavedRole[] {
    return this.find(p).filter((r) => r.permissions.some((s) => withTeam(s, team, null) !== s));
  }

  // Names of roles aren't secret, so these don't ask who wants to know.

  /** What a role is called. */
  label(id: string): string {
    return this.row(id)?.name ?? "a deleted role";
  }

  /** What a role is for. */
  about(id: string): string {
    return this.row(id)?.description ?? "";
  }

  /** Whether there is a role called this that can be given to someone. Visitors is everyone, so it isn't. */
  exists(id: string): boolean {
    return id !== visitorsRole && this.row(id) !== null;
  }

  private row(id: string): { name: string; description: string } | null {
    if (isFixed(id)) return fixedRoles[id] ?? null;
    return this.db.roles.find({ id }).only("name", "description").first();
  }

  private known(p: Principal, id: string): SavedRole {
    const role = this.get(p, id);
    if (!role) throw new ContentFlurryError("CF-DOC001", { what: "role", id });
    return role;
  }

  /** What a role opens, or nothing for one that isn't there. */
  opened(id: string): readonly Permission[] {
    if (isFixed(id)) return fixedRoles[id]?.permissions ?? [];
    return this.db.roles.find({ id }).first()?.permissions ?? [];
  }

  /**
   * What of `given` `p` doesn't hold themselves, in words, or null. Nobody gives or saves a role that
   * opens more than they have.
   */
  more(p: Principal, given: readonly Permission[]): string | null {
    const held = this.host.held(p);
    const extra = held && beyond(held, given);
    return extra ? `it opens more than you have: ${summary(extra)}` : null;
  }

  /** Asked before anything else, so someone who can't change roles learns nothing about them. */
  private mayChange(p: Principal, to: CheckName): void {
    this.host.allow(p, to);
  }

  /**
   * Stops a role that isn't written the way roles are kept: each permission names what's there. The
   * roles collection runs it before anything saves one. A table a role had before, which is gone now,
   * can stay, so the role can still be saved.
   */
  check(row: Record<string, unknown>, before: Record<string, unknown> | null): void {
    const name = String(row.name ?? "");
    const permissions = row.permissions;
    if (!Array.isArray(permissions)) throw refused(name, "its permissions are a list");
    if (row.id === visitorsRole) {
      // Visitors only ever see what's published: of everything, or of kinds that can be published.
      const seen = permissions.flatMap((s: Permission) => (isData(s) ? s.tables : ["?"]));
      const known = [all, ...this.published()];
      const fits = JSON.stringify(permissions) === JSON.stringify(seenByVisitors(seen));
      if (!fits || seen.some((t: string) => !known.includes(t)))
        throw refused("Visitors", "visitors can only see what's published");
      return;
    }
    const had = Array.isArray(before?.permissions)
      ? (before.permissions as Permission[]).flatMap(tablesOf)
      : [];
    const world = {
      types: this.host.types(),
      teams: this.db.teams.only("kind", "name").all(),
      had,
      people: { fields: this.host.peopleFields() },
      abilities: siteAbilities,
    };
    const wrong = (permissions as Permission[]).map((s) => problem(s, world)).find(Boolean);
    if (wrong) throw refused(name, wrong);
    if (permissions.length > 100) throw refused(name, "it has more than 100 permissions");
  }

  /** Words a role can have, cleaned, or an error that says what's wrong. */
  private checked(p: Principal, words: RoleWords, before?: SavedRole): RoleWords {
    const name = words.name.trim().slice(0, 60);
    const { permissions } = words;
    if (!name) throw refused(name, "it needs a name");
    // Checked here too, before anything else is changed for it, as the collection checks it again.
    this.check({ name, permissions }, before ? { ...before } : null);
    const more = this.more(p, permissions);
    if (more) throw refused(name, more);
    const clash = this.find(p).some(
      (r) => r.id !== before?.id && r.name.toLowerCase() === name.toLowerCase(),
    );
    if (clash) throw refused(name, "another role already has that name");
    return { name, description: words.description.trim().slice(0, 200), permissions };
  }
}

const isReserved = (type: string) => (reserved as readonly string[]).includes(type);

// These two don't ask who may, so they're not on `broker.roles`: call them inside a change that did.

function writeRole(
  host: RoleHost,
  p: Principal,
  { id, name, description, permissions }: RoleWords & { id: string },
  isNew = false,
): void {
  const at = host.now();
  const said = { name, description, permissions: [...permissions], updatedAt: at };
  const { roles } = host.asPerson(p).content;
  if (isNew) roles.create({ id, ...said, createdAt: at });
  else roles.update({ id }, said);
  host.changed(["names"]);
  host.audit(
    p,
    isNew ? "role.create" : "role.update",
    id,
    `${isNew ? "Made" : "Changed"} the role ${name}: ${permissions.map(summary).join("; ") || "nothing yet"}`,
  );
}

/** Change a role's permissions one by one, or drop one (`null`). One that stays the same isn't saved. */
export function rewriteRole(
  host: RoleHost,
  p: Principal,
  role: SavedRole,
  change: (permission: Permission) => Permission | null,
): void {
  const next = role.permissions.map(change);
  if (next.some((s, i) => s !== role.permissions[i]))
    writeRole(host, p, { ...role, permissions: next.filter((s) => s !== null) });
}
