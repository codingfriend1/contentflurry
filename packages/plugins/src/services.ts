import { createHmac, createPrivateKey, createSign, timingSafeEqual } from "node:crypto";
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
/** How large an image saved from a service may be. */
const maxImageBytes = 10 * 1024 * 1024;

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
    z
      .strictObject({
        host: z
          .string()
          .refine(
            (h) => serviceHost(h) === h,
            'use an exact address like "api.example.com", without https:// or a path',
          )
          .optional(),
        why: z.string().min(1).max(120),
        help: z.string().max(200).optional(),
        optional: z.boolean().optional(),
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
            /**
             * The owner pastes a Google service account's key (JSON), and the site trades it for an
             * hour's token with these scopes (RFC 7523). The scopes are part of what's approved.
             */
            account: z
              .strictObject({
                scopes: z
                  .array(
                    z
                      .string()
                      .regex(
                        /^https:\/\/www\.googleapis\.com\/auth\/[\w.-]{1,100}$/,
                        'use a Google scope like "https://www.googleapis.com/auth/webmasters.readonly"',
                      ),
                  )
                  .min(1)
                  .max(10),
              })
              .optional(),
          })
          .optional(),
        /** Pages of the service a route may send visitors to, such as `checkout.stripe.com` (D-209). */
        redirects: z
          .array(
            z
              .string()
              .refine(
                (h) => serviceHost(h) === h,
                'use an exact address like "checkout.example.com", without https:// or a path',
              ),
          )
          .min(1)
          .max(5)
          .optional(),
        /** The service signs what it sends the plugin's hooks, with a secret the owner types in (D-206). */
        signs: z
          .strictObject({
            style: z.enum(["stripe", "hmac"]),
            label: z.string().min(1).max(60).default("Signing secret"),
            url: z
              .url({ protocol: /^https$/, error: "use an address that starts with https://" })
              .max(300)
              .optional(),
            header: z
              .string()
              .regex(/^[A-Za-z0-9-]{1,60}$/, "use a header name like X-Signature")
              .optional(),
            prefix: z
              .string()
              .regex(/^[\x21-\x7e]{0,30}$/, "use plain letters")
              .optional(),
            encoding: z.enum(["hex", "base64"]).default("hex"),
          })
          .refine((s) => s.style !== "hmac" || s.header, {
            path: ["header"],
            error: 'with `style: "hmac"`, say which `header` has the signature',
          })
          .optional(),
      })
      // Its token opens the owner's Google account, so it's of no use to anyone but Google.
      .refine((s) => !s.key?.account || /^[a-z0-9.-]+\.googleapis\.com$/.test(s.host ?? ""), {
        path: ["host"],
        error:
          'with `account`, use an address of Google\'s, such as "searchconsole.googleapis.com"',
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
  | {
      status: number;
      headers: Record<string, string>;
      body: string;
      /** The answer as it came, for an image. Without it, `body` is read as text. */
      bytes?: Uint8Array;
    }
  | { problem: string }
>;

/** What the owner sees of a service: never the key, only whether there is one. */
export interface ServiceStatus {
  service: string;
  why: string;
  host: string | null;
  /** The owner fills the address in, rather than the plugin. */
  asksHost: boolean;
  help?: string | undefined;
  /** The plugin works without it, so the owner isn't asked for it. */
  optional: boolean;
  /** `account`: the key is a service account's JSON key, pasted whole. */
  key: { label: string; url?: string | undefined; saved: boolean; account: boolean } | null;
  /** The secret it signs messages to the plugin with. */
  signs: { label: string; url?: string | undefined; saved: boolean } | null;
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

/** Where a service account's key is traded for a token. Never the address in the key itself. */
export const accountTokenAddress = "https://oauth2.googleapis.com/token";

export class Services {
  private readonly atOnce = new Map<string, number>();
  /** Tokens a service account was given, by plugin, service and key, until shortly before they end. */
  private readonly tokens = new Map<string, { token: string; until: number }>();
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
    sent: { host?: string; key?: string; signing?: string },
  ): string[] {
    const name = declared.host ?? service;
    const host = declared.host ?? serviceHost(sent.host ?? "");
    if (!host)
      return [
        `The address for ${service} has to be one like api.example.com, on the public internet.`,
      ];
    let key = sent.key?.trim() ?? "";
    if (key && declared.key?.account) {
      const account = accountOf(key);
      if (!account)
        return [
          `That isn't a service account key for ${name}. Paste the whole JSON file, with "client_email" and "private_key" in it.`,
        ];
      key = JSON.stringify(account);
    } else if (!/^[\x21-\x7e]{0,1000}$/.test(key))
      return [`The key for ${name} has spaces or characters a key can't have. Copy it again.`];
    const signing = sent.signing?.trim() ?? "";
    if (!/^[\x21-\x7e]{0,1000}$/.test(signing))
      return [
        `The ${declared.signs?.label.toLowerCase() ?? "secret"} for ${name} has spaces or characters it can't have. Copy it again.`,
      ];
    this.broker.savePluginService(p, this.secret, plugin, service, {
      host,
      ...(key && declared.key ? { key } : {}),
      ...(signing && declared.signs ? { signing } : {}),
    });
    return [];
  }

  async fetch(
    plugin: string,
    services: Record<string, PluginService>,
    args: unknown,
    budget: RequestBudget,
    signal: AbortSignal,
    image = false,
  ): Promise<{
    status: number;
    headers: Record<string, string>;
    body: string;
    bytes?: Uint8Array;
  }> {
    const a = isRecord(args) ? args : {};
    const service = String(a.service);
    const declared = Object.hasOwn(services, service) ? services[service] : undefined;
    if (!declared) return stop(`services.fetch: "${service}" isn't in the plugin's \`services\`.`);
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

    if (++budget.requests > maxRequests)
      return stop(`A handler can make ${maxRequests} requests at most.`);
    // A service account's key never leaves the site: only the token it's traded for does.
    const token =
      key && declared.key?.account
        ? await this.tokenFor(plugin, service, key, declared.key.account, budget, signal)
        : null;
    const sentKey = key && declared.key ? `${prefixOf(declared.key)}${token ?? key}` : null;
    if (sentKey && declared.key) message.headers[declared.key.header] = sentKey;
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
        maxBytes: image ? maxImageBytes : maxBytes,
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
    const hide = (text: string): string =>
      [key, token].reduce<string>((t, k) => (k ? t.replaceAll(k, "[key]") : t), text);
    return {
      status: result.status,
      headers: Object.fromEntries(Object.entries(result.headers).map(([k, v]) => [k, hide(v)])),
      ...(image
        ? { body: "", bytes: result.bytes ?? new TextEncoder().encode(result.body) }
        : { body: hide(result.body) }),
    };
  }

  /** Whether the owner has filled in what this service needs. */
  connected(plugin: string, service: string, declared: PluginService | undefined): boolean {
    if (!declared) return false;
    const saved = this.broker.pluginServiceAccount(this.secret, plugin, service);
    const host = declared.host ?? saved?.host;
    return Boolean(host && (!declared.key || (saved?.host === host && saved.key)));
  }

  /**
   * Whether a message to a plugin's hook came from the service, by the secret it signs with (D-206).
   * Null when the service doesn't sign, so the plugin has to ask it.
   */
  signed(
    plugin: string,
    service: string,
    declared: PluginService,
    body: string,
    header: (name: string) => string | undefined,
    now: number,
  ): boolean | null {
    const signs = declared.signs;
    if (!signs) return null;
    const saved = this.broker.pluginServiceAccount(this.secret, plugin, service);
    const secret = saved?.signing;
    if (!secret || (declared.host ?? saved.host) !== saved.host) return false;
    const mac = (text: string, encoding: "hex" | "base64") =>
      createHmac("sha256", secret).update(text).digest(encoding);
    const same = (a: string, b: string) =>
      a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
    if (signs.style === "stripe") {
      // t=<seconds>,v1=<hex>[,v1=<hex>]: the time is signed too, so an old message can't be sent again.
      const parts = (header("stripe-signature") ?? "").split(",").map((p) => p.trim().split("="));
      const at = Number(parts.find(([k]) => k === "t")?.[1]);
      if (!Number.isInteger(at) || Math.abs(now / 1000 - at) > 300) return false;
      const wanted = mac(`${at}.${body}`, "hex");
      return parts.some(([k, v]) => k === "v1" && v !== undefined && same(v, wanted));
    }
    const sent = header(String(signs.header).toLowerCase()) ?? "";
    const prefix = signs.prefix ?? "";
    if (!sent.startsWith(prefix)) return false;
    const signature = sent.slice(prefix.length).trim();
    return same(
      signs.encoding === "hex" ? signature.toLowerCase() : signature,
      mac(body, signs.encoding),
    );
  }

  /** Forget a plugin's tokens, when it's turned off, changed or removed. */
  forget(plugin: string): void {
    for (const id of this.tokens.keys())
      if ((JSON.parse(id) as string[])[0] === plugin) this.tokens.delete(id);
  }

  /** A token for a service account, from the site's memory or fresh from Google. */
  private async tokenFor(
    plugin: string,
    service: string,
    key: string,
    account: { scopes: string[] },
    budget: RequestBudget,
    signal: AbortSignal,
  ): Promise<string> {
    const id = JSON.stringify([plugin, service, key, account.scopes]);
    const kept = this.tokens.get(id);
    if (kept && kept.until > Date.now()) return kept.token;
    const parsed = accountOf(key);
    if (!parsed) return stop(`The key for ${service} isn't a service account key. Paste it again.`);
    const assertion = accountAssertion(parsed, account.scopes, Math.floor(Date.now() / 1000));
    const tokenHost = new URL(accountTokenAddress).host;
    const left = waitMs - budget.waited;
    if (left <= 0) return stop("The plugin waited too long for other services.");
    if (++budget.requests > maxRequests)
      return stop(`A handler can make ${maxRequests} requests at most.`);
    const call = this.broker.startPluginCall({ plugin, service, host: tokenHost, method: "POST" });
    if (!call) {
      budget.failed = true;
      return stop("The plugin has reached its limit of requests for this hour.");
    }
    const started = performance.now();
    const answer = await this.request(
      accountTokenAddress,
      {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "user-agent": "ContentFlurry",
          "accept-encoding": "identity",
        },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }).toString(),
      },
      { timeoutMs: Math.min(requestMs, left), maxBytes, signal },
    );
    const took = Math.round(performance.now() - started);
    budget.waited += took;
    if (signal.aborted) return stop("The site is stopping.");
    this.broker.finishPluginCall(call, {
      took,
      ...("problem" in answer ? { problem: answer.problem } : { status: answer.status }),
    });
    const fail = (why: string): never => {
      budget.failed = true;
      return stop(`Google didn't give a token for ${service}: ${why}.`);
    };
    if ("problem" in answer) return fail(answer.problem);
    let body: { access_token?: unknown; expires_in?: unknown; error_description?: unknown } = {};
    try {
      body = JSON.parse(answer.body);
    } catch {}
    if (answer.status !== 200 || typeof body.access_token !== "string")
      return fail(
        typeof body.error_description === "string"
          ? body.error_description.slice(0, 200)
          : `it answered ${answer.status}`,
      );
    const seconds = Math.min(Math.max(Number(body.expires_in) || 3600, 60), 86_400);
    this.tokens.set(id, { token: body.access_token, until: Date.now() + (seconds - 60) * 1000 });
    return body.access_token;
  }
}

