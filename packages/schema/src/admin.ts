// What the admin's own code has beside `people` and `groups`: teams, and helping members sign in. It's
// never in the sandbox, so a plugin has no word for any of it. The broker still checks who's asking.
import {
  type People,
  type PeopleCall,
  type PeopleQuery,
  type Person,
  peopleFor,
} from "./people.ts";

/** One of someone's passkeys. */
export interface Passkey {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  /** It stops working, and they're signed out everywhere and told by email. */
  remove(): Promise<void>;
}

/** Helping one member sign in. They're told by email about everything but being looked at. */
export interface SignInHelp {
  passkeys(): Promise<Passkey[]>;
  /** All of them, such as when several devices were stolen. */
  removePasskeys(): Promise<void>;
  /**
   * Let an email sign them in again after they lost their passkey. Only once the wait they were told
   * about is over, since it's the real owner's chance to stop it.
   */
  enableEmailCodes(): Promise<void>;
  /** Email them a link that signs them in, for someone who can't find the way. */
  sendEmailCode(): Promise<void>;
  signOut(): Promise<void>;
}

type Members = People["members"];
export interface AdminPeople {
  staff: People["staff"];
  subscribers: People["subscribers"];
  members: Omit<Members, "get"> & {
    get(which: string | { query: PeopleQuery }): ReturnType<Members["get"]> & SignInHelp;
    /** They get an email that they can sign in. */
    create(person: { email: string }): Promise<Person>;
  };
}

export function adminPeopleFor(call: PeopleCall): AdminPeople {
  const people = peopleFor(call);
  const members = {
    ...people.members,
    get: (which: string | { query: PeopleQuery }) => {
      const about = { which: { query: typeof which === "string" ? { id: which } : which.query } };
      const ask = async (verb: string, more = {}) =>
        call("members", verb, { ...about, ...more }) as never;
      const help: SignInHelp = {
        passkeys: async () =>
          ((await ask("passkeys")) as Omit<Passkey, "remove">[]).map((key) => ({
            ...key,
            remove: () => ask("removePasskeys", { key: key.id }),
          })),
        removePasskeys: () => ask("removePasskeys"),
        enableEmailCodes: () => ask("enableEmailCodes"),
        sendEmailCode: () => ask("sendEmailCode"),
        signOut: () => ask("signOut"),
      };
      return { ...people.members.get(which), ...help };
    },
  };
  return new Proxy(people, {
    get: (all, name) => (name === "members" ? members : Reflect.get(all, name)),
  }) as unknown as AdminPeople;
}

// Teams ----------------------------------------------------------------------------------------------

export interface TeamWords {
  /** What the admin calls it, such as "News team". */
  label: string;
  /** What it stands for: a short word, such as `team` or `region`. */
  kind?: string;
  what?: string;
  /** Everyone in it has these, on top of their own. */
  roles?: string[];
}

/** What you can do with the staff in one team. */
export interface TeamMembers {
  /** By id, since staff don't need to give an address. */
  addMembers(people: { id: string }[]): Promise<void>;
  removeMembers(people: { id: string }[]): Promise<void>;
  hasMember(person: { id: string }): Promise<boolean>;
  findMembers(): Promise<{ id: string; name: string }[]>;
}

export interface Team extends Required<TeamWords>, TeamMembers {
  /** For code and links. It stays when the label changes. */
  name: string;
}

/** Staff who share roles. Members, customers and other users are in groups instead. */
export interface TeamsApi {
  get(name: string): PromiseLike<Team | null> & TeamMembers;
  find(): Promise<Team[]>;
  create(team: TeamWords & { name: string; members?: { id: string }[] }): Promise<Team>;
  /** With `members`, exactly those are in it afterward. */
  update(name: string, changes: Partial<TeamWords> & { members?: { id: string }[] }): Promise<Team>;
  /** Who's in it loses the roles it gave them, and keeps their own. */
  remove(name: string): Promise<void>;
}

export function teamsFor(call: (verb: string, ask: Record<string, unknown>) => unknown): TeamsApi {
  // biome-ignore lint/suspicious/noExplicitAny: what comes back is the site's own JSON
  const ask = async (verb: string, about: Record<string, unknown> = {}): Promise<any> =>
    call(verb, about);
  const membersOf = (name: string): TeamMembers => ({
    addMembers: (people) => ask("addMembers", { name, people }),
    removeMembers: (people) => ask("removeMembers", { name, people }),
    hasMember: async ({ id }) =>
      (await ask("findMembers", { name })).some((one: { id: string }) => one.id === id),
    findMembers: () => ask("findMembers", { name }),
  });
  const team = (found: Team) => ({ ...found, ...membersOf(found.name) });
  return {
    get: (name) => ({
      ...membersOf(name),
      // biome-ignore lint/suspicious/noThenProperty: awaiting it is how the team is fetched
      then: (done, failed) =>
        ask("get", { name })
          .then((found) => found && team(found))
          .then(done, failed),
    }),
    find: () => ask("find").then((all) => all.map(team)),
    create: (said) => ask("create", { ...said }).then(team),
    update: (name, changes) => ask("update", { name, changes }).then(team),
    remove: (name) => ask("remove", { name }),
  };
}
