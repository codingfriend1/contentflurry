import { isOwner, type Principal } from "../access/principal.ts";
import { withTeam } from "../access/role.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { uuidv7 } from "./broker/helpers.ts";
import type { Team } from "./broker/types.ts";
import { type RoleHost, type Roles, rewriteRole } from "./roles.ts";

/** What a team is called, what it stands for, the roles it gives and who's in it, by id. */
export interface TeamWords {
  name: string;
  /** Roles can be about what its members made, such as `{ team: "Sales" }`. */
  kind: string;
  description: string;
  roles: readonly string[];
  members: readonly string[];
}

interface Person {
  id: string;
  name: string;
  roles: string[];
}

/** What teams need from the broker besides. */
export interface TeamHost extends RoleHost {
  roles: Roles;
  /** The roles given to a team itself. */
  rolesOf(team: string): string[];
  hold(team: string, roles: readonly string[]): void;
  join(team: string, person: string): void;
  leave(team: string, person: string): void;
  /** Someone who works here, or an error when there's nobody with this id. */
  person(id: string): Person;
  /** Refuse a change to the owner, and to a manager by anyone but the owner. */
  guard(p: Principal, person: Person): void;
  /** Refuse a role that `p` can't give. `name` is who would get it. */
  mayGive(p: Principal, role: string, name: string): void;
  /** Roles in words, for the activity log. */
  inWords(roles: readonly string[]): string;
}

/** What teams can stand for: a short word, such as `team` or `sales region`. */
const kindPattern = /^[a-z][a-z0-9 _-]{0,29}$/;

const refused = (name: string, reason: string) =>
  new ContentFlurryError("CF-AUTH010", { name: name || "(unnamed)", reason });

/** Staff who hold the same roles. Users of the site are in groups instead. */
export class Teams {
  private readonly host: TeamHost;

  constructor(host: TeamHost) {
    this.host = host;
  }

  private get db() {
    return this.host.db;
  }

  /** The site's teams, with their roles and who's in them. */
  find(p: Principal): Team[] {
    this.host.allow(p, { can: "see", table: "people", to: "see the site's teams" });
    const rows = this.db.teams.oldest("name").all();
    return rows.map((g) => ({
      ...g,
      roles: this.host.rolesOf(g.id),
      members: this.db.ask<{ id: string; name: string }>(
        "SELECT p.id, p.name FROM team_members m JOIN principals p ON p.id = m.principal_id WHERE m.team_id = ? ORDER BY p.name",
        g.id,
      ),
    }));
  }

  get(p: Principal, id: string): Team | null {
    return this.find(p).find((g) => g.id === id) ?? null;
  }

  /**
   * Make a team. Its members get its roles, on top of their own, at their next request. `named` is
   * what code calls it, such as `editors`.
   */
  create(
    p: Principal,
    { named, ...words }: Partial<TeamWords> & { name: string; named?: string },
  ): Team {
    this.mayChange(p, "make or change teams");
    if (named !== undefined) {
      const name = words.name.trim();
      if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(named))
        throw refused(name, "its name in code has to be lowercase letters, digits and dashes");
      if (this.db.teams.find({ id: `team:${named}` }).any())
        throw refused(name, `another team is already called ${named} in code`);
    }
    const id = `team:${named ?? uuidv7()}`;
    this.save(p, id, { kind: "team", description: "", roles: [], members: [], ...words });
    return this.known(p, id);
  }

  /** Change a team. What isn't said stays. */
  update(p: Principal, id: string, words: Partial<TeamWords>): Team {
    this.mayChange(p, "make or change teams");
    const team = this.known(p, id);
    this.save(p, id, { ...team, members: team.members.map((m) => m.id), ...words }, team);
    return this.known(p, id);
  }

  /**
   * Delete a team. Its members lose the roles it gave them, and keep their own. What roles opened
   * because its members made it closes.
   */
  remove(p: Principal, id: string): void {
    this.mayChange(p, "delete teams");
    const team = this.known(p, id);
    this.guard(p, team.roles, team.name);
    const naming = this.host.roles.naming(p, team);
    this.host.change(() => {
      for (const role of naming) rewriteRole(this.host, p, role, (s) => withTeam(s, team, null));
      this.host.hold(id, []);
      this.db.teamMembers.find({ teamId: id }).remove();
      this.host.changed();
      this.db.teams.find({ id }).remove();
      this.host.audit(p, "team.delete", id, `Deleted the team ${team.name}`);
    });
  }

  private mayChange(p: Principal, to: string): void {
    this.host.allow(p, { can: "write", table: "people", to, confirm: true });
  }

  private known(p: Principal, id: string): Team {
    const team = this.get(p, id);
    if (!team) throw new ContentFlurryError("CF-DOC001", { what: "team", id });
    return team;
  }

  /** Only the owner decides who is a manager, so a team that has that role is the owner's to change. */
  private guard(p: Principal, roles: readonly string[], name: string): void {
    if (roles.includes("manager") && !isOwner(p))
      throw refused(name, "only the owner can change a team of managers");
  }

  private save(p: Principal, id: string, words: TeamWords, before?: Team): void {
    const { host } = this;
    const name = words.name.trim().slice(0, 60);
    if (!name) throw refused(name, "it needs a name");
    const [taken] = this.db.ask<object>(
      "SELECT 1 FROM teams WHERE lower(name) = lower(?) AND id != ?",
      name,
      id,
    );
    if (taken) throw refused(name, "another team already has that name");
    const kind = words.kind.trim().toLowerCase();
    if (!kindPattern.test(kind))
      throw refused(name, "its kind has to be a short word, such as team or region");
    const naming = before ? host.roles.naming(p, before) : [];
    if (before && kind !== before.kind && naming[0])
      throw refused(
        name,
        `the role ${naming[0].name} is about what this ${before.kind} made. Take it out of that role before you change its kind`,
      );
    const roles = [...new Set(words.roles)];
    this.guard(p, [...roles, ...(before?.roles ?? [])], name);
    for (const role of roles) host.mayGive(p, role, name);
    const had = new Set(before?.members.map((m) => m.id));
    const members = new Set(words.members);
    const joining = [...members].filter((m) => !had.has(m)).map((m) => host.person(m));
    const leaving = [...had].filter((m) => !members.has(m)).map((m) => host.person(m));
    for (const person of [...joining, ...leaving]) host.guard(p, person);
    const owner = joining.find((m) => m.roles.includes("owner"));
    if (owner) throw refused(name, `${owner.name} owns the site and can already do everything`);
    host.change(() => {
      const at = host.now();
      const description = words.description.trim().slice(0, 200);
      const said = { kind, name, description, updatedAt: at };
      if (before) this.db.teams.find({ id }).set(said);
      else this.db.teams.add({ id, ...said, createdAt: at });
      host.hold(id, roles);
      if (before && name !== before.name)
        for (const role of naming) rewriteRole(host, p, role, (s) => withTeam(s, before, name));
      host.audit(
        p,
        before ? "team.update" : "team.create",
        id,
        `${before ? "Changed" : "Made"} the team ${name}, with ${host.inWords(roles)}`,
      );
      // Logged on each person, so it shows in their history and goes when they're erased.
      for (const person of joining) {
        host.join(id, person.id);
        host.audit(
          p,
          "person.role",
          person.id,
          `Added ${person.name} to the team ${name}`,
          `Added someone to the team ${name}`,
        );
      }
      for (const person of leaving) {
        host.leave(id, person.id);
        host.audit(
          p,
          "person.role",
          person.id,
          `Took ${person.name} out of the team ${name}`,
          `Took someone out of the team ${name}`,
        );
      }
    });
  }
}
