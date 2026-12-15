import type { Broker, Principal } from "@contentflurry/core";
import { serviceHost } from "@contentflurry/core";
import { SandboxError } from "@contentflurry/render";
import { z } from "zod";

/**
 * Outside services a plugin may contact (D-117). The plugin names a service and a path; the address
 * is the one the owner approved or filled in, and the owner's key is added here, out of its sight.
 */

/** Requests one call of a handler can make. */
const maxRequests = 10;
/** Requests a plugin can have going at once, since each keeps a sandbox in memory. */
const maxAtOnce = 10;
/** How long one request may take, and all the waiting in one call of a handler. */
const requestMs = 10_000;
const waitMs = 30_000;
const maxBytes = 1024 * 1024;

/** Headers that decide where a request goes or how it's read are never the plugin's to set. */
const reserved =
  /^(host|connection|content-length|transfer-encoding|te|trailer|upgrade|expect|keep-alive|cookie|user-agent|accept-encoding|forwarded|via|proxy-.*|x-forwarded-.*)$/i;
const headerName = z
  .string()
  .regex(/^[A-Za-z0-9-]{1,60}$/, "use a header name like X-Api-Key")
  .refine((h) => !reserved.test(h), "that header can't be used");

export const servicesSchema = z
  .record(
    z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "use lowercase letters, digits and dashes"),
    z.strictObject({
      host: z
        .string()
        .refine(
          (h) => serviceHost(h) === h,
          'use an exact address like "api.example.com", without https:// or a path',
        )
        .optional(),
      why: z.string().min(1).max(120),
      help: z.string().max(200).optional(),
      key: z
        .strictObject({
          label: z.string().min(1).max(60).default("API key"),
          url: z
            .url({ protocol: /^https$/, error: "use an address that starts with https://" })
            .max(300)
            .optional(),
          header: headerName.default("Authorization"),
          prefix: z
            .string()
            .regex(/^[\x21-\x7e ]{0,30}$/, "use plain letters")
            .optional(),
        })
        .optional(),
    }),
  )
  .refine((all) => Object.keys(all).length <= 10, "a plugin can use 10 services at most")
  .default({});

export type PluginService = z.infer<typeof servicesSchema>[string];

/** A request on its way out, and what came back. */
export type OutsideRequest = (
  url: string,
  message: { method: string; headers: Record<string, string>; body?: string | undefined },
  options: { timeoutMs: number; maxBytes: number; signal: AbortSignal },
) => Promise<
  { status: number; headers: Record<string, string>; body: string } | { problem: string }
>;

/** What the owner sees of a service: never the key, only whether there is one. */
export interface ServiceStatus {
  service: string;
  why: string;
  host: string | null;
  /** The owner fills the address in, rather than the plugin. */
  asksHost: boolean;
  help?: string | undefined;
  key: { label: string; url?: string | undefined; saved: boolean } | null;
  ready: boolean;
}

const stop = (why: string): never => {
  throw new SandboxError("error", why);
};
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** One call of a handler: how much it has asked for so far. */
export interface RequestBudget {
  requests: number;
  waited: number;
  /** A service didn't answer, so what fails next isn't the plugin's fault. */
  failed: boolean;
}

export class Services {
  private readonly atOnce = new Map<string, number>();
  private readonly broker: Broker;
  private readonly secret: string;
  private readonly request: OutsideRequest;
  constructor(broker: Broker, secret: string, request: OutsideRequest) {
    this.broker = broker;
    this.secret = secret;
    this.request = request;
  }

  save(
    p: Principal,
    plugin: string,
    service: string,
    declared: PluginService,
    sent: { host?: string; key?: string },
  ): string[] {
    const name = declared.host ?? service;
    const host = declared.host ?? serviceHost(sent.host ?? "");
    if (!host)
      return [
        `The address for ${service} has to be one like api.example.com, on the public internet.`,
      ];
    const key = sent.key?.trim() ?? "";
    if (!/^[\x21-\x7e]{0,1000}$/.test(key))
      return [`The key for ${name} has spaces or characters a key can't have. Copy it again.`];
    this.broker.savePluginService(p, this.secret, plugin, service, {
      host,
      ...(key && declared.key ? { key } : {}),
    });
    return [];
  }

