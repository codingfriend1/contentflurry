// What the admin's own code has beside `people` and `groups`: teams, and helping members sign in. It's
// never in the sandbox, so a plugin has no word for any of it. The broker still checks who's asking.
import {
  type AnyKind,
  type CommentKind,
  type ContentCall,
  type ContentOf,
  contentFor,
  type FindOptions,
  type Found,
  type GetOptions,
  type Item,
  itemsFor,
} from "./content.ts";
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
  /** A kind that a plugin keeps, by its full name: `people.of("shop:customers")`. */
  of(kind: string): People[string];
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
    get: (all, name) => {
      if (name === "of") return (kind: string) => all[kind];
      return name === "members" ? members : Reflect.get(all, name);
    },
  }) as unknown as AdminPeople;
}

// Content --------------------------------------------------------------------------------------------

/** One version of an item, newest first. What's live and what's being worked on can be two of them. */
export interface Version {
  id: string;
  createdBy: string;
  createdAt: string;
  message: string | null;
  /** It's what visitors see. */
  published: boolean;
  /** It's what's being worked on. */
  current: boolean;
}

type Which = string | Parameters<ContentOf["update"]>[0];

/** What the site keeps about an item beside its fields. */
export interface Saved {
  /** The version its fields come from, to change that one and no later one. */
  version: string;
  /** Who made it: the id of a person, Claude or a plugin. */
  createdBy: string;
  createdAt: string;
  /** When anything about it last changed, publishing included. */
  updatedAt: string;
  /** Visitors can open it. */
  live: boolean;
  /** Something about it isn't live: changes, or all of it. */
  changed: boolean;
  /** It goes live by itself later. */
  scheduled: boolean;
  /** Who it's for once it's live. */
  audience: "everyone" | "members" | "team";
}

/** An item as the admin gets it. */
export type AdminItem = Item & { saved: Saved };

/** For the admin's lists. `sort` also takes the title, `createdAt` and `updatedAt`, with `drafts`. */
export interface AdminFindOptions extends FindOptions {
  /** Words in its title or address. */
  search?: string;
  /** The id of who made it. */
  author?: string;
  /** Where it stands. `changes` are live with something newer that isn't. */
  state?: "draft" | "scheduled" | "live" | "changes" | "unpublished";
}

interface AdminFound extends Omit<Found, "then"> {
  /** Awaiting it gives the items. */
  then: PromiseLike<AdminItem[]>["then"];
}

/** What the admin can do with a kind of content, beside what a plugin can. */
export interface AdminContentOf
  extends Omit<ContentOf<AnyKind>, "get" | "find" | "create" | "update" | "publish"> {
  /** At most 1,000 at once. */
  find(options?: AdminFindOptions): AdminFound;
  get(
    which: Parameters<ContentOf<AnyKind>["get"]>[0],
    options?: GetOptions,
  ): Promise<AdminItem | null>;
  /** `message` is what the history says about it. */
  create(
    data: Record<string, unknown>,
    options?: { locale?: string; message?: string },
  ): Promise<Item>;
  update(
    which: Which,
    data: Record<string, unknown>,
    options?: {
      message?: string;
      /** The version they were looking at. When someone saved after that, it's refused, not overwritten. */
      version?: string;
    },
  ): Promise<Item>;
  /** With `heed`, a plugin's advice stops it too, so they can read that first. */
  publish(which: Which, options?: { heed?: boolean }): Promise<Item>;
  /** Off the site. It's kept as a draft. */
  unpublish(which: Which): Promise<Item>;
  versions(id: string): Promise<Version[]>;
}

type BuiltIn = "posts" | "pages" | "categories" | "tags" | "menus" | "site" | "design";
export type AdminContent = { comments: ContentOf<CommentKind> } & {
  [type in BuiltIn]: AdminContentOf;
} & { of(type: string): AdminContentOf };

export function adminContentFor(call: ContentCall): AdminContent {
  const content = contentFor(call);
  const item = itemsFor(call);
  const of = (type: string): AdminContentOf => ({
    ...(content[type] as unknown as AdminContentOf),
    update: async (which, data, options) => item(call(type, "update", { which, data, options })),
    publish: async (which, options) => item(call(type, "publish", { which, options })),
    unpublish: async (which) => item(call(type, "unpublish", { which })),
    versions: async (id) => call(type, "versions", { which: id }) as Version[],
  });
  return new Proxy({} as AdminContent, {
    get(_, type) {
      if (type === "of") return of;
      return typeof type !== "string" || type === "comments" || type === "plugins"
        ? Reflect.get(content, type)
        : of(type);
    },
  });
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
