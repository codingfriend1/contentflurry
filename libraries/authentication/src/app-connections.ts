import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Records } from "@contentflurry/query";
import { sameText } from "@contentflurry/security";

/** How long each token and code works. */
const accessMinutes = 60;
const refreshDays = 30;
const askMinutes = 10;
/** An app nobody allowed is forgotten after this long. */
const unusedAppHours = 24;
/** How many apps can register in an hour, all together, so registering can't fill the database. */
const registrationsPerHour = 30;
/** How many can wait for an answer at once. Anyone can make an app ask. */
const mostWaiting = 1000;

const hour = 3_600_000;
const day = 24 * hour;

/** An app that registered itself, as it's kept. */
export interface AppRow {
  id: string;
  name: string;
  redirectUris: string[];
  createdAt: string;
  /** When someone first let it in. */
  usedAt: string | null;
}

/** Someone let an app work for them, as it's kept. Only hashes of its tokens are. */
export interface ConnectionRow {
  id: string;
  clientId: string;
  personId: string;
  accessHash: string;
  accessUntil: string;
  refreshHash: string;
  /** The refresh token before the last. Sent again, it was copied, so the connection ends. */
  oldRefreshHash: string | null;
  refreshUntil: string;
  createdAt: string;
  usedAt: string | null;
}

export type ConnectedApp = Pick<AppRow, "id" | "name" | "redirectUris">;

export interface Tokens {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
}

/** Where an app wants a code sent, and the challenge that only the app knows the answer to. */
interface CodeFor {
  redirectUri: string;
  codeChallenge: string;
}

/** What an app asked, waiting for the person's answer. */
export interface AskedByApp extends CodeFor {
  client: ConnectedApp;
  state: string | null;
  until: number;
}

interface Code extends CodeFor {
  clientId: string;
  personId: string;
  until: number;
}

interface Options {
  /** Whoever hands these out decides who may ask for them. */
  apps: Records<AppRow>;
  /** Whoever hands these out decides who may ask for them. */
  connections: Records<ConnectionRow>;
  now: () => string;
  /** What each kind of token starts with, so one that's found somewhere can be recognized. */
  prefixes: { access: string; refresh: string; code: string };
  /** How a token is hashed before it's stored. Keep it the same, or every app has to connect again. */
  hash: (token: string) => string;
  /** Whether this person may still get in. Asked each time a token is used. */
  mayGetIn: (personId: string) => boolean;
  /** Runs work that has to happen as a whole or not at all. */
  together: (work: () => void) => void;
  /** A refresh token was sent a second time, so it was copied and the connection ended. */
  copied: (connection: ConnectionRow) => void;
  /** The error to throw, with why, as the end of a sentence. */
  refuse: (why: string) => Error;
}

/**
 * Whether an app may be sent back to this address: one on the web with https, or one on the person's
 * own computer, as the standard allows for apps there.
 */
export function redirectProblem(uri: string): string | null {
  if (!URL.canParse(uri)) return `“${uri}” isn't a web address`;
  const url = new URL(uri);
  if (url.hash) return `“${uri}” can't have a # part`;
  if (url.username || url.password) return `“${uri}” can't have a name or password in it`;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol === "https:" || (url.protocol === "http:" && local)) return null;
  return `“${uri}” has to start with https://, or be on this computer`;
}

/**
 * Apps that work for someone, connected the standard way (OAuth 2.1). The app registers itself with
 * its name and where to come back to, sends the person here, and they allow it. It gets a code, which
 * it trades for a token that works for an hour and one that renews it for 30 days.
 *
 * It never fetches anything from an address an app gives, and never sends anyone to an address the
 * app didn't register. Being sure who the person is, and that they want this, is for whoever uses it.
 */
export class AppConnections {
  readonly #options: Options;
  /** Codes waiting to be traded, by their hash. In memory, since one works for ten minutes. */
  readonly #codes = new Map<string, Code>();
  /** What apps asked, waiting for the person, by id. */
  readonly #asks = new Map<string, AskedByApp>();

  constructor(options: Options) {
    this.#options = options;
  }

  // ---------- an app introduces itself ----------

