import {
  type Definitions,
  type Relation,
  relatedTo,
  relation,
  serve,
  type Verb,
} from "@contentflurry/collections";
import { f } from "@contentflurry/collections/schema";
import { type AdminContent, adminContentFor, type Saved } from "@contentflurry/schema/admin";
import { type Content, contentFor, type Query, type With } from "@contentflurry/schema/content";
import type { Principal } from "../access/principal.ts";
import { factsOf, textFacts } from "../content/about.ts";
import { isPluginKind } from "../content/type-names.ts";
import type { Data, Doc, FindOptions, State } from "../data/broker/types.ts";
import type { Broker } from "../data/broker.ts";
import { buildPath } from "../data/paths.ts";
import { ContentFlurryError, isContentFlurryError } from "../errors/content-flurry-error.ts";
import { nearest } from "../errors/did-you-mean.ts";
import { type Ask, adminOptionNames, isRecord, optionNames } from "./ask.ts";
import { CommentContent, mostAtOnce, mostComments, namesIn } from "./comments.ts";
import { InsightsService } from "./insights.ts";
import { MediaContent, sizeOf } from "./media.ts";

export interface ContentServiceOptions {
  locale?: string;
  /** Told what was looked at, as cache tags, so a page that shows it is drawn again when it changes. */
  onRead?: (tag: string) => void;
  /** Only what's live, whoever it's for, as on a page. */
  live?: boolean;
  /** Who a change is by, in the history: “Changed by the shop plugin”. */
  says?: string;
  /** Stands in for what's live wherever it's read: the draft someone is looking at. */
  preview?: Doc | undefined;
  /** Where what's counted about an item comes from, when that isn't just up to who asks. */
  insights?: InsightsService;
  /**
   * For the admin's own pages, which can do more than a plugin: take something off the site, see its
   * versions, and say which one a change was made to. Only code that's part of the site sets this.
   */
  admin?: boolean;
  /** The last word on the fields of one, such as to give its images their sizes. */
  fields?: (doc: Doc, wanted: readonly string[] | null) => Data;
}

const states: readonly unknown[] = ["draft", "scheduled", "live", "changes", "unpublished"];
const isState = (state: unknown): state is State => states.includes(state);

/** Whether the item that's asked about was read with its changes. */
const asRead = (changed: unknown): Ask => (changed === true ? { drafts: true } : {});

const holdsMany = (field: object | undefined): boolean =>
  field !== undefined && "many" in field && field.many === true;

type Shape = { fields?: unknown; with?: unknown; drafts?: boolean };

/**
 * What `content.posts.find(…)` does in a theme, a plugin and the admin (D-216). It adds a shape to the
 * broker and no permissions: each read and write is the broker's, for the one principal it was made for.
 */
export class ContentService {
  private readonly broker: Broker;
  private readonly p: Principal;
  private readonly options: ContentServiceOptions;
  private readonly comments: CommentContent;
  private readonly media: MediaContent;
  private readonly served: (type: string, verb: string, ask: Ask) => unknown;

  constructor(broker: Broker, p: Principal, options: ContentServiceOptions = {}) {
    this.broker = broker;
    this.p = p;
    this.options = options;
    this.comments = new CommentContent(broker, p, options, (type, ids, how) =>
      this.inOrder([type], ids, how),
    );
    this.media = new MediaContent(broker, p, options);
    this.served = this.serving();
  }

  /** For code that isn't in a sandbox: `new ContentService(broker, me).client().posts.find()`. */
  client(): Content {
    return contentFor((type, verb, ask) => this.call(type, verb, ask));
  }

  /** One call, as it comes out of a sandbox. Nothing in `ask` is known to be what it should be. */
  call(type: string, verb: string, ask: Ask): unknown {
    if (type === "comments") return this.comments.call(verb, ask);
    if (type === "media") return this.media.call(verb, ask);
    return this.served(type, verb, ask);
  }

