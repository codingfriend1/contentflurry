// How code asks for content: the same in a theme, a plugin and the admin. It runs in the sandbox too, so
// it imports only what the sandbox has too: the collections library's client, and one helper. Every call
// goes to the site as a type, a verb and what it's about, and the site checks who asks (see
// `ContentService` in the core).

import {
  type AnyKind as AnyCollection,
  type Call,
  type Kind as Collection,
  collections,
  type FindOptions,
  type GetOptions,
  type Has,
  type Version,
  type Which,
  type With,
} from "@contentflurry/collections/client";
// By the package's own name, which the sandbox knows it by too.
import { counted, type Insights } from "@contentflurry/schema/insights";

export type {
  Fields,
  FindOptions,
  GetOptions,
  Query,
  Test,
  Version,
  With,
} from "@contentflurry/collections/client";

// Declared here, so code that adds to this module's kinds can name them.
/** What a kind of content holds: its fields, and what those that link to other content bring. */
export interface Kind extends Collection {}
/** A kind nobody described. `contentflurry types` describes every kind a site has. */
export interface AnyKind extends AnyCollection {}

/** What the site says about every item. */
export interface ItemBase {
  id: string;
  type: string;
  slug: string | null;
  /** The address of its page, such as `/blog/soup`. Null without one, as in a kind that has no pages. */
  url: string | null;
  /** `published` for what's live. Others only come with `drafts`, or in types without pages. */
  status: string;
  /** When it last said something else. */
  editedAt: string;
  /**
   * Which saved version this is, in a kind that keeps versions. Give it back to `update`, which is
   * refused when someone saved after it, so nobody's change is lost.
   */
  version?: string;
  /** What's linked to it: the items in one of its fields, or those that link to it, such as a category's `posts`. */
  related(to: string, options?: FindOptions): Promise<Item[]>;
  /** The comments on it, newest first. On a comment, the answers to it. */
  comments(options?: FindOptions<CommentKind>): Promise<Item<CommentKind>[]>;
  /** Who it's by, as they want to be shown. Empty when there's nobody to name. */
  authors(): Promise<{ name: string }[]>;
}

/**
 * What the site works out from an item's formatted text, for a list that needn't read the text itself.
 * They only come when `fields` asks for them: `{ title: true, words: true }`.
 */
export interface TextFacts {
  /** How many words it has, such as for a reading time. */
  words?: number;
  /** Its first words as plain text, about 300 characters, for when there's no excerpt. */
  summary?: string;
  /** The addresses of its embeds, such as videos, in order. */
  embeds?: string[];
}

/** Ready for an `href` in a kind with pages, and in one nobody described. */
// biome-ignore lint/suspicious/noExplicitAny: nobody said whether it has pages
type Url<K extends Kind> = K extends { url: infer U } ? U : any;

/** One item, such as a post. Its fields are on it: `post.title`. With `W`, links hold the items themselves. */
export type Item<K extends Kind = AnyKind, W = unknown> = (W extends { comments: unknown }
  ? Omit<ItemBase, "comments" | "url"> & { comments: Item<CommentKind>[] }
  : Omit<ItemBase, "url">) & { url: Url<K> } & (W extends { insights: unknown }
    ? { insights: Insights }
    : unknown) &
  Omit<TextFacts, keyof K["fields"]> &
  Omit<K["fields"], keyof ItemBase | (keyof W & keyof K["links"])> &
  Pick<K["links"], keyof W & keyof K["links"]>;

/** A list that isn't fetched until you `await` it. A verb after it acts on every match, and says how many. */
export interface Found<K extends Kind = AnyKind, W = unknown> extends PromiseLike<Item<K, W>[]> {
  /** Change these fields of every match. */
  update(data: Partial<K["fields"]>): Promise<number>;
  publish(): Promise<number>;
  /** Move every match to the trash, for 30 days. */
  remove(): Promise<number>;
  count(): Promise<number>;
  /** What's counted about each, such as `(await content.posts.find().insights())[0].views`. */
  insights(): Promise<({ id: string } & Insights)[]>;
}

