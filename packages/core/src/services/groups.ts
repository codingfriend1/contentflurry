import type { Principal } from "../access/principal.ts";
import type { Broker } from "../data/broker.ts";
import type { Group, GroupWords } from "../data/groups.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";

/**
 * Answers what `groupsFor` in the schema asks, for whoever asks it. A plugin calls its groups by their
 * own names, and here they get the plugin's in front: `supporters` is `donations:supporters`.
 */
export class GroupService {
  private readonly broker: Broker;

  constructor(broker: Broker) {
    this.broker = broker;
  }

  /** Verbs that change nothing, so a check can wait for them. */
  static readonly reads: ReadonlySet<string> = new Set(["get", "find", "hasMember", "findMembers"]);

  answer(p: Principal, verb: string, ask: Record<string, unknown>): unknown {
    const { groups } = this.broker;
    const mine = p.kind === "plugin" ? `${p.id.slice("plugin:".length)}:` : "";
    const name = mine + String(ask.name ?? "");
    const shown = (group: Group | null) =>
      group && { ...group, name: group.name.slice(mine.length) };
    switch (verb) {
      case "get":
        return shown(groups.get(name));
      case "find":
        return groups
          .list()
          .filter((g) => g.name.startsWith(mine))
          .map(shown);
      case "create":
        return shown(groups.create(p, name, words(ask)));
      case "update":
        return shown(groups.update(p, name, words(ask.changes)));
      case "remove":
        return groups.remove(p, name);
      case "addMembers":
        return groups.addMembers(p, name, people(ask.people));
      case "removeMembers":
        return groups.removeMembers(p, name, people(ask.people));
      case "hasMember":
        return groups.hasMember(p, name, String(ask.email ?? ""));
      case "findMembers": {
        const { limit, skip } = (ask.options ?? {}) as Record<string, unknown>;
        const found = groups.findMembers(p, name, {
          limit: whole(limit, 50, 1, 500),
          skip: whole(skip, 0, 0, Number.MAX_SAFE_INTEGER),
        });
        return found.map(({ email, until }) => ({ email, until }));
      }
      default:
        throw refused(`groups can't ${verb}`);
    }
  }
}

/** Only the words that were said, so a change leaves the others as they are. */
function words(from: unknown): Partial<GroupWords> {
  const said = (from ?? {}) as Record<string, unknown>;
  const { label, what, join } = said;
  for (const [key, v] of Object.entries({ label, what, join }))
    if (v !== undefined && typeof v !== "string" && !(key === "join" && v === null))
      throw refused(`a group's \`${key}\` is text`);
  return {
    ...(typeof label === "string" ? { label } : {}),
    ...(typeof what === "string" ? { what } : {}),
    ...(join === undefined ? {} : { join: join as string | null }),
  };
}

function people(from: unknown): { email: string; until: string | null }[] {
  if (!Array.isArray(from)) throw refused("give a list of people, such as [{ email }]");
  return from.map((one) => {
    const { email, until } = (one ?? {}) as Record<string, unknown>;
    if (until !== undefined && until !== null && typeof until !== "string")
      throw refused("say when it ends as a date, such as 2027-12-19");
    return { email: String(email ?? ""), until: until ?? null };
  });
}

const whole = (n: unknown, usual: number, least: number, most: number): number =>
  Number.isInteger(n) ? Math.min(Math.max(n as number, least), most) : usual;

const refused = (reason: string) => new ContentFlurryError("CF-MEM009", { reason });