  /** Each verb, answered once `serve` has checked the request (the collections library). */
  private serving(): (type: string, verb: string, ask: Ask) => unknown {
    const wrong = (type: string, verb: string, reason: string) =>
      new ContentFlurryError("CF-QRY006", { type, verb, reason });
    const data = (type: string, verb: string, ask: Ask): Data => {
      if (!isRecord(ask.data)) throw wrong(type, verb, "there are no fields to save");
      return ask.data;
    };
    const one = (verb: string): Verb => ({
      run: (type, ask, options) => {
        if ((verb === "unpublish" || verb === "discard") && !this.options.admin)
          throw wrong(type, verb, "only the admin can do that");
        const id = this.which(type, ask.which);
        if (!id) throw new ContentFlurryError("CF-DOC001", { what: type, id: "that matches" });
        const change = verb === "update" ? data(type, verb, ask) : null;
        return this.one(this.change(verb, id, change, options, { asked: true }));
      },
    });
    const withVersion = (run: (type: string, id: string, version: string) => unknown): Verb => ({
      version: true,
      run: (type, ask) => {
        const id = this.which(type, ask.which);
        if (!id) throw new ContentFlurryError("CF-DOC001", { what: type, id: "that matches" });
        return run(type, id, String(ask.version));
      },
    });
    const everyMatch = (verb: string): Verb => ({
      run: (type, ask, options) => {
        const to = verb === "update" ? data(type, verb, ask) : null;
        return this.broker.together(() => {
          const ids = this.ids(type, options, mostAtOnce);
          for (const id of ids) this.change(verb, id, to);
          return ids.length;
        });
      },
    });
    return serve({
      fields: (type) =>
        Object.hasOwn(this.broker.types, type)
          ? Object.keys(this.broker.types[type]?.fields ?? {})
          : undefined,
      // The admin's own are refused to others where they're read, with a sentence saying so.
      options: adminOptionNames,
      suggest: this.options.admin ? adminOptionNames : optionNames,
      unknown: (type) => this.noType(type),
      wrong,
      every: {
        count: {
          run: (type, _ask, options) => {
            const {
              limit = Number.POSITIVE_INFINITY,
              skip = 0,
              ...asked
            } = this.asked(type, options);
            return Math.min(Math.max(this.broker.count(this.p, type, asked) - skip, 0), limit);
          },
        },
        insights: {
          run: (type, _ask, options) => {
            const ids = this.ids(type, options, mostAtOnce);
            const found = this.insights().of(ids);
            return ids.map((id) => ({ id, ...found.get(id) }));
          },
        },
        update: everyMatch("update"),
        publish: everyMatch("publish"),
        remove: everyMatch("remove"),
      },
      verbs: {
        get: {
          run: (type, ask, options) => {
            if (typeof ask.which !== "string") return this.first(type, options);
            this.options.onRead?.(`doc:${ask.which}`);
            const doc = this.read(type, ask.which, this.seesDrafts(type, options));
            return doc && (this.shown(type, [doc], options)[0] ?? null);
          },
        },
        find: { run: (type, _ask, options) => this.find(type, options) },
        related: {
          run: (type, ask, options) => {
            if (typeof ask.id !== "string" || typeof ask.to !== "string")
              throw wrong(type, "related", "it needs an id, and the field or type to follow");
            return this.related(type, ask.id, ask.to, options, ask.drafts);
          },
        },
        authors: {
          run: (type, ask) => {
            this.options.onRead?.("names");
            this.options.onRead?.(`doc:${ask.id}`);
            const doc = this.read(type, String(ask.id), this.seesDrafts(type, asRead(ask.drafts)));
            const name = doc && this.broker.staff.byline(doc.createdBy);
            return name ? [{ name }] : [];
          },
        },
        create: {
          run: (type, ask, options) =>
            this.one(this.create(type, data(type, "create", ask), options)),
        },
        upsert: { run: (type, ask, options) => this.upsert(type, ask, options) },
        order: {
          run: (type) => {
            this.options.onRead?.(`type:${type}`);
            return this.broker.order.get(this.p, type);
          },
        },
        reorder: {
          run: (type, ask) => {
            if (!Array.isArray(ask.ids))
              throw wrong(type, "reorder", "give the ids in the order you want");
            return this.broker.order.set(this.p, type, ask.ids as string[]);
          },
        },
        update: one("update"),
        publish: one("publish"),
        unpublish: one("unpublish"),
        discard: one("discard"),
        remove: one("remove"),
        versions: {
          run: (type, ask) => {
            const id = this.which(type, ask.which);
            if (!id) throw new ContentFlurryError("CF-DOC001", { what: type, id: "that matches" });
            return this.broker.history(this.p, id);
          },
        },
        version: withVersion((_type, id, version) =>
          this.broker.versionContent(this.p, id, version),
        ),
        revert: withVersion((_type, id, version) =>
          this.one(this.broker.revert(this.p, id, version)),
        ),
      },
    });
  }