/** One kind of content. A verb on it acts on one item, by its id or the first that matches a query. */
export interface ContentOf<K extends Kind = AnyKind> {
  get<const W extends With = Record<never, never>>(
    which: string | (Omit<FindOptions<K, W>, "limit" | "query"> & Exclude<Which<K>, string>),
    options?: GetOptions<K, W>,
  ): Promise<Item<K, W> | null>;
  find<const W extends With = Record<never, never>>(options?: FindOptions<K, W>): Found<K, W>;
  /** A draft. Publish it to put it on the site. */
  create(data: Partial<K["fields"]>, options?: { locale?: string }): Promise<Item<K>>;
  /**
   * Change some of its fields. What's live stays as it is until you publish. In a kind that keeps
   * versions, say which version you read: `update(post.id, { title }, { version: post.version })`.
   * It's refused when someone saved after that, so read it again and decide.
   */
  update(
    which: Which<K>,
    data: Partial<K["fields"]>,
    options?: { version?: string | undefined },
  ): Promise<Item<K>>;
  /**
   * Change the one that has this, or make a draft with it and `data` when there's none:
   * `upsert({ query: { slug: "soup" } }, { title: "Soup" })`.
   */
  upsert(
    which: Has<K>,
    data: Partial<K["fields"]>,
    options?: { locale?: string },
  ): Promise<Item<K>>;
  /** With `version`, it's refused unless that's the one that would go live, so only what you read does. */
  publish(which: Which<K>, options?: { version?: string | undefined }): Promise<Item<K>>;
  /** Move it to the trash, where the owner can bring it back for 30 days. */
  remove(which: Which<K>): Promise<Item<K>>;
  /** Every version of it that was saved, newest first. */
  versions(which: Which<K>): Promise<Version[]>;
  /** What one of its versions said: its fields then, such as to compare two. */
  version(which: Which<K>, version: string): Promise<Partial<K["fields"]>>;
  /**
   * Go back to an earlier version: it becomes the draft, and what's live stays as it is until you
   * publish. Nothing is lost, since going back is saved as a version too.
   */
  revert(which: Which<K>, version: string): Promise<Item<K>>;
  /** The ids in the order someone put them in by hand, as `sort: { order: 1 }` lists them. */
  order(): Promise<string[]>;
  /**
   * Put them all in this order, live at once. What isn't in `ids` comes after, as if it had no place,
   * and `[]` goes by date again. A category's posts follow the same order.
   */
  reorder(ids: readonly string[]): Promise<void>;
  /** What's linked to one: the items in one of its fields, or those that link to it, such as a category's `posts`. */
  related(id: string, to: string, options?: FindOptions): Promise<Item[]>;
}

/** A comment by a reader, or an answer by someone who runs the site. */
export interface CommentKind extends Kind {
  fields: {
    /** The page it's on. */
    doc: string;
    /** The comment it answers, or null. */
    replyTo: string | null;
    /** What its writer chose to be called, or "". */
    name: string;
    text: string;
    /** Who someone who runs the site is to the page. Null for a reader. */
    role: "author" | "editor" | "team" | null;
    publishedAt: string;
  };
  links: { doc: Item | null };
  url: null;
}

/** The site's own kinds, by name. `contentflurry types` fills it in. */
// biome-ignore lint/suspicious/noEmptyInterface: other files add to it
export interface Kinds {}

/** The kinds plugins bring, by the plugin and then by name. `contentflurry types` fills it in. */
// biome-ignore lint/suspicious/noEmptyInterface: other files add to it
export interface PluginKinds {}

type InPlugin<All> = {
  [K in keyof All]: All[K] extends Kind ? ContentOf<All[K]> : never;
};

type BuiltIn = "posts" | "pages" | "categories" | "tags" | "menus";

/** A picture from the media library: what an `<img>` needs. */
export interface MediaData {
  id: string;
  url: string;
  alt: string;
  caption: string;
  width: number | null;
  height: number | null;
  mime: string;
  /** For `<img srcset>`: the smaller copies and the original, or "" when there are none. */
  srcset: string;
  /** The part that stays in view where a design crops it, in percent from the left and the top. */
  focus: { x: number; y: number };
}

/**
 * "small", "medium", "large" or a width such as 800: the smallest copy at least that wide. The site
 * makes a few copies of each picture, so no size makes a new one. "original" is the file as added.
 */
