import type { Principal } from "../access/principal.ts";
import type { Team } from "../data/broker/types.ts";
import type { Broker } from "../data/broker.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { Ask } from "./ask.ts";

const prefix = "team:";

/**
 * Answers what `teamsFor` in the schema asks (D-226). Only the admin has it: staff are never a plugin's
 * to sort. A team's name is its id without `team:`, so one made before teams had names keeps working.
 */
export class TeamService {
  private readonly broker: Broker;
  private readonly p: Principal;

  constructor(broker: Broker, p: Principal) {
    this.broker = broker;
    this.p = p;
  }

  /** One call, as it comes from `teamsFor`. */
  call(verb: string, ask: Ask): unknown {
    const { broker, p } = this;
    if (p.kind === "plugin") throw refused("teams are for the admin, and not for plugins");
    const name = String(ask.name ?? "");
    const find = () => broker.teams(p).find((t) => t.id === prefix + name);
    const known = (): Team => {
      const team = find();
      if (!team) throw new ContentFlurryError("CF-DOC001", { what: "team", id: name });
      return team;
    };
    const save = (team: Team, changes: Ask) => {
      broker.saveTeam(p, { ...asSaved(team), ...said(changes), id: team.id });
      return shown(known());
    };
    const members = (change: (ids: Set<string>, asked: string[]) => void) => {
      const team = known();
      const ids = new Set(team.members.map((m) => m.id));
      change(ids, idsOf(ask.people));
      broker.saveTeam(p, { ...asSaved(team), members: [...ids] });
      return null;
    };
    switch (verb) {
      case "get": {
        const team = find();
        return team ? shown(team) : null;
      }
      case "find":
        return broker.teams(p).map(shown);
      case "create":
        broker.saveTeam(p, { name: "", roles: [], members: [], ...said(ask), named: name });
        return shown(known());
      case "update":
        return save(known(), (ask.changes ?? {}) as Ask);
      case "remove":
        broker.removeTeam(p, prefix + name);
        return null;
      case "findMembers":
        return known().members;
      case "addMembers":
        return members((ids, asked) => {
          for (const id of asked) ids.add(id);
        });
      case "removeMembers":
        return members((ids, asked) => {
          for (const id of asked) ids.delete(id);
        });
      default:
        throw refused(`teams can't ${verb}`);
    }
  }
}

const shown = ({ id, name, kind, description, roles }: Team) => ({
  name: id.slice(prefix.length),
  label: name,
  kind,
  what: description,
  roles,
});

const asSaved = (team: Team) => ({ ...team, members: team.members.map((m) => m.id) });

/** Only what was said, so a change leaves the rest as it is. */
function said({ label, kind, what, roles, members }: Ask) {
  return {
    ...(label === undefined ? {} : { name: String(label) }),
    ...(kind === undefined ? {} : { kind: String(kind) }),
    ...(what === undefined ? {} : { description: String(what) }),
    ...(roles === undefined ? {} : { roles: (roles as unknown[]).map(String) }),
    ...(members === undefined ? {} : { members: idsOf(members) }),
  };
}

function idsOf(from: unknown): string[] {
  if (!Array.isArray(from)) throw refused("give a list of people, such as [{ id }]");
  return from.map((one) => String((one as { id?: unknown } | null)?.id ?? ""));
}

const refused = (reason: string) => new ContentFlurryError("CF-MEM009", { reason });