  /** Makes it when nothing has what `which` says, and otherwise changes the one that does. */
  private upsert(type: string, ask: Ask, options: Ask): Data {
    const query = this.has(type, "upsert", ask.which);
    const { locale = this.options.locale ?? this.broker.defaultLocale } = options;
    const data = isRecord(ask.data) ? ask.data : null;
    if (!data)
      throw new ContentFlurryError("CF-QRY006", {
        type,
        verb: "upsert",
        reason: "there are no fields to save",
      });
    // Looking and making are one change, so two requests at once can't both make it.
    const doc = this.broker.together(() => {
      // Drafts too, which is refused to someone who sees none: they'd make another each time.
      const find = (more: Data = {}) =>
        this.ids(type, { query: { ...query, ...more }, drafts: true, locale, limit: 1 }, 1)[0];
      const id = find();
      const saved = id
        ? this.change("update", id, data, options)
        : this.create(type, { ...this.asData(type, query), ...data }, { ...options, locale });
      if (find({ id: saved.id })) return saved;
      throw new ContentFlurryError("CF-QRY006", {
        type,
        verb: "upsert",
        reason:
          "what it saves wouldn't be found by the same query, so the next time would make another one. Give what's in the query the same value in the data, or leave it out there",
      });
    });
    return this.one(doc);
  }

  private noType(type: string): Error {
    const known = Object.keys(this.broker.types);
    // What a plugin brings is under its plugin, which is easily left out.
    const inPlugin = known.find(
      (kind) =>
        isPluginKind(kind) &&
        (kind.endsWith(`.${type}`) || kind.split(".").slice(1).join("_") === type),
    );
    const near = inPlugin ?? nearest(type, known);
    if (near) return new ContentFlurryError("CF-DOC016", { type, near });
    return new ContentFlurryError("CF-DOC005", { type, known: known.join(", ") });
  }

  private create(type: string, data: Data, options: Ask): Doc {
    return this.broker.createDraft(this.p, type, data, {
      ...(typeof options.locale === "string" ? { locale: options.locale } : {}),
      ...this.said("Created", options),
    });
  }

  /** What one has that's made when it isn't there. A new one gets it too, so it's found the next time. */
  private has(type: string, verb: string, which: unknown): Data {
    const wrong = (reason: string): never => {
      throw new ContentFlurryError("CF-QRY006", { type, verb, reason });
    };
    const query = isRecord(which) ? which.query : undefined;
    if (!isRecord(query) || !Object.keys(query).length)
      return wrong('say what it has, such as { query: { slug: "soup" } }');
    for (const [name, value] of Object.entries(query)) {
      if (name === "id" || name === "status")
        return wrong(`a new one can't be given its \`${name}\`, so look for it by a field`);
      if (!["string", "number", "boolean"].includes(typeof value))
        return wrong(`\`${name}\` has to be a plain value, since a new one gets it too`);
    }
    return query;
  }

