// Private, throwaway copies of the demo site, one per visitor who presses "Try the admin".
//
// Safeguards (agreed with the project owner):
// - A visitor's copy is only reachable from their own browser (a signed cookie) and is marked
//   noindex, so nothing they write is public or findable on this domain.
// - Copies expire after an hour and are deleted, with a sweep every minute.
// - Caps: a limited number of copies at once, a few per visitor address per hour, and small
//   request bodies.
// - Turned off inside a copy: uploads of any file, inviting people, passkeys, plugins, backups,
//   imports and the Claude connection. The demo sends no email and makes no outside requests.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createLoginLink } from "@contentflurry/admin";
import { fillMediaSizes } from "@contentflurry/core";
import { Limit } from "@contentflurry/limits";
import { createSite } from "@contentflurry/server";

export const limits = {
  lifetimeMs: 60 * 60 * 1000,
  maxSandboxes: 15,
  perAddressPerHour: 3,
  maxBodyBytes: 256 * 1024,
};

const cookieName = "cf_try";

/** Admin paths a visitor can't use in a copy, for any method. */
const blocked = [
  /^\/admin\/media\/upload/,
  /^\/admin\/people/,
  /^\/admin\/staff/,
  /^\/admin\/subscribers\/(look|import)/,
  /^\/admin\/invite/,
  /^\/admin\/passkey/,
  /^\/admin\/plugins/,
  /^\/admin\/backups/,
  /^\/admin\/import/,
  /^\/admin\/claude/,
  /^\/admin\/keys/,
  /^\/admin\/webhooks/,
  /^\/api\//,
  /^\/mcp/,
];

/** The site reads %75 in an address as the letter u, so this has to as well. */
export function isBlocked(path) {
  try {
    const plain = decodeURIComponent(path);
    return blocked.some((re) => re.test(plain));
  } catch {
    return true;
  }
}

/** The request with its body read, or null when that's more than a copy takes. */
export async function smallEnough(request) {
  if (!request.body) return request;
  const parts = [];
  let size = 0;
  // Counted as it arrives: not every request says how long it is.
  for await (const part of request.body) {
    size += part.length;
    if (size > limits.maxBodyBytes) return null;
    parts.push(part);
  }
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: Buffer.concat(parts),
  });
}

export const barCss = `.cf-try-bar{position:sticky;top:0;z-index:2147483647;display:flex;gap:.75rem;justify-content:center;align-items:center;flex-wrap:wrap;padding:.45rem 1rem;background:#2f6f5e;color:#fff;font:14px/1.4 system-ui,sans-serif;text-align:center}.cf-try-bar a,.cf-try-bar button{color:#fff;font:inherit;font-weight:600;text-decoration:underline;background:none;border:0;padding:0;cursor:pointer}.cf-try-bar form{display:inline;margin:0}form[action="/admin/media/upload"],[data-upload]{display:none!important}`;

export class Sandboxes {
  /** @type {Map<string, { site: import("@contentflurry/server").Site, expires: number }>} */
  #live = new Map();
  #starts = new Limit({ most: limits.perAddressPerHour, minutes: 60 });
  #root;
  #signingKey;
  #env;
  #log;
  #siteDir;
  #seed;
  #publicUrl;