/** A service account's email and private key, or null when the JSON isn't one. */
function accountOf(text: string): { client_email: string; private_key: string } | null {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const { client_email: email, private_key: pem } = parsed;
    if (typeof email !== "string" || !/^[^\s@]{1,200}@[^\s@]{1,200}$/.test(email)) return null;
    if (
      typeof pem !== "string" ||
      !/^-----BEGIN PRIVATE KEY-----[\s\S]{100,8000}-----END PRIVATE KEY-----\s*$/.test(pem)
    )
      return null;
    if (createPrivateKey(pem).asymmetricKeyType !== "rsa") return null;
    return { client_email: email, private_key: pem };
  } catch {
    return null;
  }
}

const base64url = (data: string | Buffer) => Buffer.from(data).toString("base64url");

/** The signed request for a token (RFC 7523): who it is, what for, and for the next hour. */
export function accountAssertion(
  account: { client_email: string; private_key: string },
  scopes: readonly string[],
  nowSeconds: number,
): string {
  const head = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: scopes.join(" "),
      aud: accountTokenAddress,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
  );
  const signature = createSign("RSA-SHA256").update(`${head}.${claims}`).sign(account.private_key);
  return `${head}.${claims}.${base64url(signature)}`;
}

const prefixOf = (key: NonNullable<PluginService["key"]>) =>
  key.prefix ?? (key.header.toLowerCase() === "authorization" ? "Bearer " : "");

function addressOf(host: string, path: unknown): string {
  const wrong = 'services.fetch: the path has to start with "/", such as "/v1/people".';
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
    return stop(`services.fetch: "${method}" isn't a method it can use.`);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(isRecord(options.headers) ? options.headers : {})) {
    if (
      !headerName.safeParse(name).success ||
      name.toLowerCase() === service.key?.header.toLowerCase()
    )
      return stop(`services.fetch: the header "${name}" can't be set by a plugin.`);
    if (!/^[\x20-\x7e]{0,2000}$/.test(String(value)))
      return stop(`services.fetch: the header "${name}" has characters a header can't have.`);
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
    return stop('services.fetch: a GET can\'t have a body. Use method: "POST".');
  if (body !== undefined && Buffer.byteLength(body) > maxBytes)
    return stop("services.fetch: what it sends is larger than 1 MB.");
  if (body !== undefined) headers["content-type"] ??= kind;
  headers["user-agent"] = "ContentFlurry";
  headers["accept-encoding"] = "identity";
  return { method, headers, body };
}
