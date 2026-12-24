import { isTest } from "@contentflurry/query/compare";
import type { Principal } from "../access/principal.ts";
import type { Data } from "../data/broker/types.ts";
import type { Broker } from "../data/broker.ts";
import type { AskedComments, CommentItem } from "../data/comments.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { type Ask, isRecord, strangeOption } from "./ask.ts";
import type { ContentServiceOptions } from "./content.ts";

/** The most that a verb after `find` changes in one go. */
export const mostAtOnce = 1000;
/** The most that come along with a list of pages, newest first. */
export const mostComments = 1000;

/** The fields that `fields` brings, out of `all`, or null for every one. */
export function namesIn(type: string, fields: unknown, all: readonly string[]): string[] | null {
  if (fields === undefined) return null;
  if (!isRecord(fields) || !Object.values(fields).every((v) => typeof v === "boolean"))
    throw new ContentFlurryError("CF-QRY006", {
      type,
      verb: "find",
      reason: "`fields` says true or false for each, such as { title: true }",
    });
  const only = Object.keys(fields).filter((name) => fields[name]);
  return only.length ? only : all.filter((name) => fields[name] !== false);
}

const wrong = (verb: string, reason: string) =>
  new ContentFlurryError("CF-QRY006", { type: "comments", verb, reason });

/** What every item has. The rest can be left out with `fields`. */
const always = ["id", "url", "status", "editedAt"];
const fieldsOfOne = ["doc", "replyTo", "name", "text", "role", "publishedAt"];

/**
 * `content.comments` (D-217). Comments are kept apart from other content, since who wrote one is a
 * secret and it has no drafts, but code asks for them the same way. The `Comments` class decides who
 * sees and changes what.
 */
export class CommentContent {
  private readonly broker: Broker;
  private readonly p: Principal;
  private readonly options: ContentServiceOptions;
  private readonly pages: (type: string, ids: readonly string[], how: Ask) => Data[];

  constructor(
    broker: Broker,
    p: Principal,
    options: ContentServiceOptions,
    pages: (type: string, ids: readonly string[], how: Ask) => Data[],
  ) {
    this.broker = broker;
    this.p = p;
    this.options = options;
    this.pages = pages;
  }

  call(verb: string, ask: Ask): unknown {
    const options = isRecord(ask.options) ? ask.options : {};
    const strange = strangeOption(options, fieldsOfOne);
    if (strange) throw wrong(verb, strange);
    if (ask.every) {
      const all = Number.POSITIVE_INFINITY;
      if (verb === "count") return this.find(options, all).length;
      if (verb !== "publish" && verb !== "remove")
        throw wrong(verb, "comments can be published or removed, and nobody changes what they say");
      this.peopleOnly(verb);
      return this.broker.together(() => {
        const found = this.find(options, mostAtOnce + 1);
        if (found.length > mostAtOnce)
          throw wrong(verb, `it matches more than ${mostAtOnce} comments. Give a \`limit\``);
        for (const { id } of found) this.change(verb, id);
        return found.length;
      });
    }
    switch (verb) {
      case "find":
        return this.shown(this.find(options), options);
      case "get":
        return this.shown(this.which(ask.which ?? options), options)[0] ?? null;
      case "related":
        if (ask.to === "comments")
          return this.shown(this.find(also(options, { replyTo: String(ask.id) })), options);
        if (ask.to === "doc") {
          const doc = this.which(ask.id)[0]?.doc;
          return doc ? this.pages(this.broker.typeOf(doc), [doc], options) : [];
        }
        throw wrong(verb, "a comment has a `doc`, and `comments` that answer it");
      case "authors": {
        const name = this.which(ask.id)[0]?.name;
        return name ? [{ name }] : [];
      }
      case "create": {
        this.peopleOnly(verb);
        const { replyTo, text } = isRecord(ask.data) ? ask.data : {};
        if (typeof replyTo !== "string" || typeof text !== "string")
          throw wrong(verb, "an answer needs `replyTo`, the id of a comment, and its `text`");
        const id = this.broker.comments.reply(this.p, replyTo, { text });
        return this.shown(this.which(id), {})[0] ?? null;
      }
      case "publish":
      case "remove": {
        this.peopleOnly(verb);
        const [one] = this.which(ask.which, true);
        if (!one)
          throw new ContentFlurryError("CF-DOC001", { what: "comment", id: "that matches" });
        this.change(verb, one.id);
        return this.shown([verb === "publish" ? { ...one, status: "published" } : one], {})[0];
      }
      default:
        throw wrong(verb, "nobody changes what someone else wrote");
    }
  }

