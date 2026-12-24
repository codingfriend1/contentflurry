import { readFile } from "node:fs/promises";
import {
  accessPrefix,
  type Broker,
  ContentFlurryError,
  existing,
  fromPlainFields,
  isContentFlurryError,
  type Media,
  makeMediaSizes,
  matchEnd,
  matchStart,
  maxMediaBytes,
  onlyValues,
  type Principal,
  problemFor,
  siteContent,
  toPlainFields,
  toProblem,
} from "@contentflurry/core";
import { Limit } from "@contentflurry/limits";
import { linksTo } from "@contentflurry/schema";
import type { AdminItem } from "@contentflurry/schema/admin";
import type { Query } from "@contentflurry/schema/content";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { sendProblem } from "../middleware/errors.ts";
import { visitorOf } from "../middleware/visitors.ts";
import { apiTypes, describeApi } from "./openapi.ts";

/** How many requests a key can make in a minute, and how many wrong keys one address can try. */
export const apiLimits = { perKey: 300, wrongKeys: 20, bodyBytes: 2 * 1024 * 1024 };

type Env = { Variables: { key: Principal } };

export type KeyGate = MiddlewareHandler<Env>;

/**
 * Lets a request in with a working key, for the web API and for AI agents. They share the counts, so
 * nobody gets more tries by using both. `agents` also takes the tokens of AI apps someone connected
 * with OAuth (D-252), which work only for AI agents, and tells an app without one where to connect.
 */
export function keyGate(
  broker: Broker,
  publicUrl: string | undefined,
  oauth?: { agentId: string; resourceMetadata: (c: Context) => string },
): KeyGate & { agents: KeyGate } {
  const used = new Limit({ most: apiLimits.perKey });
  const wrong = new Limit({ most: apiLimits.wrongKeys });
  // For all addresses together, so a made-up address on each try can't fill the activity log.
  const noted = new Limit({ most: apiLimits.wrongKeys * 3 });
  const gate =
    (forAgents: boolean): KeyGate =>
    async (c, next) => {
      c.header("Cache-Control", "no-store");
      if (!isSecure(c, publicUrl)) throw new ContentFlurryError("CF-API004", {});
      const ip = visitorOf(c);
      if (wrong.full(ip)) return tooMany(c);
      const token = /^Bearer ([\w-]+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
      const connected = forAgents && oauth && token?.startsWith(accessPrefix);
      const key = !token
        ? null
        : connected
          ? broker.connections.who(token, oauth.agentId)
          : broker.keys.who(token);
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
        const where = forAgents && oauth ? ` resource_metadata="${oauth.resourceMetadata(c)}"` : "";
        answer.headers.set(
          "WWW-Authenticate",
          `Bearer${token ? ' error="invalid_token",' : ""}${where}`.replace(/,$/, ""),
        );
        return answer;
      }
      if (used.full(key.id)) return tooMany(c);
      used.add(key.id);
      c.set("key", key);
      c.set("actor" as never, key.id as never);
      await next();
    };
  return Object.assign(gate(false), { agents: gate(true) });
}

/**
 * The web API for outside tools, at /api/v1. A key in the `Authorization` header is the only way in:
 * cookies are ignored, so another website can't use someone's sign-in, and no other origin is let
 * in, because a key doesn't belong in a web page. Content is asked through the same content API as the
 * admin, and the broker checks the key as it checks Claude.
 *
 * Only the description at /openapi.json also opens for someone signed in to the admin, so they can look
 * at it in their browser. It holds no content, changes nothing, and no other website can read it.
 */
