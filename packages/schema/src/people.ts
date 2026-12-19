// How code asks about people: the same in a plugin and the admin. It runs in the sandbox too, so it
// imports nothing. Every call goes to the site, which checks who asks.

/** Who to put in a group, by address, and until when (an ISO date). Without `until`, it doesn't end. */
export interface Joining {
  email: string;
  until?: string | null;
}

export interface GroupWords {
  /** What members see, such as "Supporters". */
  label: string;
  /** Who's in it, for the owner, such as "people who give each month". */
  what?: string;
  /** The page of the site where someone can join, such as `/give`. */
  join?: string | null;
}

/** What you can do with the members of one group. */
export interface GroupMembers {
  /**
   * Put people in it, at most 1000 at a time. Someone who hasn't joined the site yet is in it once they
   * do. Doing it again changes when it ends.
   */
  addMembers(people: Joining[]): Promise<void>;
  removeMembers(people: { email: string }[]): Promise<void>;
  hasMember(person: { email: string }): Promise<boolean>;
  /** Who's in it now, the newest first. Default 50, and at most 500. */
  findMembers(options?: {
    limit?: number;
    skip?: number;
  }): Promise<{ email: string; until: string | null }[]>;
}

export interface Group extends Required<GroupWords>, GroupMembers {
  name: string;
}

/** Groups of members, customers and other users. Staff are in teams instead. */
export interface GroupsApi {
  /** One group, or null: `await groups.get("supporters")`. Its members don't need the `await` first. */
  get(name: string): PromiseLike<Group | null> & GroupMembers;
  find(): Promise<Group[]>;
  create(group: GroupWords & { name: string }): Promise<Group>;
  update(name: string, changes: Partial<GroupWords>): Promise<Group>;
  /** Not while a page is kept for it. */
  remove(name: string): Promise<void>;
}

/** What the site is asked about groups. */
export type GroupCall = (verb: string, ask: Record<string, unknown>) => unknown;

export function groupsFor(call: GroupCall): GroupsApi {
  // biome-ignore lint/suspicious/noExplicitAny: what comes back is the site's own JSON
  const ask = async (verb: string, about: Record<string, unknown> = {}): Promise<any> =>
    call(verb, about);
  const membersOf = (name: string): GroupMembers => ({
    addMembers: (people) => ask("addMembers", { name, people }),
    removeMembers: (people) => ask("removeMembers", { name, people }),
    hasMember: ({ email }) => ask("hasMember", { name, email }),
    findMembers: (options) => ask("findMembers", { name, options }),
  });
  const group = (found: Group) => ({ ...found, ...membersOf(found.name) });
  return {
    get: (name) => ({
      ...membersOf(name),
      // biome-ignore lint/suspicious/noThenProperty: awaiting it is how the group is fetched
      then: (done, failed) =>
        ask("get", { name })
          .then((found) => found && group(found))
          .then(done, failed),
    }),
    find: () => ask("find").then((all) => all.map(group)),
    create: (said) => ask("create", { ...said }).then(group),
    update: (name, changes) => ask("update", { name, changes }).then(group),
    remove: (name) => ask("remove", { name }),
  };
}