  /** The comments on one page, newest first. */
  of(page: string, options: Ask): Data[] {
    return this.shown(this.find(also(options, { doc: page })), options);
  }

  /** The comments on each of these pages. */
  under(pages: readonly string[], options: Ask, most: number): Map<string, Data[]> {
    const under = new Map<string, Data[]>();
    if (!pages.length) return under;
    for (const id of pages) this.options.onRead?.(`comments:${id}`);
    const found = this.find({ query: { doc: { $in: pages } } }, most);
    const shown = this.shown(found, options);
    found.forEach(({ doc }, i) => {
      under.set(doc, [...(under.get(doc) ?? []), shown[i] as Data]);
    });
    return under;
  }

  private change(verb: "publish" | "remove", id: string): void {
    if (verb === "publish") this.broker.comments.approve(this.p, id);
    else this.broker.comments.remove(this.p, id);
  }

  private peopleOnly(verb: string): void {
    if (this.p.kind !== "user")
      throw wrong(verb, "only people who look after comments decide which ones show");
  }

  /** The one that's meant. For a change, it can be one that waits. */
  private which(which: unknown, change = false): CommentItem[] {
    const query =
      typeof which === "string" ? { id: which } : isRecord(which) ? which.query : undefined;
    if (!isRecord(query)) throw wrong("get", "say which one, by its id or with a query");
    const found = this.find({ query, limit: 1 });
    return !found.length && change && query.status === undefined
      ? this.find({ query: { ...query, status: "waiting" }, limit: 1 })
      : found;
  }

  /** `most` is for what the site asks itself. Others get 50, or up to 500 with a `limit`. */
  private find(options: Ask, most?: number): CommentItem[] {
    const { query = {}, sort = {}, limit = most ?? 50, skip = 0 } = options;
    if (!isRecord(query)) throw wrong("find", "`query` isn't an object");
    const sorts = isRecord(sort) && Object.entries(sort);
    if (!sorts || sorts.some(([name, way]) => name !== "publishedAt" || (way !== 1 && way !== -1)))
      throw wrong("find", "comments sort by `publishedAt`, 1 or -1");
    for (const [name, n] of Object.entries({ limit, skip }))
      if (n !== most && !(Number.isInteger(n) && (n as number) >= 0))
        throw wrong("find", `\`${name}\` isn't a whole number`);
    if (this.options.live && query.status !== undefined && query.status !== "published")
      throw wrong("find", "a page only shows what's live, so `status` can only be `published`");
    for (const [name, value] of Object.entries(query))
      if (typeof value === "object" && !isTest(value))
        throw wrong("find", `\`${name}\` is a value or a comparison`);
    // `comments` is for the owner's settings. Which comments changed has a tag for each page.
    this.options.onRead?.("comments");
    this.options.onRead?.(typeof query.doc === "string" ? `comments:${query.doc}` : "comments:all");
    return this.broker.comments.find(this.p, {
      query: query as NonNullable<AskedComments["query"]>,
      oldest: isRecord(sort) && sort.publishedAt === 1,
      limit: Math.min(limit as number, most ?? 500),
      skip: skip as number,
    });
  }

  private shown(found: readonly CommentItem[], options: Ask): Data[] {
    const wanted = namesIn("comments", options.fields, fieldsOfOne);
    const along = options.with ?? {};
    if (!isRecord(along) || Object.keys(along).some((name) => name !== "doc"))
      throw wrong("find", "`with` can bring the page a comment is on: { doc: true }");
    const pages = new Map<string, Data>();
    if (along.doc) {
      const types = new Map<string, Set<string>>();
      for (const { doc } of found) {
        const type = this.broker.typeOf(doc);
        types.set(type, (types.get(type) ?? new Set()).add(doc));
      }
      const how = isRecord(along.doc) ? along.doc : {};
      for (const [type, ids] of types)
        for (const page of this.pages(type, [...ids], { fields: how.fields, with: how.with }))
          pages.set(String(page.id), page);
    }
    return found.map((comment) => {
      this.options.onRead?.(`doc:${comment.doc}`);
      const item: Data = Object.fromEntries(
        Object.entries(comment).filter(
          ([name]) => !wanted || always.includes(name) || wanted.includes(name),
        ),
      );
      if (along.doc) item.doc = pages.get(comment.doc) ?? null;
      return { ...item, type: "comments", slug: null };
    });
  }
}

const also = (options: Ask, query: Ask): Ask => ({
  ...options,
  query: { ...(isRecord(options.query) ? options.query : {}), ...query },
});