  constructor({ siteDir, env, log, signingKey, seed, publicUrl }) {
    this.#siteDir = siteDir;
    this.#env = env;
    this.#log = log;
    this.#signingKey = signingKey;
    this.#seed = seed;
    this.#publicUrl = publicUrl;
    this.#root = join(env.dataDir, "sandboxes");
    // Copies never outlive the process: anything left from a previous run is removed.
    rmSync(this.#root, { recursive: true, force: true });
    mkdirSync(this.#root, { recursive: true });
    setInterval(() => this.sweep(), 60_000).unref();
  }

  get count() {
    return this.#live.size;
  }

  /** Starts a copy for a visitor. Returns the sign-in address and cookie, or why it can't. */
  async start(address) {
    this.sweep();
    if (this.#live.size >= limits.maxSandboxes) return { error: "full" };
    if (this.#starts.full(address, Date.now())) return { error: "limit" };
    this.#starts.add(address, Date.now());

    const id = randomBytes(12).toString("base64url");
    const dataDir = join(this.#root, id);
    const site = await createSite(
      this.#siteDir,
      { ...this.#env, dataDir, secret: randomBytes(32).toString("hex") },
      this.#log,
      { noBackups: true, noErrorLog: true, noConfirm: true, noWebhooks: true, noPluginRequests: true, noMail: true, noCdn: true },
    );
    this.#seed(site);
    // Smaller copies of the sample images, in the background; pages use the original until then.
    void fillMediaSizes(site.broker).catch(() => {});
    const expires = Date.now() + limits.lifetimeMs;
    this.#live.set(id, { site, expires });
    this.#log.info("demo.sandbox.started", { live: this.#live.size });
    return {
      cookie: this.#cookie(id, expires),
      location: createLoginLink(site.secret, this.#publicUrl),
    };
  }

  /** The visitor's copy, if their cookie names one that is still running. */
  find(cookieHeader) {
    const value = readCookie(cookieHeader, cookieName);
    if (!value) return undefined;
    const [id, expires, mac] = value.split(".");
    if (!id || !expires || !mac) return undefined;
    const expected = this.#mac(`${id}.${expires}`);
    if (mac.length !== expected.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(expected)))
      return undefined;
    const entry = this.#live.get(id);
    if (!entry || entry.expires < Date.now()) return undefined;
    return { id, ...entry };
  }

  stop(id) {
    const entry = this.#live.get(id);
    if (!entry) return;
    this.#live.delete(id);
    try {
      entry.site.close();
    } finally {
      rmSync(join(this.#root, id), { recursive: true, force: true });
    }
  }

  sweep() {
    const now = Date.now();
    for (const [id, entry] of this.#live) if (entry.expires < now) this.stop(id);
  }

  /** Forwards a request to a visitor's copy, with the safeguards above. */
  async handle(request, sandbox, minutesLeft) {
    const url = new URL(request.url);
    if (isBlocked(url.pathname))
      return page(
        403,
        "Not in the demo",
        "Uploads, people, passkeys, plugins, backups, imports, the Claude connection and connections to outside tools are turned off in the demo. Everything else works.",
        '<a href="/admin">Back to the admin</a>',
      );
    const sent = await smallEnough(request);
    if (!sent)
      return page(413, "Too large", "The demo keeps each save small. Try something shorter.");
    const response = await sandbox.site.app.fetch(sent);
    const headers = new Headers(response.headers);
    headers.set("X-Robots-Tag", "noindex, nofollow");
    headers.set("Cache-Control", "private, no-store");
    const type = headers.get("content-type") ?? "";
    if (!type.startsWith("text/html")) return new Response(response.body, { status: response.status, headers });
    const html = await response.text();
    const bar = `<link rel="stylesheet" href="/_try/bar.css?v=2"><div class="cf-try-bar">This is your private demo copy. Only you can see it, and it's deleted in ${minutesLeft} min. <a href="/admin">Admin</a> <a href="/">Site</a> <form method="post" action="/try/leave"><button>Leave</button></form></div>`;
    const withBar = /<body[^>]*>/i.test(html)
      ? html.replace(/<body[^>]*>/i, (m) => `${m}${bar}`)
      : `${bar}${html}`;
    headers.delete("content-length");
    return new Response(withBar, { status: response.status, headers });
  }

  clearCookie() {
    return `${cookieName}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
  }

  #cookie(id, expires) {
    const value = `${id}.${expires}`;
    return `${cookieName}=${value}.${this.#mac(value)}; Path=/; Max-Age=${Math.floor(limits.lifetimeMs / 1000)}; HttpOnly; Secure; SameSite=Lax`;
  }

  #mac(value) {
    return createHmac("sha256", this.#signingKey).update(`try:${value}`).digest("base64url");
  }
}

export function readCookie(header, name) {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

/** A small page in the demo's own style, for the try flow and the safeguards. */
export function page(status, title, text, extra = "") {
  const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="stylesheet" href="/_try/page.css"><main><h1>${esc(title)}</h1><p>${esc(text)}</p>${extra}</main>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    },
  );
}

export const pageCss = `body{margin:0;font:17px/1.6 system-ui,sans-serif;color:#1f2a27;background:#f7f5f0}main{max-width:36rem;margin:12vh auto;padding:0 1.25rem}h1{font-size:1.8rem;margin:0 0 .5rem}a{color:#2f6f5e}button{font:inherit;font-weight:600;color:#fff;background:#2f6f5e;border:0;border-radius:8px;padding:.7rem 1.2rem;cursor:pointer}ul{padding-left:1.2rem}`;
