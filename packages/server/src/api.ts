import {
  type Broker,
  ContentFlurryError,
  type Doc,
  fromPlainFields,
  isContentFlurryError,
  type Principal,
  problemFor,
  toPlainFields,
  toProblem,
} from "@contentflurry/core";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { sendProblem } from "./errors.ts";

/** How many requests a key can make in a minute, and how many wrong keys one address can try. */
export const apiLimits = { perKey: 300, wrongKeys: 20, bodyBytes: 2 * 1024 * 1024 };

/** Counts in the last minute, by name. Kept in memory: a restart only resets the count. */
class Counter {
  readonly #times = new Map<string, number[]>();
  readonly #max: number;
  constructor(max: number) {
    this.#max = max;
  }
  /** Whether `name` has used up its minute, without counting anything. */
  full(name: string, now = Date.now()): boolean {
    return (this.#times.get(name) ?? []).filter((t) => now - t < 60_000).length >= this.#max;
  }
  add(name: string, now = Date.now()): void {
    if (this.#times.size > 1000)
      for (const [key, times] of this.#times)
        if (now - (times.at(-1) ?? 0) >= 60_000) this.#times.delete(key);
    this.#times.set(name, [...(this.#times.get(name) ?? []).filter((t) => now - t < 60_000), now]);
  }
}

type Env = { Variables: { key: Principal } };

/**
 * The web API for outside tools, at /api/v1. A key in the `Authorization` header is the only way in:
 * cookies are ignored, so another website can't use someone's sign-in, and no other origin is let
 * in, because a key doesn't belong in a web page. Every answer comes from the broker, which checks
 * the key as it checks Claude.
 */
export function siteApi(options: { broker: Broker; publicUrl: string | undefined }): Hono<Env> {
  const { broker, publicUrl } = options;
  const api = new Hono<Env>();
  const used = new Counter(apiLimits.perKey);
  const wrong = new Counter(apiLimits.wrongKeys);
  // For all addresses together, so a made-up address on each try can't fill the activity log.
  const noted = new Counter(apiLimits.wrongKeys * 3);

  api.use(async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (!isSecure(c, publicUrl)) throw new ContentFlurryError("CF-API004", {});
    const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    if (wrong.full(ip)) return tooMany(c);
    const token = /^Bearer ([\w-]+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
    const key = token ? broker.keyPrincipal(token) : null;
    if (!key) {
      if (token) {
        wrong.add(ip);
        if (!noted.full("all")) {
          noted.add("all");
          broker.recordSecurity({
            action: "request.key",
            summary: "Refused a key that's unknown or has ended",
            ...(ip === "local" ? {} : { ip }),
          });
        }
      }
      const answer = sendProblem(c, toProblem(new ContentFlurryError("CF-API003", {})));
      answer.headers.set("WWW-Authenticate", `Bearer${token ? ' error="invalid_token"' : ""}`);
      return answer;
    }
    if (used.full(key.id)) return tooMany(c);
    used.add(key.id);
    c.set("key", key);
    c.set("actor" as never, key.id as never);
    await next();
  });
  api.use(
    bodyLimit({ maxSize: apiLimits.bodyBytes, onError: (c) => sendProblem(c, problemFor(413)) }),
  );

  // Only kinds of content a role can be given: site settings, the design and plugins' data stay out.
  const types = (key: Principal) => broker.roleTypes().filter((t) => broker.agentMaySee(key, t));
  const typeOf = (c: Context<Env>): string => {
    const type = c.req.param("type") ?? "";
    if (!types(c.var.key).includes(type))
      throw new ContentFlurryError("CF-DOC001", { what: "content type", id: type });
    return type;
  };
  /** Which version was asked for: what's live, or the latest draft. */
  const wantsDrafts = (c: Context): boolean => {
    const version = c.req.query("version") ?? "published";
    if (version !== "published" && version !== "draft")
      throw new ContentFlurryError("CF-API006", { reason: "`version` is `published` or `draft`" });
    return version === "draft";
  };
  const item = (d: Doc, drafts: boolean) => ({
    id: d.id,
    type: d.type,
    locale: d.locale,
    // Someone reading what's live isn't told that a draft is waiting.
    status: drafts ? d.status : "published",
    // Keys read a live page for members only when they may also see drafts.
    audience: d.audience,
    version: d.versionId,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    fields: toPlainFields(broker.types[d.type], d.data),
  });
  const one = (c: Context, d: Doc, drafts: boolean, status: 200 | 201 = 200) =>
    c.json(item(d, drafts), status, { ETag: `"${d.versionId}"` });
  const find = (c: Context<Env>, type: string, drafts: boolean): Doc => {
    const id = c.req.param("id") ?? "";
    const doc = broker.get(c.var.key, id, { draft: drafts });
    if (doc.type !== type) throw new ContentFlurryError("CF-DOC001", { what: type, id });
    return doc;
  };
  /** The version the caller last saw, so it can't overwrite a change it hasn't. */
  const matched = (c: Context): string => {
    const version = /^"([\w-]+)"$/.exec(c.req.header("if-match") ?? "")?.[1];
    if (!version) throw new ContentFlurryError("CF-API005", {});
    return version;
  };
  const fieldsFrom = async (c: Context, type: string) => {
    if (!/^application\/json\b/i.test(c.req.header("content-type") ?? ""))
      throw new ContentFlurryError("CF-API006", { reason: "it isn't marked as JSON" });
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new ContentFlurryError("CF-API006", { reason: "it isn't valid JSON" });
    }
    const isObject = (v: unknown): v is Record<string, unknown> =>
      typeof v === "object" && v !== null && !Array.isArray(v);
    if (!isObject(body) || !isObject(body.fields))
      throw new ContentFlurryError("CF-API006", { reason: "it has no `fields` object" });
    // Markdown can't hold raw HTML, which takes a permission keys don't get, so it's the only form.
    for (const [name, value] of Object.entries(body.fields))
      if (
        broker.types[type]?.fields[name]?.kind === "richText" &&
        typeof value !== "string" &&
        value !== null
      )
        throw new ContentFlurryError("CF-API006", {
          reason: `\`${name}\` has to be Markdown text`,
        });
    const { locale } = body;
    if (locale !== undefined && typeof locale !== "string")
      throw new ContentFlurryError("CF-API006", { reason: "`locale` isn't text" });
    return {
      fields: fromPlainFields(broker.types[type], body.fields),
      ...(locale ? { locale } : {}),
    };
  };

  api.get("/me", (c) => {
    const { key } = c.var;
    return c.json({
      name: key.name,
      content: types(key).map((type) => ({
        type,
        drafts: broker.may(key, "readDrafts", { type }),
        create: broker.may(key, "create", { type }),
        write: broker.may(key, "write", { type }),
        publish: broker.may(key, "publish", { type }),
      })),
    });
  });

  api.get("/types", (c) => {
    const { key } = c.var;
    return c.json({
      types: types(key).map((type) => ({
        type,
        fields: Object.entries(broker.types[type]?.fields ?? {})
          .filter(([name]) => broker.sees(key, type, name))
          .map(([name, f]) => ({
            name,
            kind: f.kind,
            ...(f.kind === "richText" ? { format: "markdown" } : {}),
            ...(f.kind === "reference" ? { to: f.to } : {}),
            ...(f.kind === "enum" ? { values: f.values } : {}),
            required: Boolean(f.required),
            filter: Boolean(f.indexed || f.unique),
          })),
      })),
    });
  });

  api.get("/content/:type", (c) => {
    const type = typeOf(c);
    const drafts = wantsDrafts(c);
    const limit = Number(c.req.query("limit") ?? 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new ContentFlurryError("CF-API006", { reason: "`limit` is a number from 1 to 100" });
    const where: Record<string, string | number | boolean> = {};
    for (const [name, value] of Object.entries(c.req.query())) {
      const field = /^filter\[(\w+)\]$/.exec(name)?.[1];
      if (!field || value === undefined) continue;
      const kind = broker.types[type]?.fields[field]?.kind;
      where[field] =
        kind === "boolean" ? value === "true" : kind === "number" ? Number(value) : value;
    }
    const locale = c.req.query("locale");
    // One more than asked for, to know whether there's another step.
    const found = broker.query(c.var.key, type, {
      where,
      drafts,
      after: c.req.query("after") ?? "",
      limit: limit + 1,
      ...(locale ? { locale } : {}),
    });
    const items = found.slice(0, limit);
    return c.json({
      items: items.map((d) => item(d, drafts)),
      next: found.length > limit ? (items.at(-1)?.id ?? null) : null,
    });
  });

  api.get("/content/:type/:id", (c) => {
    const type = typeOf(c);
    const drafts = wantsDrafts(c);
    return one(c, find(c, type, drafts), drafts);
  });

  api.post("/content/:type", async (c) => {
    const type = typeOf(c);
    const { fields, ...rest } = await fieldsFrom(c, type);
    return one(c, broker.createDraft(c.var.key, type, fields, rest), true, 201);
  });

  api.patch("/content/:type/:id", async (c) => {
    const type = typeOf(c);
    const baseVersionId = matched(c);
    const { fields } = await fieldsFrom(c, type);
    const { id } = find(c, type, true);
    return one(c, broker.updateDraft(c.var.key, id, fields, { baseVersionId }), true);
  });

  api.post("/content/:type/:id/publish", (c) => {
    const type = typeOf(c);
    const base = matched(c);
    const doc = find(c, type, true);
    // Nothing goes live that the caller hasn't seen.
    if (doc.versionId !== base)
      throw new ContentFlurryError("CF-DOC003", { type, base, latest: doc.versionId });
    return one(c, broker.publish(c.var.key, doc.id), false);
  });

  api.notFound((c) =>
    sendProblem(c, problemFor(404, "There's nothing at this address in the API.")),
  );
  return api;
}

function tooMany(c: Context): Response {
  const answer = sendProblem(c, problemFor(429));
  answer.headers.set("Retry-After", "60");
  return answer;
}

/** Whether the key travelled safely: over https, or without leaving this computer. */
function isSecure(c: Context, publicUrl: string | undefined): boolean {
  const url = new URL(c.req.url);
  const forwarded = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwarded) return forwarded === "https";
  if (url.protocol === "https:" || publicUrl?.startsWith("https:")) return true;
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

/** A change based on an old version is a 412 here, since the caller sent `If-Match` (RFC 9110). */
export const apiProblem = (err: unknown) =>
  isContentFlurryError(err) && err.code === "CF-DOC003"
    ? { ...toProblem(err), status: 412 }
    : undefined;