  /** An app registers, with its name and where it can be sent back to. Anyone can, a few at a time. */
  register(input: { client_name?: unknown; redirect_uris?: unknown }): ConnectedApp {
    this.#prune();
    const { apps, now } = this.#options;
    const redirectUris = this.#checkedUris(input.redirect_uris);
    if (
      apps.find({ query: { createdAt: { $gt: this.#ago(hour) } } }).length >= registrationsPerHour
    )
      throw this.#refuse("too many apps registered in the last hour. Try again later");
    const app = {
      id: randomUUID(),
      name: plainName(input.client_name) || "An AI app",
      redirectUris,
    };
    apps.create({ ...app, createdAt: now(), usedAt: null });
    return app;
  }

  /** The app that registered with this id, or null. */
  app(id: string): ConnectedApp | null {
    const row = this.#options.apps.get({ id });
    return row ? { id: row.id, name: row.name, redirectUris: row.redirectUris } : null;
  }

  // ---------- it asks, and the person answers ----------

  /**
   * An app sends someone here to let it in. What it asks is checked before they see anything, and kept
   * for ten minutes under an id: one that isn't registered, or would be sent somewhere it didn't
   * register, is never sent anywhere (RFC 9700). `resource` is what this site gives access to.
   */
  ask(q: Readonly<Record<string, string | undefined>>, resource: string): string {
    this.#prune();
    const client = this.#registered(q.client_id, q.redirect_uri);
    if (q.response_type !== "code")
      throw this.#refuse("the app has to ask for a code (response_type=code)");
    if (q.code_challenge_method !== "S256") throw this.#badChallenge();
    if (q.resource && q.resource.replace(/\/$/, "") !== resource)
      throw this.#refuse(`this site gives access to ${resource}, not ${q.resource}`);
    if (this.#asks.size >= mostWaiting)
      throw this.#refuse("too many are waiting to be let in. Try again in a few minutes");
    const id = randomUUID();
    this.#asks.set(id, {
      client,
      redirectUri: q.redirect_uri ?? "",
      codeChallenge: this.#checkedChallenge(q.code_challenge),
      state: q.state ?? null,
      until: this.#ms() + askMinutes * 60_000,
    });
    return id;
  }

  /** What an app asked, for the person to answer, or null when it ended. */
  asked(id: string): AskedByApp | null {
    const one = this.#asks.get(id);
    return one && one.until > this.#ms() ? one : null;
  }

  /**
   * Answer what an app asked, once: where to send the person back to, with a code or with no.
   * `issuer` is this site's address, which tells the app who answered.
   */
  answer(id: string, code: string | null, issuer: string): string {
    const one = this.asked(id);
    if (!one) throw this.#tooLate();
    this.#asks.delete(id);
    const back = new URL(one.redirectUri);
    if (code) back.searchParams.set("code", code);
    else back.searchParams.set("error", "access_denied");
    if (one.state !== null) back.searchParams.set("state", one.state);
    back.searchParams.set("iss", issuer);
    return back.href;
  }

  /** The person lets the app work for them. Returns the code to send the app back with. */
  allow(personId: string, ask: CodeFor & { clientId: string }): string {
    const app = this.#registered(ask.clientId, ask.redirectUri);
    const code = this.#token("code");
    this.#codes.set(this.#options.hash(code), {
      clientId: app.id,
      personId,
      redirectUri: ask.redirectUri,
      codeChallenge: this.#checkedChallenge(ask.codeChallenge),
      until: this.#ms() + askMinutes * 60_000,
    });
    return code;
  }

  // ---------- the app gets its tokens, and uses them ----------

  /** The app trades its code for tokens. The code works once, with the verifier only the app knows. */
  trade(ask: { code: string; clientId: string; redirectUri: string; verifier: string }): Tokens {
    const { apps, connections, hash, now, mayGetIn, together } = this.#options;
    const key = hash(ask.code);
    const code = this.#codes.get(key);
    this.#codes.delete(key);
    const challenge = createHash("sha256").update(ask.verifier).digest("base64url");
    if (
      !code ||
      code.until < this.#ms() ||
      code.clientId !== ask.clientId ||
      code.redirectUri !== ask.redirectUri ||
      !/^[\w.~-]{43,128}$/.test(ask.verifier) ||
      !sameText(challenge, code.codeChallenge)
    )
      throw this.#refuse("that code isn't right, was used already, or ended");
    if (!mayGetIn(code.personId)) throw this.#refuse("the person's access is paused or ended");
    const { sent, kept } = this.#newTokens();
    together(() => {
      connections.create({
        id: randomUUID(),
        clientId: code.clientId,
        personId: code.personId,
        ...kept,
        oldRefreshHash: null,
        createdAt: now(),
        usedAt: null,
      });
      apps.update({ id: code.clientId, usedAt: { $exists: false } }, { usedAt: now() });
    });
    return sent;
  }

  /**
   * New tokens for a refresh token. Each works once: one that was used before was copied, so the
   * connection ends, and whoever has either copy has to be let in again.
   */
  renew(ask: { refreshToken: string; clientId: string }): Tokens {
    const { connections, hash, now, mayGetIn, copied } = this.#options;
    const refreshHash = hash(ask.refreshToken);
    const usedBefore = connections.get({ oldRefreshHash: refreshHash });
    if (usedBefore) {
      connections.remove({ id: usedBefore.id });
      copied(usedBefore);
      throw this.#refuse("that refresh token was used already, so the connection ended");
    }
    const row = connections.get({ refreshHash, clientId: ask.clientId });
    if (!row || row.refreshUntil <= now() || !mayGetIn(row.personId))
      throw this.#refuse("that refresh token isn't right or has ended");
    const { sent, kept } = this.#newTokens();
    connections.update({ id: row.id }, { ...kept, oldRefreshHash: refreshHash });
    return sent;
  }

  /** Whom an access token works for, and in which app, or null when it doesn't work. */
  who(accessToken: string): { personId: string; app: ConnectedApp | null } | null {
    const { connections, hash, now, mayGetIn, prefixes } = this.#options;
    if (!accessToken.startsWith(prefixes.access)) return null;
    const row = connections.get({ accessHash: hash(accessToken) });
    if (!row || row.accessUntil <= now() || !mayGetIn(row.personId)) return null;
    // Every few minutes at most, so using a token doesn't write on every request.
    if (!row.usedAt || this.#ms() - Date.parse(row.usedAt) > 5 * 60_000)
      connections.update({ id: row.id }, { usedAt: now() });
    return { personId: row.personId, app: this.app(row.clientId) };
  }

  /** Someone is gone, and so is every app that worked for them. */
  forget(personId: string): void {
    this.#options.connections.remove({ personId });
  }

  // ---------- checks ----------

  #registered(clientId = "", redirectUri = ""): ConnectedApp {
    const app = this.app(clientId);
    if (!app?.redirectUris.includes(redirectUri))
      throw this.#refuse("this app isn't registered here with that address");
    return app;
  }

  #checkedChallenge(challenge = ""): string {
    if (!/^[\w-]{43}$/.test(challenge)) throw this.#badChallenge();
    return challenge;
  }

