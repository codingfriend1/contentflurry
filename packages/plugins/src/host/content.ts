import {
  ContentService,
  type Doc,
  InsightsService,
  isContentFlurryError,
  isRecord,
  type Principal,
} from "@contentflurry/core";
import type { Given } from "../handler.ts";
import { mistake, needing, type Running } from "./running.ts";

/** What only looks at content. */
const readVerbs = ["get", "find", "related", "count", "insights", "authors"];

/** A refusal tells the plugin's author which permission to ask for. */
export function withPermission(err: unknown, fn: string, args: unknown): unknown {
  if (fn !== "content") return err;
  const verb = isRecord(args) ? String(args.verb) : "";
  if (isRecord(args) && args.type === "media" && isContentFlurryError(err, "CF-AUTH001"))
    return mistake(`${err.message} ${needing(`content.media.${verb}`, "see", "images")}`);
  // Changing something starts with reading what's written so far.
  const drafts = err instanceof Error && / see .*\bdrafts\b/.test(err.message);
  const can =
    drafts || readVerbs.includes(verb)
      ? "see"
      : // `upsert` does one or the other.
        verb === "create" || (err instanceof Error && / create .*\bdrafts\b/.test(err.message))
        ? "create"
        : verb === "remove"
          ? "delete"
          : "write";
  const also = `${verb === "publish" ? ', fields: ["published"]' : ""}${drafts ? ", if: true" : ""} }`;
  const type = isRecord(args) ? args.type : undefined;
  // What it follows a link to may be what's refused, and the message already says which that is.
  const options = isRecord(args) && isRecord(args.ask) ? args.ask.options : {};
  const query = isRecord(options) && isRecord(options.query) ? options.query : {};
  const through = Object.values(query).some(
    (v) => isRecord(v) && !Object.keys(v).some((test) => test.startsWith("$")),
  );
  if (verb === "related" || through || (isRecord(options) && options.with)) return err;
  if (typeof type !== "string" || !isContentFlurryError(err) || err.code !== "CF-AUTH001")
    return err;
  return mistake(
    `${err.message} ${needing(`content.${type}.${verb}`, can, type).replace(" }", also)}`,
  );
}

/** Content, and what is counted about it, for a plugin. */
export class ContentAsks {
  private readonly host: Running;

  constructor(host: Running) {
    this.host = host;
  }

  /** `content.posts.find(…)` and the rest. With `read`, whoever that is can only look. */
  call(p: Principal, args: unknown, options: { read?: string; tags?: Set<string>; preview?: Doc }) {
    const { type, verb, ask } = isRecord(args) ? args : {};
    if (options.read && !readVerbs.includes(String(verb)))
      throw mistake(
        `${options.read} can only read, so content.${type}.${verb} doesn't work there. Use it in an action, a webhook, an event or a schedule.`,
      );
    const { tags, preview } = options;
    return new ContentService(this.host.broker, p, {
      says: `the ${p.name} plugin`,
      insights: this.insights(p, tags),
      ...(tags ? { onRead: (tag: string) => tags.add(tag) } : {}),
      ...(preview ? { preview } : {}),
    }).call(String(type), String(verb), isRecord(ask) ? ask : {});
  }

  /** The item a handler is about: all of it, if the plugin may read it, or only which one it is. */
  about(p: Principal, { doc, path = null }: Given, tags?: Set<string>): object | null {
    if (!doc) return null;
    const { id, type, status = "published" } = doc;
    const bare = { id, type, slug: null, url: path, status };
    if (status !== "published" || !Object.hasOwn(this.host.broker.types, type)) return bare;
    // Most plugins don't read what they show under, so it isn't a refusal for the log.
    if (!this.host.broker.may(p, "read", type)) return bare;
    try {
      const ask = { type, verb: "get", ask: { which: id } };
      return (this.call(p, ask, tags ? { tags } : {}) as object | null) ?? bare;
    } catch (err) {
      if (isContentFlurryError(err, "CF-AUTH001")) return bare;
      throw err;
    }
  }

  /** What's counted, for a plugin. With `tags`, for a page that's kept. */
  insights(p: Principal, tags?: Set<string>): InsightsService {
    return new InsightsService(
      this.host.broker,
      p,
      tags ? { page: true, onRead: (tag) => tags.add(tag) } : {},
    );
  }
}