  /** A query says one of several as it is: `{ categories: id }` is a post with that one in its list. */
  private asData(type: string, query: Data): Data {
    const { fields = {} } = this.broker.types[type] ?? {};
    return Object.fromEntries(
      Object.entries(query).map(([name, v]) => [name, holdsMany(fields[name]) ? [v] : v]),
    );
  }

  /** The id of the one that's meant, which has to be of this type. */
  private which(type: string, which: unknown): string | null {
    if (typeof which === "string") {
      if (this.broker.typeOf(which) === type) return which;
      throw new ContentFlurryError("CF-DOC001", { what: type, id: which });
    }
    if (!isRecord(which) || !isRecord(which.query))
      throw new ContentFlurryError("CF-QRY006", {
        type,
        verb: "update",
        reason: "say which one, by its id or with a query",
      });
    // What's to be changed can be a draft. Someone who sees none still gets what's live.
    const drafts = this.broker.seesDraftsOf(this.p, type);
    return this.ids(type, { query: which.query, drafts, limit: 1 }, 1)[0] ?? null;
  }

  /** What the history says about a change. A plugin can't choose the words, since they name it. */
  private said(did: string, options: Ask): { message?: string } {
    const { says, admin } = this.options;
    if (admin && typeof options.message === "string") return { message: options.message };
    return says ? { message: `${did} by ${says}` } : {};
  }

  /**
   * One change. `asked` is one item someone named, who read it first: in a kind that keeps versions,
   * an update says which version it read. Every match of a `find`, and `upsert`, save over the newest.
   */
  private change(
    verb: string,
    id: string,
    data: Data | null,
    options: Ask = {},
    { asked = false } = {},
  ): Doc {
    const { admin } = this.options;
    const type = this.broker.typeOf(id);
    const given = typeof options.version === "string" && options.version ? options.version : null;
    if (options.version !== undefined && !given)
      throw new ContentFlurryError("CF-QRY006", {
        type,
        verb,
        reason: "`version` is the `version` of the item you read",
      });
    if (verb === "publish") {
      if (given) {
        const latest = this.broker.get(this.p, id, { drafts: true }).versionId;
        if (latest !== given)
          throw new ContentFlurryError("CF-DOC003", { type, base: given, latest });
      }
      return this.broker.publish(this.p, id, { heed: admin === true && options.heed === true });
    }
    if (verb === "unpublish") return this.broker.unpublish(this.p, id);
    if (verb === "discard") return this.broker.discardDraft(this.p, id);
    if (verb === "remove") {
      const drafts = this.broker.seesDraftsOf(this.p, this.broker.typeOf(id));
      const doc = this.broker.get(this.p, id, { drafts });
      this.broker.trash.put(this.p, id);
      return doc;
    }
    // Who may not change it at all is told that, not asked for a version.
    if (
      asked &&
      !given &&
      this.broker.keepsVersions(type) &&
      this.broker.may(this.p, "write", { id })
    )
      throw new ContentFlurryError("CF-QRY006", {
        type,
        verb,
        reason:
          "say which version you read, so a change saved after it isn't lost: `update(item.id, data, { version: item.version })`",
      });
    const base = given ?? this.broker.get(this.p, id, { drafts: true }).versionId;
    return this.broker.updateDraft(this.p, id, data ?? {}, {
      baseVersionId: base,
      ...this.said("Changed", options),
    });
  }

  private read(type: string, id: string, drafts: boolean): Doc | null {
    const { preview } = this.options;
    if (preview?.id === id && preview.type === type) return preview;
    try {
      const doc = this.broker.get(this.p, id, { drafts });
      return doc.type === type ? doc : null;
    } catch (err) {
      if (isContentFlurryError(err, "CF-DOC001")) return null;
      throw err;
    }
  }

