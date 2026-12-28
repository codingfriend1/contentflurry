// What the admin's own code has beside `people`: passkeys, and helping members sign in. It's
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

type Which = string | Parameters<ContentOf["update"]>[0];

/** What the site keeps about an item beside its fields. */
export interface Saved {
  locale: string;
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
  /** After the item with this id, for the next step of a long list. Given, even empty, it goes by id. */
  after?: string;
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
  ): Promise<AdminItem>;
  update(
    which: Which,
    data: Record<string, unknown>,
    options?: { message?: string; version?: string | undefined },
  ): Promise<AdminItem>;
  /** With `heed`, a plugin's advice stops it too, so they can read that first. */
  publish(
    which: Which,
    options?: { heed?: boolean; version?: string | undefined },
  ): Promise<AdminItem>;
  /** Off the site. It's kept as a draft. */
  unpublish(which: Which): Promise<Item>;
  /** Drop the changes that aren't live, so it says what's live again. */
  discard(which: Which): Promise<Item>;
}

type BuiltIn = "posts" | "pages" | "categories" | "tags" | "menus" | "branding" | "design";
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
    discard: async (which) => item(call(type, "discard", { which })),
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