export type PictureSize = "small" | "medium" | "large" | "original" | number;

/** `content.media`: the pictures in the media library. */
export interface MediaOf {
  /** Null for an empty field, such as a post without a cover, and for one this visitor can't see. */
  get(id: string | null | undefined, options?: { size?: PictureSize }): Promise<MediaData | null>;
  find(options?: {
    query?: { folder?: string; tag?: string };
    size?: PictureSize;
    limit?: number;
    /** The id of the last one seen, for the next ones. */
    after?: string;
  }): PromiseLike<MediaData[]> & { count(): Promise<number> };
}

/** Every kind of content by its name: `content.posts`, or `content.plugins.shop.order` for a plugin's. */
export type Content = {
  comments: ContentOf<CommentKind>;
  media: MediaOf;
  plugins: { [P in keyof PluginKinds]: InPlugin<PluginKinds[P]> } & {
    // biome-ignore lint/suspicious/noExplicitAny: nobody described its fields
    [plugin: string]: { [name: string]: ContentOf<any> };
  };
} & {
  [K in keyof Kinds]: Kinds[K] extends Kind ? ContentOf<Kinds[K]> : never;
} & {
  // biome-ignore lint/suspicious/noExplicitAny: nobody described its fields
  [K in Exclude<BuiltIn, keyof Kinds>]: ContentOf<any>;
} & {
  // biome-ignore lint/suspicious/noExplicitAny: as above
  [type: string]: ContentOf<any>;
};

/** What the site is asked. It answers with items, one, a number or nothing. */
export type ContentCall = Call;

/** Words every item has, so a field can't be called one of them. `slug` can only be the address. */
export const itemWords = [
  "id",
  "type",
  "url",
  "status",
  "editedAt",
  "version",
  "comments",
  "insights",
  "authors",
  "related",
  "saved",
];

/** Gives items as the site sends them what they can do, such as `doc.related("categories")`. */
export function itemsFor(call: ContentCall) {
  // biome-ignore lint/suspicious/noExplicitAny: what comes back is the site's own JSON
  return function item(found: any): any {
    if (Array.isArray(found)) return found.map(item);
    if (found === null || typeof found !== "object") return found;
    // Linked items that came along are items too.
    for (const value of Object.values(found))
      for (const one of Array.isArray(value) ? value : [value])
        if (one?.id && one.type && "editedAt" in one) item(one);
    if (found.insights) found.insights = counted(found.insights);
    const { id, type, status } = found;
    // A picture is only what it is.
    if (!type) return found;
    // One that was read with its changes is asked about with them too.
    const drafts = status !== "published";
    const related = async (to: string, options?: FindOptions) =>
      item(call(type, "related", { id, to, options, drafts }));
    const can = {
      related,
      comments: (options?: FindOptions) => related("comments", options),
      authors: async () => call(type, "authors", { id, drafts }),
    };
    // `with: { comments: true }` already put them there.
    for (const [name, value] of Object.entries(can))
      if (!Object.hasOwn(found, name))
        Object.defineProperty(found, name, { value, configurable: true, writable: true });
    return found;
  };
}

export function contentFor(
  call: ContentCall,
  /** What only some code can do to pictures, such as a plugin saving one from its services. */
  media: Record<string, unknown> = {},
): Content {
  const item = itemsFor(call);
  const of = collections(call, {
    record: item,
    more: (type) =>
      type === "media"
        ? media
        : {
            related: async (id: string, to: string, options?: FindOptions) =>
              item(call(type, "related", { id, to, options })),
          },
    found: (every) => ({ insights: async () => every("insights").map(counted) }),
  }) as unknown as (type: string) => ContentOf;
  // `then` would make `await content` hang, and nothing is called by a symbol.
  const named = <T extends object>(one: (name: string) => unknown): T =>
    new Proxy({} as T, {
      get: (_, name) =>
        typeof name !== "string" || name === "then" || name === "toJSON" ? undefined : one(name),
    });
  const plugins = named((plugin) => named((name) => of(`plugins.${plugin}.${name}`)));
  return named<Content>((type) => (type === "plugins" ? plugins : of(type)));
}