  async fetch(
    plugin: string,
    services: Record<string, PluginService>,
    args: unknown,
    budget: RequestBudget,
    signal: AbortSignal,
  ): Promise<{ status: number; headers: Record<string, string>; body: string }> {
    const a = isRecord(args) ? args : {};
    const service = String(a.service);
    const declared = Object.hasOwn(services, service) ? services[service] : undefined;
    if (!declared) return stop(`ctx.fetch: "${service}" isn't in the plugin's \`services\`.`);
    const saved = this.broker.pluginServiceAccount(this.secret, plugin, service);
    const host = declared.host ?? saved?.host;
    const where = `Open Plugins, then Settings for ${plugin}.`;
    if (!host) return stop(`The owner hasn't filled in the address of ${service} yet. ${where}`);
    // A key belongs to the address it was typed in for. A new version that goes elsewhere has none.
    const key = declared.key && saved?.host === host ? saved.key : null;
    if (declared.key && !key)
      return stop(`The owner hasn't added the key for ${service} yet. ${where}`);

    const message = read(a, declared);
    const url = addressOf(host, a.path);
    const sentKey = key && declared.key ? `${prefixOf(declared.key)}${key}` : null;
    if (sentKey && declared.key) message.headers[declared.key.header] = sentKey;

    if (++budget.requests > maxRequests)
      return stop(`A handler can make ${maxRequests} requests at most.`);
    const left = waitMs - budget.waited;
    if (left <= 0) return stop("The plugin waited too long for other services.");
    const busy = this.atOnce.get(plugin) ?? 0;
    if (busy >= maxAtOnce) {
      budget.failed = true;
      return stop("The plugin has too many requests going at once. Try again in a moment.");
    }
    const id = this.broker.startPluginCall({ plugin, service, host, method: message.method });
    if (!id) {
      budget.failed = true;
      return stop("The plugin has reached its limit of requests for this hour.");
    }
    this.atOnce.set(plugin, busy + 1);
    const started = performance.now();
    let result: Awaited<ReturnType<OutsideRequest>>;
    try {
      result = await this.request(url, message, {
        timeoutMs: Math.min(requestMs, left),
        maxBytes,
        signal,
      });
    } finally {
      this.atOnce.set(plugin, (this.atOnce.get(plugin) ?? 1) - 1);
    }
    const took = Math.round(performance.now() - started);
    budget.waited += took;
    // The database may be closed by now.
    if (signal.aborted) return stop("The site is stopping.");
    this.broker.finishPluginCall(id, {
      took,
      ...("problem" in result ? { problem: result.problem } : { status: result.status }),
    });
    if ("problem" in result) {
      budget.failed = true;
      return stop(`${host}: ${result.problem}.`);
    }
    if (result.status >= 500 || result.status === 429) budget.failed = true;
    // Some services repeat what they were sent.
    const hide = (text: string) => (key ? text.replaceAll(key, "[key]") : text);
    return {
      status: result.status,
      headers: Object.fromEntries(Object.entries(result.headers).map(([k, v]) => [k, hide(v)])),
      body: hide(result.body),
    };
  }
}

const prefixOf = (key: NonNullable<PluginService["key"]>) =>
  key.prefix ?? (key.header.toLowerCase() === "authorization" ? "Bearer " : "");

function addressOf(host: string, path: unknown): string {
  const wrong = 'ctx.fetch: the path has to start with "/", such as "/v1/people".';
  if (typeof path !== "string" || !path.startsWith("/") || path.length > 4000) return stop(wrong);
  let url: URL;
  try {
    url = new URL(path, `https://${host}`);
  } catch {
    return stop(wrong);
  }
  // "//elsewhere.com" is a path that leads to another address.
  if (url.origin !== `https://${host}` || url.username || url.password) return stop(wrong);
  url.hash = "";
  return url.href;
}

function read(a: Record<string, unknown>, service: PluginService) {
  const options = isRecord(a.options) ? a.options : {};
  const method = String(options.method ?? "GET").toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method))
    return stop(`ctx.fetch: "${method}" isn't a method it can use.`);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(isRecord(options.headers) ? options.headers : {})) {
    if (
      !headerName.safeParse(name).success ||
      name.toLowerCase() === service.key?.header.toLowerCase()
    )
      return stop(`ctx.fetch: the header "${name}" can't be set by a plugin.`);
    if (!/^[\x20-\x7e]{0,2000}$/.test(String(value)))
      return stop(`ctx.fetch: the header "${name}" has characters a header can't have.`);
    headers[name.toLowerCase()] = String(value);
  }
  const { body: given, form } = options;
  let body: string | undefined;
  let kind = "";
  if (isRecord(form)) {
    body = new URLSearchParams(Object.entries(form).map(([k, v]) => [k, String(v)])).toString();
    kind = "application/x-www-form-urlencoded";
  } else if (typeof given === "string") {
    body = given;
    kind = "text/plain; charset=utf-8";
  } else if (given !== undefined && given !== null) {
    body = JSON.stringify(given);
    kind = "application/json";
  }
  if (body !== undefined && method === "GET")
    return stop('ctx.fetch: a GET can\'t have a body. Use method: "POST".');
  if (body !== undefined && Buffer.byteLength(body) > maxBytes)
    return stop("ctx.fetch: what it sends is larger than 1 MB.");
  if (body !== undefined) headers["content-type"] ??= kind;
  headers["user-agent"] = "ContentFlurry";
  headers["accept-encoding"] = "identity";
  return { method, headers, body };
}
