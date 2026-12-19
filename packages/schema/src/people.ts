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

// People ---------------------------------------------------------------------------------------------

/** Which people: by id, address, one of your groups, or for staff a role. All of them must be true. */
export interface PeopleQuery {
  id?: string;
  email?: string;
  group?: string;
  /** Only `staff`: such as `owner`. */
  role?: string;
  /** Only `members`. */
  banned?: boolean;
}

/** What you can do for one person, or for everyone a `find` matches. Each says how many it was for. */
export interface PeopleActions {
  /** Put them in your groups, such as `joinGroups(["vip"], { until: "2027-12-19" })`. Never staff. */
  joinGroups(names: string[], options?: { until?: string | null }): Promise<number>;
  leaveGroups(names: string[]): Promise<number>;
  /** The names of your groups they're in. */
  getGroups(): Promise<string[]>;
  /**
   * Email each of them, without learning their addresses. Plain text. Members and your own kinds get
   * why, from your `emails`, and a link to stop them. Says how many it's on its way to.
   */
  email(message: { subject: string; text: string }): Promise<number>;
  /** Take them off the email list. After `find` it needs a `query`. */
  unsubscribe(): Promise<number>;
  /** Stop the members with these addresses from signing in and commenting. They're told by email. */
  ban(): Promise<number>;
  unban(): Promise<number>;
  /** Erase them, as when they ask for it. It can't be undone. After `find` it needs a `query`. */
  remove(): Promise<number>;
}

/** The same on someone you `await`ed, whose `email` is their address. */
export type PersonActions = Omit<PeopleActions, "email">;

export interface FindPeople {
  query?: PeopleQuery;
  /** Default 50, and at most 500. Actions after `find` are for every match without one. */
  limit?: number;
  skip?: number;
}

/** A list that isn't fetched until you `await` it. */
export interface FoundPeople<P> extends PromiseLike<(P & PersonActions)[]>, PeopleActions {
  count(): Promise<number>;
}

export interface PeopleOf<P> {
  get(
    which: string | { query: PeopleQuery },
  ): PromiseLike<(P & PersonActions) | null> & PeopleActions;
  find(options?: FindPeople): FoundPeople<P>;
}

/** Someone the site knows by their address. */
export interface Person {
  id: string;
  kind: string;
  email: string;
  addedAt: string;
}

/** Everyone there is, by kind: `people.members`, and the kinds in your definition, such as `people.customers`. */
export type People = {
  /** People with an account on the public site. */
  members: PeopleOf<Person & { banned: boolean }>;
  /** Who works on the site. Their addresses are never shared. */
  staff: PeopleOf<{ id: string; kind: "staff"; name: string; roles: string[] }>;
  /** Who gets new posts by email. */
  subscribers: Omit<PeopleOf<Person>, "find"> & {
    find(options?: FindPeople): Omit<FoundPeople<Person>, "email"> & {
      /** Everyone on the list gets the site's own email about a live page, once. */
      email(about: { doc: string }): Promise<number>;
    };
    /** They get an email to confirm it, so it says nothing about whether they're on the list. */
    create(person: { email: string }): Promise<void>;
  };
} & {
  [kind: string]: PeopleOf<Person> & {
    /** Keep someone, or keep them for longer when they're there already. */
    create(person: { email: string }): Promise<Person & PersonActions>;
  };
};

/** What the site is asked about people of one kind. */
export type PeopleCall = (kind: string, verb: string, ask: Record<string, unknown>) => unknown;

export function peopleFor(call: PeopleCall): People {
  const kind = (name: string) => {
    // biome-ignore lint/suspicious/noExplicitAny: what comes back is the site's own JSON
    const ask = async (verb: string, about: Record<string, unknown>): Promise<any> => {
      const { query = {} } = (about.which ?? {}) as FindPeople;
      // Left out on the way to the site, it would be about everyone.
      for (const [key, value] of Object.entries(query))
        if (value === undefined || value === null)
          throw new Error(`people.${name}: \`${key}\` in the query is empty.`);
      return call(name, verb, about);
    };
    const actions = (which: FindPeople): PeopleActions => ({
      joinGroups: (groups, options) => ask("joinGroups", { which, groups, until: options?.until }),
      leaveGroups: (groups) => ask("leaveGroups", { which, groups }),
      getGroups: () => ask("getGroups", { which }),
      email: (message) => ask("email", { which, message }),
      unsubscribe: () => ask("unsubscribe", { which }),
      ban: () => ask("ban", { which }),
      unban: () => ask("unban", { which }),
      remove: () => ask("remove", { which }),
    });
    // On someone who's been found, `email` is their address.
    const person = (found: { id: string }) => {
      if (!found) return found;
      const { email: _, ...does } = actions({ query: { id: found.id } });
      return { ...found, ...does };
    };
    return {
      get: (which: string | { query: PeopleQuery }) => {
        const query = typeof which === "string" ? { id: which } : which.query;
        return {
          ...actions({ query }),
          // biome-ignore lint/suspicious/noThenProperty: awaiting it is how they're fetched
          then: (done: never, failed: never) =>
            ask("find", { which: { query, limit: 1 } })
              .then(([one]) => person(one) ?? null)
              .then(done, failed),
        };
      },
      find: (which: FindPeople = {}) => ({
        ...actions(which),
        count: () => ask("count", { which }),
        // biome-ignore lint/suspicious/noThenProperty: as above
        then: (done: never, failed: never) =>
          ask("find", { which })
            .then((all) => all.map(person))
            .then(done, failed),
      }),
      create: ({ email }: { email: string }) => ask("create", { email }).then(person),
    };
  };
  return new Proxy({} as unknown as People, {
    get: (_, name) =>
      // `then` would make `await people` hang, and nothing is called by a symbol.
      typeof name !== "string" || name === "then" || name === "toJSON" ? undefined : kind(name),
  });
}
