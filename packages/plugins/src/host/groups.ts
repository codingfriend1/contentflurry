import {
  type Ask,
  type Broker,
  ContentFlurryError,
  type Group,
  type GroupWords,
  type Principal,
  whole,
} from "@contentflurry/core";

/** What only looks, so a check can wait for it. */
export const groupReads: ReadonlySet<string> = new Set([
  "get",
  "find",
  "members.has",
  "members.find",
]);

/**
 * One call of a plugin's `groups`, as it comes out of the sandbox. A plugin calls its groups by their
 * own names, and here they get the plugin's in front: `supporters` is `donations:supporters`.
 */
export function askGroups({ groups }: Broker, p: Principal, verb: string, ask: Ask): unknown {
  const mine = `${p.id.slice("plugin:".length)}:`;
  const name = mine + String(ask.name ?? "");
  const shown = (group: Group) => ({ ...group, name: group.name.slice(mine.length) });
  switch (verb) {
    case "get": {
      const group = groups.get(name);
      return group && shown(group);
    }
    case "find":
      return groups
        .find()
        .filter((g) => g.name.startsWith(mine))
        .map(shown);
    case "create":
      return shown(groups.create(p, name, words(ask)));
    case "update":
      return shown(groups.update(p, name, words(ask.changes)));
    case "remove":
      return groups.remove(p, name);
    case "members.add":
      return groups.addMembers(p, name, people(ask.people));
    case "members.remove":
      return groups.removeMembers(p, name, people(ask.people));
    case "members.has":
      return groups.hasMember(p, name, String(ask.email ?? ""));
    case "members.find": {
      const { limit, skip } = (ask.options ?? {}) as Ask;
      return groups
        .findMembers(p, name, { limit: whole(limit, 50, 1, 500), skip: whole(skip, 0, 0) })
        .map(({ email, until }) => ({ email, until }));
    }
    default:
      throw refused(`groups can't ${verb}`);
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

const refused = (reason: string) => new ContentFlurryError("CF-MEM009", { reason });