export function siteApi(options: {
  broker: Broker;
  gate: KeyGate;
  publicUrl?: string | undefined;
  /** Who's signed in to the admin. */
  team?: (c: Context) => Principal | null;
}): Hono<Env> {
  const { broker, gate, publicUrl, team } = options;
  const api = new Hono<Env>();

  const types = (key: Principal) => apiTypes(broker, key);
  const description = (c: Context, who: Principal) =>
    c.json(describeApi(broker, who, new URL(publicUrl ?? c.req.url).origin));

  api.get("/openapi.json", (c, next) => {
    const me = c.req.header("authorization") ? null : team?.(c);
    if (!me) return next();
    c.header("Cache-Control", "no-store");
    return description(c, me);
  });
  api.use(gate);
  const limited = (maxSize: number) =>
    bodyLimit({ maxSize, onError: (c) => sendProblem(c, problemFor(413)) });
  const small = limited(apiLimits.bodyBytes);
  const picture = limited(maxMediaBytes);
  api.use((c, next) =>
    (c.req.method === "POST" && c.req.path.endsWith("/media") ? picture : small)(c, next),
  );

  const typeOf = (c: Context<Env>): string => {
    const type = c.req.param("type") ?? "";
    if (!types(c.var.key).includes(type))
      throw new ContentFlurryError("CF-DOC001", { what: "content type", id: type });
    return type;
  };
  /** Whether the latest drafts were asked for, and not what's live. */
  const wantsDrafts = (c: Context): boolean => {
    const drafts = c.req.query("drafts") ?? "false";
    if (drafts !== "true" && drafts !== "false")
      throw new ContentFlurryError("CF-API006", { reason: "`drafts` is `true` or `false`" });
    return drafts === "true";
  };
  /** Refuses what an address doesn't take. Ignoring it would answer something else than was asked. */
  const takes = (c: Context, ...names: string[]): void => {
    const other = Object.keys(c.req.query()).find((name) => !names.includes(name));
    if (other !== undefined)
      throw new ContentFlurryError("CF-API006", {
        reason: `this address doesn't take \`${other.slice(0, 60)}\``,
      });
  };
  const limitOf = (c: Context): number => {
    const limit = Number(c.req.query("limit") ?? 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new ContentFlurryError("CF-API006", { reason: "`limit` is a number from 1 to 100" });
    return limit;
  };
  const jsonFrom = async (c: Context): Promise<Record<string, unknown>> => {
    if (!/^application\/json\b/i.test(c.req.header("content-type") ?? ""))
      throw new ContentFlurryError("CF-API006", { reason: "it isn't marked as JSON" });
    let body: unknown;
    try {
      body = onlyValues(await c.req.json());
    } catch {
      throw new ContentFlurryError("CF-API006", { reason: "it isn't valid JSON" });
    }
    if (!isObject(body))
      throw new ContentFlurryError("CF-API006", { reason: "it isn't an object" });
    return body;
  };
  /** What's asked as the key, through the same content API as the admin (D-216). */
  const content = (c: Context<Env>, type: string) => siteContent(broker, c.var.key).of(type);
  const item = (i: AdminItem, drafts: boolean) => {
    const def = broker.types[i.type];
    const data = Object.fromEntries(
      Object.keys(def?.fields ?? {})
        .filter((name) => Object.hasOwn(i, name))
        .map((name) => [name, (i as Record<string, unknown>)[name]]),
    );
    return {
      id: i.id,
      type: i.type,
      locale: i.saved.locale,
      // Only a live page has an address.
      url: i.saved.live ? i.url : null,
      // Someone reading what's live isn't told that a draft is waiting.
      status: drafts ? i.status : "published",
      // Keys read a live page for members only when they may also see drafts.
      audience: i.saved.audience,
      author: broker.staff.byline(i.saved.createdBy) || null,
      version: i.version,
      createdAt: i.saved.createdAt,
      updatedAt: i.saved.updatedAt,
      fields: toPlainFields(def, data),
    };
  };
  const one = (c: Context, i: AdminItem, drafts: boolean, status: 200 | 201 = 200, more = {}) =>
    c.json({ ...item(i, drafts), ...more }, status, { ETag: `"${i.version}"` });
  /** With `?with=categories,tags`, adds what those fields link to, as it's live now. */
  const linkedWith = (c: Context<Env>, type: string) => {
    const { key } = c.var;
    const names = (c.req.query("with") ?? "").split(",").filter(Boolean);
    const fields = names.map((name) => {
      const field = broker.types[type]?.fields[name];
      if (field?.kind !== "reference" || !broker.sees(key, type, name))
        throw new ContentFlurryError("CF-API006", {
          reason: `\`with\` takes fields that link to other content, and \`${name}\` isn't one`,
        });
      return { name, opens: linksTo(field).every((to) => types(key).includes(to)) };
    });
    const live = new Map<string, Promise<object[]>>();
    const read = async (id: string): Promise<object[]> => {
      try {
        const found = await content(c, broker.typeOf(id)).get(id, { drafts: false });
        return found ? [item(found as AdminItem, false)] : [];
      } catch (err) {
        // One that isn't live, or not for this key, is left out.
        if (isContentFlurryError(err)) return [];
        throw err;
      }
    };
    const once = (id: string) => live.get(id) ?? live.set(id, read(id)).get(id) ?? read(id);
    return async (i: AdminItem) => {
      if (!fields.length) return {};
      const linked: Record<string, object[]> = {};
      for (const { name, opens } of fields) {
        const ids = opens ? [(i as Record<string, unknown>)[name] ?? []].flat() : [];
        linked[name] = (await Promise.all(ids.map((id) => once(String(id))))).flat();
      }
      return { linked };
    };
  };
  const find = async (c: Context<Env>, type: string, drafts: boolean): Promise<AdminItem> => {
    const id = c.req.param("id") ?? "";
    const found = await content(c, type).get(id, { drafts });
    if (!found) throw new ContentFlurryError("CF-DOC001", { what: type, id });
    return found;
  };
  /** The version the caller last saw, so it can't overwrite a change it hasn't. */
  const matched = (c: Context): string => {
    const version = /^"([\w-]+)"$/.exec(c.req.header("if-match") ?? "")?.[1];
    if (!version) throw new ContentFlurryError("CF-API005", {});
    return version;
  };
  const fieldsFrom = async (c: Context, type: string) => {
    const body = await jsonFrom(c);
    if (!isObject(body.fields))
      throw new ContentFlurryError("CF-API006", { reason: "it has no `fields` object" });
    // Markdown is the only form. An HTML block in it takes a permission keys don't get.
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
        drafts: broker.may(key, "see", type),
        create: broker.mayCreate(key, type),
        write: broker.may(key, "write", type),
        publish: broker.may(key, "publish", type),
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
            ...(f.kind === "choice" ? { choices: f.choices, many: Boolean(f.many) } : {}),
            required: Boolean(f.required),
            query: Boolean(f.indexed || f.unique || f.kind === "reference"),
          })),
      })),
    });
  });

  api.get("/openapi.json", (c) => description(c, c.var.key));

  api.get("/content/:type", async (c) => {
    const type = typeOf(c);
    const fields = Object.keys(c.req.query()).filter((name) => queried.test(name));
    takes(c, "drafts", "limit", "after", "locale", "with", ...fields);
    const drafts = wantsDrafts(c);
    const limit = limitOf(c);
    const linked = linkedWith(c, type);
    const query: Query = {};
    for (const [name, value] of Object.entries(c.req.query())) {
      // `query[categories.slug]` is a field of what `categories` links to.
      const [, field, inner] = queried.exec(name) ?? [];
      if (!field || value === undefined) continue;
      const asked = broker.types[type]?.fields[field];
      const to = asked?.kind === "reference" && typeof asked.to === "string" ? asked.to : "";
      if (inner && !types(c.var.key).includes(to))
        throw new ContentFlurryError("CF-API006", {
          reason: `\`${field}\` doesn't link to content this key can read`,
        });
      const kind = (inner ? broker.types[to]?.fields[inner] : asked)?.kind;
      const wanted =
        kind === "boolean" ? value === "true" : kind === "number" ? Number(value) : value;
      const before = query[field];
      query[field] = inner
        ? { ...(typeof before === "object" ? before : {}), [inner]: wanted }
        : wanted;
    }
    const locale = c.req.query("locale");
    // One more than asked for, to know whether there's another step.
    const after = c.req.query("after");
    const found = await content(c, type).find({
      query,
      drafts,
      limit: limit + 1,
      ...(after ? { after } : {}),
      ...(locale ? { locale } : {}),
    });
    const items = found.slice(0, limit);
    return c.json({
      items: await Promise.all(
        items.map(async (i) => ({ ...item(i, drafts), ...(await linked(i)) })),
      ),
      next: found.length > limit ? (items.at(-1)?.id ?? null) : null,
    });
  });

  api.get("/content/:type/:id", async (c) => {
    const type = typeOf(c);
    takes(c, "drafts", "with");
    const drafts = wantsDrafts(c);
    const found = await find(c, type, drafts);
    return one(c, found, drafts, 200, await linkedWith(c, type)(found));
  });

  api.post("/content/:type", async (c) => {
    const type = typeOf(c);
    const { fields, ...rest } = await fieldsFrom(c, type);
    return one(c, await content(c, type).create(fields, rest), true, 201);
  });

  api.patch("/content/:type/:id", async (c) => {
    const type = typeOf(c);
    const version = matched(c);
    const { fields } = await fieldsFrom(c, type);
    const { id } = await find(c, type, true);
    return one(c, await content(c, type).update(id, fields, { version }), true);
  });

  // Nothing goes live that the caller hasn't seen.
  api.post("/content/:type/:id/publish", async (c) => {
    const type = typeOf(c);
    const version = matched(c);
    const { id } = await find(c, type, true);
    return one(c, await content(c, type).publish(id, { version }), false);
  });

  api.get("/search", async (c) => {
    takes(c, "q", "limit", "locale");
    const q = (c.req.query("q") ?? "").trim().slice(0, 200);
    if (!q) throw new ContentFlurryError("CF-API006", { reason: "say what to look for with `q`" });
    const locale = c.req.query("locale");
    const found = broker.search.find(c.var.key, q, {
      types: types(c.var.key),
      limit: limitOf(c),
      ...(locale ? { locale } : {}),
    });
    const items = [];
    for (const r of found) {
      const live = await content(c, r.doc.type).get(r.doc.id, { drafts: false });
      if (!live) continue;
      items.push({
        ...item(live, false),
        // Plain text, so it can't be mistaken for HTML. The words that matched are between asterisks.
        snippet: r.snippet.replaceAll(matchStart, "*").replaceAll(matchEnd, "*"),
      });
    }
    return c.json({
      items,
      // No page had every word, so these are the nearest ones.
      close: found.some((r) => r.close),
    });
  });

  const image = (m: Media) => ({
    id: m.id,
    filename: m.filename,
    type: m.mime,
    bytes: m.size,
    width: m.width,
    height: m.height,
    alt: m.alt,
    caption: m.caption,
    focus: m.focus,
    url: m.url,
    // Anyone can open it at its `url`. Until a live page shows it, only people who work here can.
    public: broker.images.isPublic(m.id),
    createdAt: m.createdAt,
  });
  const imageAt = (c: Context<Env>): Media => {
    const id = c.req.param("id") ?? "";
    const m = broker.images.get(c.var.key, id);
    return existing(m?.deletedAt ? null : m, "image", id);
  };

  api.get("/media", (c) => {
    takes(c, "search", "missingAlt", "limit", "after");
    const limit = limitOf(c);
    const ask = {
      query: { missingAlt: c.req.query("missingAlt") === "true" },
      search: c.req.query("search") ?? "",
    };
    const items = broker.images.find(c.var.key, {
      ...ask,
      after: c.req.query("after") ?? "",
      limit: limit + 1,
    });
    const total = broker.images.count(c.var.key, ask);
    return c.json({
      items: items.slice(0, limit).map(image),
      next: items.length > limit ? (items[limit - 1]?.id ?? null) : null,
      total,
    });
  });

  api.get("/media/:id", (c) => c.json(image(imageAt(c))));

  api.get("/media/:id/file", async (c) => {
    const file = broker.images.file(c.var.key, imageAt(c).id);
    return c.body(await readFile(file.path), 200, {
      "Content-Type": file.mime,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
  });

  // The file is the whole body, so a tool needs nothing special to send one.
  api.post("/media", async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const started = new Date().toISOString();
    const added = broker.images.create(c.var.key, {
      bytes,
      filename: c.req.query("filename") || "image",
      alt: (c.req.query("alt") ?? "").trim().slice(0, 500),
    });
    const m = added.widths.length ? added : await makeMediaSizes(broker, added);
    // The same picture twice is one image, so this can answer with the one that was there.
    return c.json(image(m), m.createdAt < started ? 200 : 201);
  });

  api.patch("/media/:id", async (c) => {
    const { alt, caption, focus } = await jsonFrom(c);
    for (const [name, value] of Object.entries({ alt, caption }))
      if (value !== undefined && typeof value !== "string")
        throw new ContentFlurryError("CF-API006", { reason: `\`${name}\` isn't text` });
    const at = isObject(focus) ? focus : {};
    if (focus !== undefined && (typeof at.x !== "number" || typeof at.y !== "number"))
      throw new ContentFlurryError("CF-API006", {
        reason: '`focus` isn\'t a position such as {"x": 50, "y": 20}',
      });
    return c.json(
      image(
        broker.images.update(c.var.key, imageAt(c).id, {
          ...(alt === undefined ? {} : { alt: alt as string }),
          ...(caption === undefined ? {} : { caption: caption as string }),
          ...(focus === undefined ? {} : { focus: { x: at.x as number, y: at.y as number } }),
        }),
      ),
    );
  });

  api.notFound((c) =>
    sendProblem(c, problemFor(404, "There's nothing at this address in the API.")),
  );
  return api;
}