  /** Types without pages keep what's written in them as it is, so there's nothing to publish first. */
  private seesDrafts(type: string, options: Ask): boolean {
    if (this.options.live) {
      if (!options.drafts) return false;
      throw new ContentFlurryError("CF-QRY006", {
        type,
        verb: "find",
        reason: "a page only shows what's live, so `drafts` doesn't work here",
      });
    }
    if (typeof options.drafts === "boolean") return options.drafts;
    const { status } = isRecord(options.query) ? options.query : {};
    return this.broker.isPrivateType(type) || (status !== undefined && status !== "published");
  }

  /** What the broker's query needs, from what was asked. */
  private asked(type: string, options: Ask): FindOptions {
    const wrong = (reason: string): never => {
      throw new ContentFlurryError("CF-QRY006", { type, verb: "find", reason });
    };
    const { query = {}, sort = {}, limit, skip, locale = this.options.locale } = options;
    if (!isRecord(query)) return wrong("`query` isn't an object");
    if (!isRecord(sort)) return wrong("`sort` isn't an object, such as { publishedAt: -1 }");
    for (const [name, n] of Object.entries({ limit, skip }))
      if (n !== undefined && !(Number.isInteger(n) && (n as number) >= 0))
        return wrong(`\`${name}\` isn't a whole number`);
    const { status, ...rest } = query;
    if (this.options.live && status !== undefined && status !== "published")
      return wrong("a page only shows what's live, so `status` can only be `published`");
    const wanted = status === undefined || status === "published" ? rest : query;
    const by = Object.entries(sort);
    const [field, way] = by[0] ?? [];
    if (by.length > 1) return wrong("it can sort by one field");
    if (field && way !== 1 && way !== -1) return wrong(`\`sort.${field}\` is 1 or -1`);
    const most = field?.startsWith("insights.") ? this.insights().order(field.slice(9)) : undefined;
    if (most && way !== -1) return wrong(`\`sort["${field}"]\` is -1, for the most first`);
    this.mayName(type, [...Object.keys(wanted), ...(field ? [field] : [])]);
    const drafts = this.seesDrafts(type, options);
    const asked: FindOptions = {
      query: wanted as Query,
      drafts,
      ...(most ? { most } : field ? { sort: { [field]: way as 1 | -1 } } : {}),
      ...(limit === undefined ? {} : { limit: limit as number }),
      ...(skip === undefined ? {} : { skip: skip as number }),
      ...(typeof locale === "string" ? { locale } : {}),
      ...this.narrowed(type, options),
    };
    for (const t of this.broker.typesIn(type, asked.query, asked.sort))
      this.options.onRead?.(`type:${t}`);
    if (most) this.options.onRead?.(`insights:by:${most}`);
    return asked;
  }

  /** What only the admin's lists narrow by: words in a title, who made it, and where it stands. */
  private narrowed(
    type: string,
    { search, author, state, after }: Ask,
  ): Pick<FindOptions, "search" | "author" | "state" | "after"> {
    if (search === undefined && author === undefined && state === undefined && after === undefined)
      return {};
    if (!this.options.admin)
      throw new ContentFlurryError("CF-QRY006", {
        type,
        verb: "find",
        reason: "`search`, `author`, `state` and `after` only work in the admin",
      });
    return {
      ...(typeof after === "string" ? { after } : {}),
      ...(typeof search === "string" ? { search } : {}),
      ...(typeof author === "string" ? { author } : {}),
      ...(isState(state) ? { state } : {}),
    };
  }

  /** Every item that matches, by its id. */
  idsOf(type: string, query: Data): string[] {
    return this.ids(type, { query }, Number.POSITIVE_INFINITY);
  }

  private insights(): InsightsService {
    const { onRead, live, insights } = this.options;
    return (
      insights ??
      new InsightsService(this.broker, this.p, {
        ...(onRead ? { onRead } : {}),
        page: live === true,
      })
    );
  }

