// How code asks for content: the same in a theme, a plugin and the admin. It runs in the sandbox too, so
// it imports nothing. Every call goes to the site as a type, a verb and what it's about, and the site
// checks who asks (see `ContentService` in the core).

type Plain = string | number | boolean;

/** Ways to compare a field, in MongoDB's words, such as `{ $gt: "2026-12-01" }`. All of them must be true. */
export interface Test {
  $gt?: Plain;
  $gte?: Plain;
  $lt?: Plain;
  $lte?: Plain;
  /** Any of these. */
  $in?: readonly Plain[];
  $ne?: Plain;
  /** Whether there's a value at all. */
  $exists?: boolean;
}

/**
 * What items have to have: a value in an indexed field, the id of an item they link to, or what that
 * item has to have, such as `{ categories: { slug: "dinner" } }`. `id` and `status` work too.
 */
export interface Query {
  [field: string]: Plain | Test | Query;
}

/** Which fields come along: `{ title: true }` is only those, and `{ body: false }` is all but those. */
export type Fields = Record<string, boolean>;

/** Linked items that come along in place of their ids, such as `{ categories: true }`. */
export interface With {
  [field: string]: boolean | { fields?: Fields; with?: With };
}

export interface GetOptions {
  fields?: Fields;
  with?: With;
  /** With the changes that aren't live yet, and what never was. It needs permission to see drafts. */
  drafts?: boolean;
  /** In this language, such as `"fr"`. */
  locale?: string;
}

export interface FindOptions extends GetOptions {
  query?: Query;
  /**
   * By an indexed field: 1 is A to Z and oldest first, -1 the other way around. `{ reads: -1 }` is what's
   * read most, and `{ likes: -1 }` what's liked most. `{ postOrder: 1 }` is the order the owner gave all
   * posts, and `{ categories: 1 }` the one they gave the posts of the category in `query`.
   */
  sort?: Record<string, 1 | -1>;
  /** Default 50, and at most 500. After `find`, `update`, `publish` and `remove` act on every match without one. */
  limit?: number;
  skip?: number;
}

/** One item, such as a post. Its fields are on it: `post.title`. */
export interface Item {
  id: string;
  type: string;
  slug: string | null;
  url: string | null;
  /** `published` for what's live. Others only come with `drafts`, or in types without pages. */
  status: string;
  /** When it last said something else. */
  editedAt: string;
  /** What's linked to it: the items in one of its fields, or those that link to it, such as a category's `posts`. */
  related(to: string, options?: FindOptions): Promise<Item[]>;
  // biome-ignore lint/suspicious/noExplicitAny: whoever wrote the type knows what its fields hold
  [field: string]: any;
}

/** A list that isn't fetched until you `await` it. A verb after it acts on every match, and says how many. */
export interface Found extends PromiseLike<Item[]> {
  /** Change these fields of every match. */
  update(data: Record<string, unknown>): Promise<number>;
  publish(): Promise<number>;
  /** Move every match to the trash, for 30 days. */
  remove(): Promise<number>;
  count(): Promise<number>;
}

type Which = string | { query: Query };

/** One kind of content. A verb on it acts on one item, by its id or the first that matches a query. */
export interface ContentOf {
  get(which: Which | ({ query: Query } & GetOptions), options?: GetOptions): Promise<Item | null>;
  find(options?: FindOptions): Found;
  /** A draft. Publish it to put it on the site. */
  create(data: Record<string, unknown>, options?: { locale?: string }): Promise<Item>;
  /** Change some of its fields. What's live stays as it is until you publish. */
  update(which: Which, data: Record<string, unknown>): Promise<Item>;
  publish(which: Which): Promise<Item>;
  /** Move it to the trash, where the owner can bring it back for 30 days. */
  remove(which: Which): Promise<Item>;
  /** What's linked to one: the items in one of its fields, or those that link to it, such as a category's `posts`. */
  related(id: string, to: string, options?: FindOptions): Promise<Item[]>;
}

/** Every kind of content by its name: `content.posts`. */
export type Content = Record<string, ContentOf>;

/** What the site is asked. It answers with items, one, a number or nothing. */
export type ContentCall = (type: string, verb: string, ask: Record<string, unknown>) => unknown;

/** Words every item has, so a field can't be called one of them. `slug` can only be the address. */
export const itemWords = [
  "id",
  "type",
  "url",
  "status",
  "editedAt",
  "comments",
  "authors",
  "related",
];

export function contentFor(call: ContentCall): Content {
  // biome-ignore lint/suspicious/noExplicitAny: what comes back is the site's own JSON
  const item = (found: any): any => {
    if (Array.isArray(found)) return found.map(item);
    if (found === null || typeof found !== "object") return found;
    // Linked items that came along are items too.
    for (const value of Object.values(found))
      for (const one of Array.isArray(value) ? value : [value])
        if (one?.id && one.type && "editedAt" in one) item(one);
    return Object.defineProperty(found, "related", {
      value: async (to: string, options?: FindOptions) =>
        item(call(found.type, "related", { id: found.id, to, options })),
      configurable: true,
    });
  };
  const kinds = new Map<string, ContentOf>();
  const kind = (type: string): ContentOf => ({
    get: async (which, options) =>
      item(
        call(
          type,
          "get",
          typeof which === "string"
            ? { which, options }
            : { which, options: { ...which, ...options } },
        ),
      ),
    find: (options = {}) => {
      const all = (verb: string, data?: unknown) =>
        call(type, verb, { every: true, options, data }) as number;
      return {
        // biome-ignore lint/suspicious/noThenProperty: awaiting it is how the list is fetched
        then: (done, failed) =>
          new Promise<Item[]>((resolve) => resolve(item(call(type, "find", { options })))).then(
            done,
            failed,
          ),
        count: async () => all("count"),
        update: async (data) => all("update", data),
        publish: async () => all("publish"),
        remove: async () => all("remove"),
      };
    },
    create: async (data, options) => item(call(type, "create", { data, options })),
    update: async (which, data) => item(call(type, "update", { which, data })),
    publish: async (which) => item(call(type, "publish", { which })),
    remove: async (which) => item(call(type, "remove", { which })),
    related: async (id, to, options) => item(call(type, "related", { id, to, options })),
  });
  return new Proxy({} as Content, {
    get(_, type) {
      // `then` would make `await content` hang, and nothing is called by a symbol.
      if (typeof type !== "string" || type === "then" || type === "toJSON") return undefined;
      const one = kinds.get(type) ?? kind(type);
      kinds.set(type, one);
      return one;
    },
  });
}
