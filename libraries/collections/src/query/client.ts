/*
 * How code asks a collection: `posts.find({ query: { … } })`. Each call becomes a request (the
 * collection, a verb, and what it's about) that the app answers and checks. Code in a sandbox loads
 * this file too, so it imports nothing.
 */

export type Plain = string | number | boolean;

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
 * What records have to have: a value in an indexed field, the id of a record they link to, or what
 * that record has to have, such as `{ categories: { slug: "dinner" } }`. `id` and `status` work too.
 */
export interface Query {
  [field: string]: Plain | Test | Query;
}

/** Which fields come along: `{ title: true }` is only those, and `{ body: false }` is all but those. */
export type Fields = Record<string, boolean>;

/** Linked records that come along in place of their ids, such as `{ categories: true }`. */
export interface With {
  [field: string]:
    | boolean
    | {
        fields?: Fields;
        with?: With;
        /** For what links back, such as a category's posts: how many, and in which order. */
        limit?: number;
        sort?: Record<string, 1 | -1>;
        /** For pictures: "small", "medium", "large", "original" or a width, such as 800. */
        size?: string | number;
      };
}

/** What a collection holds: its fields, and what those that link to other records bring. */
export interface Kind {
  fields: object;
  links: object;
  /** What a record's address is: text in a collection with pages, and null in others. */
  url?: string | null;
}
/** A collection nobody described. */
export interface AnyKind extends Kind {
  // biome-ignore lint/suspicious/noExplicitAny: whoever wrote the collection knows what its fields hold
  fields: { [field: string]: any };
  // biome-ignore lint/suspicious/noExplicitAny: as above
  links: { [field: string]: any };
}
/** Names to suggest while someone types. Others are fine too. */
export type Named<K extends Kind, V> = { [field in keyof K["fields"]]?: V };

export interface GetOptions<K extends Kind = AnyKind, W extends With = With> {
  fields?: Fields & Named<K, boolean>;
  with?: W & { [field in keyof K["links"]]?: With[string] };
  /** With the changes that aren't live yet, and what never was. It needs permission to see drafts. */
  drafts?: boolean;
  /** In this language, such as `"fr"`. */
  locale?: string;
}

export interface FindOptions<K extends Kind = AnyKind, W extends With = With>
  extends GetOptions<K, W> {
  query?: Query & Named<K, Query[string]>;
  /**
   * By an indexed field: 1 is A to Z and oldest first, -1 the other way around. `{ order: 1 }` is the
   * order someone put them in by hand.
   */
  sort?: Record<string, 1 | -1> & Named<K, 1 | -1>;
  /** Default 50, and at most 500. After `find`, `update`, `publish` and `remove` act on every match without one. */
  limit?: number;
  skip?: number;
}

/** One record by its id, or the first that matches a query. */
export type Which<K extends Kind> = string | { query: Query & Named<K, Query[string]> };
/** What one that may not be there yet has, such as `{ query: { slug: "soup" } }`. Only plain values. */
export type Has<K extends Kind> = { query: Record<string, Plain> & Named<K, Plain> };

/** One saved version of a record, newest first. What's live and what's being worked on can be two of them. */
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

/** What the app is asked. It answers with records, one, a number or nothing. */
export type Call = (collection: string, verb: string, ask: Record<string, unknown>) => unknown;

/** What an app adds to the client. */
export interface ClientOptions {
  /** Makes what came back into the app's records, such as giving each methods. Arrays come one by one. */
  // biome-ignore lint/suspicious/noExplicitAny: what comes back is the app's own JSON
  record?: (found: any) => any;
  /** More verbs for a collection, by name. */
  more?: (name: string) => Record<string, unknown>;
  /** More verbs after `find`, which act on every match: `every(verb, data)` asks for them. */
  // biome-ignore lint/suspicious/noExplicitAny: each verb says what it gives
  found?: (every: (verb: string, data?: unknown) => any) => Record<string, unknown>;
}

/**
 * The collections as code asks them: `of("posts").find({ … })`. Each collection's verbs are made once.
 * What the verbs give is the app's to say, in its own types.
 */
export function collections(
  call: Call,
  { record = (found) => found, more, found: moreFound }: ClientOptions = {},
): (name: string) => Record<string, unknown> {
  // biome-ignore lint/suspicious/noExplicitAny: what comes back is the app's own JSON
  const shape = (found: any): any =>
    Array.isArray(found)
      ? found.map(shape)
      : found === null || typeof found !== "object"
        ? found
        : record(found);
  const made = new Map<string, Record<string, unknown>>();
  const collection = (name: string): Record<string, unknown> => ({
    get: async (which: unknown, options?: object) =>
      shape(
        call(
          name,
          "get",
          typeof which === "string"
            ? { which, options }
            : { which, options: { ...(which as object), ...options } },
        ),
      ),
    find: (options: object = {}, ...extra: unknown[]) => {
      // As in MongoDB. Leaving it out would ask for everything.
      if (extra.length)
        throw new Error(
          `${name}.find takes one object, such as { query: { … }, sort: { … }, limit: 3 }`,
        );
      const every = (verb: string, data?: unknown) =>
        call(name, verb, { every: true, options, data });
      return {
        // biome-ignore lint/suspicious/noThenProperty: awaiting it is how the list is fetched
        then: (done?: (v: unknown) => unknown, failed?: (e: unknown) => unknown) =>
          new Promise((resolve) => resolve(shape(call(name, "find", { options })))).then(
            done,
            failed,
          ),
        count: async () => every("count"),
        update: async (data: unknown) => every("update", data),
        publish: async () => every("publish"),
        remove: async () => every("remove"),
        ...moreFound?.(every),
      };
    },
    create: async (data: unknown, options?: object) =>
      shape(call(name, "create", { data, options })),
    update: async (which: unknown, data: unknown, options?: object) =>
      shape(call(name, "update", { which, data, options })),
    upsert: async (which: unknown, data: unknown, options?: object) =>
      shape(call(name, "upsert", { which, data, options })),
    publish: async (which: unknown, options?: object) =>
      shape(call(name, "publish", { which, options })),
    remove: async (which: unknown) => shape(call(name, "remove", { which })),
    versions: async (which: unknown) => call(name, "versions", { which }),
    version: async (which: unknown, version: string) => call(name, "version", { which, version }),
    revert: async (which: unknown, version: string) =>
      shape(call(name, "revert", { which, version })),
    order: async () => call(name, "order", {}),
    reorder: async (ids: readonly string[]) => {
      call(name, "reorder", { ids });
    },
    ...more?.(name),
  });
  return (name) => {
    const one = made.get(name) ?? collection(name);
    made.set(name, one);
    return one;
  };
}