  private ids(type: string, options: Ask, most: number): string[] {
    const asked = this.asked(type, options);
    const { limit = Number.POSITIVE_INFINITY, skip = 0 } = asked;
    const ids: string[] = [];
    while (ids.length < limit) {
      const step = this.broker.find(this.p, type, {
        ...asked,
        fields: [],
        limit: Math.min(500, limit - ids.length),
        skip: skip + ids.length,
      });
      ids.push(...step.map((d) => d.id));
      if (ids.length > most)
        throw new ContentFlurryError("CF-QRY006", {
          type,
          verb: "find",
          reason: `it matches more than ${most} items, the most to change at once. Give a \`limit\``,
        });
      if (step.length < 500) break;
    }
    return ids;
  }

  private first(type: string, options: Ask) {
    if (!isRecord(options.query))
      throw new ContentFlurryError("CF-QRY006", {
        type,
        verb: "get",
        reason: "say which one, by its id or with a query",
      });
    return this.find(type, { ...options, limit: 1 })[0] ?? null;
  }

  private find(type: string, options: Ask): Data[] {
    const asked = this.asked(type, options);
    if (asked.limit === 0) return [];
    const wanted = this.wanted(type, options);
    // The address is made of the slug, and what's worked out from the texts needs them.
    const texts = wanted && this.facts(type, wanted).length ? this.texts(type) : [];
    const fields = wanted && [...new Set([...wanted, ...texts, "slug"])];
    const docs = this.broker.find(this.p, type, { ...asked, ...(fields ? { fields } : {}) });
    return this.shown(type, docs, { ...options, drafts: asked.drafts === true });
  }

  /** Which of these names are worked out from its texts. A field of its own with such a name comes first. */
  private facts(type: string, wanted: readonly string[]) {
    const own = this.broker.types[type]?.fields ?? {};
    return textFacts.filter((f) => wanted.includes(f) && !Object.hasOwn(own, f));
  }

  private texts(type: string): string[] {
    return Object.entries(this.broker.types[type]?.fields ?? {}).flatMap(([name, f]) =>
      f.kind === "richText" ? [name] : [],
    );
  }

  /** The fields that come along, or null for all of them. */
  private wanted(type: string, { fields, with: along }: Shape): string[] | null {
    const all = Object.keys(this.broker.types[type]?.fields ?? {});
    const wanted = namesIn(type, fields, all);
    const only = wanted && isRecord(fields) && Object.values(fields).includes(true);
    if (only) this.mayName(type, wanted);
    return only && isRecord(along) ? [...wanted, ...Object.keys(along)] : wanted;
  }

  /** Tell whoever writes a plugin that a sensitive field has to be allowed, instead of finding nothing. */
  private mayName(type: string, names: readonly string[]): void {
    if (this.p.kind !== "plugin") return;
    const field = names.find(
      (name) =>
        this.broker.types[type]?.fields[name]?.sensitive &&
        !this.broker.sees(this.p, type, name, true),
    );
    if (field)
      throw new ContentFlurryError("CF-QRY006", {
        type,
        verb: "find",
        reason: `\`${field}\` is sensitive, so the plugin needs { can: ["see"], tables: ["${type}"], fields: ["${field}"] } in its \`permissions\`, and the owner's approval`,
      });
  }

  private related(type: string, id: string, to: string, options: Ask, changed: unknown): Data[] {
    const drafts = this.seesDrafts(type, asRead(changed));
    const doc = this.read(type, id, drafts);
    // What's said about an item is only for those who can open it.
    if (to === "comments" && !doc) return [];
    this.options.onRead?.(`doc:${id}`);
    const item = { ...doc?.data, id };
    const found = this.relatedTo(type, [item], to, options).get(id) ?? [];
    return to === "insights" ? found.map((one) => one.numbers as Data) : found;
  }