  #checkedUris(given: unknown): string[] {
    const uris = Array.isArray(given) ? given : [];
    const readable = uris.every((u) => typeof u === "string" && u.length <= 500);
    if (!uris.length || uris.length > 5 || !readable)
      throw this.#refuse("give one to five addresses to come back to, in redirect_uris");
    const problem = uris.map(redirectProblem).find(Boolean);
    if (problem) throw this.#refuse(problem);
    return uris;
  }

  #badChallenge = () => this.#refuse("the app has to send a code_challenge made with S256");
  #tooLate = () =>
    this.#refuse("that was asked more than ten minutes ago. Connect again from the app");
  #refuse = (why: string): Error => this.#options.refuse(why);

  // ---------- tokens and time ----------

  #newTokens() {
    const { hash } = this.#options;
    const access = this.#token("access");
    const refresh = this.#token("refresh");
    const sent: Tokens = {
      access_token: access,
      token_type: "Bearer",
      expires_in: accessMinutes * 60,
      refresh_token: refresh,
    };
    const kept = {
      accessHash: hash(access),
      accessUntil: this.#ago(-accessMinutes * 60_000),
      refreshHash: hash(refresh),
      refreshUntil: this.#ago(-refreshDays * day),
    };
    return { sent, kept };
  }

  #token = (kind: keyof Options["prefixes"]): string =>
    `${this.#options.prefixes[kind]}${randomBytes(32).toString("base64url")}`;

  /** Forget codes and apps that weren't used in time. */
  #prune(): void {
    const { apps, connections, now } = this.#options;
    for (const waiting of [this.#codes, this.#asks])
      for (const [key, { until }] of waiting) if (until < this.#ms()) waiting.delete(key);
    apps.remove({
      usedAt: { $exists: false },
      createdAt: { $lt: this.#ago(unusedAppHours * hour) },
    });
    connections.remove({ refreshUntil: { $lt: now() } });
  }

  #ms = (): number => Date.parse(this.#options.now());
  #ago = (ms: number): string => new Date(this.#ms() - ms).toISOString();
}

/** What an app calls itself, on one line and without characters that can't be seen. */
const plainName = (name: unknown): string =>
  typeof name === "string"
    ? name
        .replace(/[\p{Cc}\p{Cf}]/gu, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60)
    : "";