/**
 * Runs requests as someone signed in to the admin, for the page where they try the API. It's the same
 * API with the same checks, and the admin has made sure that the form came from one of its own pages.
 */
export function runAs(broker: Broker): (who: Principal, request: Request) => Promise<Response> {
  const gate: KeyGate = async (c, next) => {
    c.set("key", (c.env as unknown as { who: Principal }).who);
    await next();
  };
  const api = siteApi({ broker, gate });
  api.onError((err, c) => {
    // Being asked for a passkey isn't an answer: the admin asks, then sends the form again.
    if (!isContentFlurryError(err) || err.code === "CF-AUTH008") throw err;
    const { status, ...problem } = apiProblem(err) ?? toProblem(err);
    return c.json({ status, ...problem }, status as 400);
  });
  return async (who, request) => api.fetch(request, { who });
}

/** `query[slug]`, or `query[categories.slug]` for a field of what it links to. */
const queried = /^query\[(\w+)(?:\.(\w+))?\]$/;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function tooMany(c: Context): Response {
  const answer = sendProblem(c, problemFor(429));
  answer.headers.set("Retry-After", "60");
  return answer;
}

/** Whether the key travelled safely: over https, or without leaving this computer. */
export function isSecure(c: Context, publicUrl: string | undefined): boolean {
  const url = new URL(c.req.url);
  const forwarded = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwarded) return forwarded === "https";
  if (url.protocol === "https:" || publicUrl?.startsWith("https:")) return true;
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export type KeyEnv = Env;

/** A change based on an old version is a 412 here, since the caller sent `If-Match` (RFC 9110). */
export const apiProblem = (err: unknown) =>
  isContentFlurryError(err, "CF-DOC003") ? { ...toProblem(err), status: 412 } : undefined;