  /**
   * For each item, the items of `to` it relates to, as the collections library reads it from the
   * types' fields: the ones a link field holds, or the ones whose link field holds it. One request
   * for all of them (`relatedTo`).
   */
  private relatedTo(type: string, items: readonly Data[], to: string, options: Ask) {
    const types = this.collections();
    let how: Relation;
    try {
      how = relation(types, type, to);
    } catch (error) {
      throw new ContentFlurryError("CF-QRY006", {
        type,
        verb: "related",
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    // A link to an item that isn't there yet still draws the page again when it comes.
    if (how.by === "field")
      for (const item of items)
        for (const id of [item[how.field] ?? []].flat()) this.options.onRead?.(`doc:${id}`);
    const most = this.p.kind === "user" ? 1000 : 500;
    const { limit, ...rest } = options;
    const asked = isRecord(rest.query) ? rest.query : {};
    // Each item that links back needs its link to be put in place, whatever fields were asked for.
    const fields = isRecord(rest.fields) ? rest.fields : undefined;
    const added = how.by === "linked" && fields && !fields[how.field] ? how.field : undefined;
    const found = relatedTo<Data>(
      types,
      (collection, query) => {
        const ask = {
          ...rest,
          ...(added && fields ? { fields: { ...fields, [added]: true } } : {}),
        };
        if (collection === "comments") return this.comments.related(query, ask, mostComments);
        if (collection === "insights") {
          const { item } = query as { item: { $in: string[] } };
          const found = this.insights().of(item.$in);
          // Kept apart from the numbers, so they come along as they are.
          return item.$in.map((id) => ({ id, item: id, numbers: found.get(id) }));
        }
        return this.find(collection, { ...ask, limit: most, query });
      },
      type,
      items,
      to,
      {
        query: asked,
        most: to === "comments" ? mostComments : most,
        findOrder: rest.sort !== undefined,
        ...(typeof limit === "number"
          ? { each: limit }
          : // A page's comments come along whole, as many as there are.
            how.by === "linked" && to !== "comments"
            ? { each: 50 }
            : {}),
      },
    );
    if (added) for (const list of found.values()) for (const one of list) delete one[added];
    return found;
  }

  /** Items of one type by id, in the order of `ids`, without those that aren't there for whoever asks. */
  private inOrder(types: readonly string[], ids: readonly string[], options: Ask): Data[] {
    if (!ids.length) return [];
    for (const id of ids) this.options.onRead?.(`doc:${id}`);
    const query = { ...(isRecord(options.query) ? options.query : {}), id: { $in: ids } };
    const found = types.flatMap((type) =>
      this.find(type, { limit: Math.min(ids.length, 500), ...options, query }),
    );
    if (options.sort) return found;
    const place = new Map(ids.map((id, i) => [id, i]));
    return found.sort((a, b) => (place.get(String(a.id)) ?? 0) - (place.get(String(b.id)) ?? 0));
  }

  private one(doc: Doc): Data {
    const item = this.item(doc, null, doc.status);
    if (this.options.admin) this.addSaved([doc], [item]);
    return item;
  }

  /** What the admin shows of an item beside its fields. A plugin and a theme never get it. */
  private addSaved(docs: readonly Doc[], items: readonly Data[]): void {
    const later = this.broker.schedule.among(docs.map(({ id }) => id));
    docs.forEach((doc, i) => {
      const saved: Saved = {
        locale: doc.locale,
        createdBy: doc.createdBy,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
        live: Boolean(doc.publishedVersionId),
        changed: Boolean(doc.draftVersionId),
        scheduled: later.has(doc.id),
        audience: doc.audience,
      };
      (items[i] as Data).saved = saved;
    });
  }

  private item(read: Doc, wanted: readonly string[] | null, status: string): Data {
    const { preview } = this.options;
    const doc = preview?.id === read.id ? preview : read;
    const facts = wanted ? this.facts(doc.type, wanted) : [];
    const worked = facts.length ? factsOf(this.broker.types[doc.type], doc.data) : null;
    const route = this.broker.types[doc.type]?.route;
    const data = this.options.fields?.(doc, wanted) ?? doc.data;
    const own = wanted
      ? Object.fromEntries(wanted.filter((f) => Object.hasOwn(data, f)).map((f) => [f, data[f]]))
      : data;
    return {
      ...own,
      ...(worked && Object.fromEntries(facts.map((f) => [f, worked[f]]))),
      id: doc.id,
      type: doc.type,
      slug: doc.slug,
      url: route && doc.slug ? buildPath(route, { slug: doc.slug }) : null,
      status,
      editedAt: doc.editedAt,
      ...(this.broker.keepsVersions(doc.type) ? { version: doc.versionId } : {}),
    };
  }

  private shown(type: string, docs: readonly Doc[], options: Shape): Data[] {
    const wanted = this.wanted(type, options);
    // A visitor isn't told that a live page has changes waiting.
    const drafts = this.seesDrafts(type, options as Ask);
    const items = docs.map((doc) => {
      this.options.onRead?.(`doc:${doc.id}`);
      return this.item(doc, wanted, drafts ? doc.status : "published");
    });
    if (this.options.admin) this.addSaved(docs, items);
    if (options.with !== undefined) this.bring(type, items, options.with);
    return items;
  }

  /**
   * Every collection content relates to: the kinds of content, and the comments on them and what's
   * counted about them, each linking to the item it's about.
   */
  private collections(): Definitions {
    const types = this.broker.types;
    const any = f.reference(Object.keys(types));
    return {
      ...types,
      comments: { fields: { doc: any, replyTo: f.reference("comments") } },
      insights: { fields: { item: any } },
    };
  }

  /** Put linked items where their ids are, all of one field in one go. */
  private bring(type: string, items: Data[], along: unknown): void {
    const wrong = (reason: string) =>
      new ContentFlurryError("CF-QRY006", { type, verb: "find", reason });
    if (!isRecord(along)) throw wrong("`with` isn't an object, such as { categories: true }");
    for (const [name, how] of Object.entries(along as With)) {
      if (!how) continue;
      const shape = isRecord(how) ? { fields: how.fields, with: how.with } : {};
      const media = this.broker.types[type]?.fields[name];
      if (media?.kind === "media") {
        // The pictures in place of their ids, at the size asked for.
        const width = sizeOf(isRecord(how) ? how.size : undefined);
        for (const item of items) {
          const ids = [item[name] ?? []].flat().filter((id) => typeof id === "string");
          const found = this.media.get(ids, width);
          item[name] = media.many ? found : (found[0] ?? null);
        }
        continue;
      }
      const { limit, sort } = isRecord(how) ? how : {};
      const ask = {
        ...shape,
        ...(limit === undefined ? {} : { limit }),
        ...(sort ? { sort } : {}),
      };
      const field = this.broker.types[type]?.fields[name];
      if (!field && !Object.hasOwn(this.collections(), name))
        throw wrong(`\`with.${name}\` isn't a field that links to other content`);
      const found = this.relatedTo(type, items, name, ask);
      // What's counted about an item is one set of numbers.
      const one = (field?.kind === "reference" && !field.many) || name === "insights";
      for (const item of items) {
        const linked = found.get(String(item.id)) ?? [];
        item[name] =
          name === "insights" ? (linked[0]?.numbers ?? null) : one ? (linked[0] ?? null) : linked;
      }
    }
  }
}

/**
 * Content for the site's own code, such as the admin, the web API and Claude's tools: as `who`, with
 * what a plugin can't do besides (`admin`). `who` can be asked at each call, as the admin's is.
 * Only code that's part of the site calls this.
 */
export function siteContent(broker: Broker, who: Principal | (() => Principal)): AdminContent {
  return adminContentFor((type, verb, ask) =>
    new ContentService(broker, typeof who === "function" ? who() : who, { admin: true }).call(
      type,
      verb,
      ask,
    ),
  );
}

/** An item's own fields, without what the site adds beside them, such as its `id` and `url`. */
export function fieldsOf(broker: Broker, item: { type: string }): Data {
  const all = item as unknown as Data;
  return Object.fromEntries(
    Object.keys(broker.types[item.type]?.fields ?? {})
      .filter((name) => Object.hasOwn(all, name))
      .map((name) => [name, all[name]]),
  );
}
