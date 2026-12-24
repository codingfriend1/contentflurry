import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { stoppedPerson } from "./checks.ts";
import type { StaffHost } from "./host.ts";

/**
 * AI apps that work for someone, connected the standard way (OAuth 2.1, D-252). The app registers
 * itself, sends the person here, and they sign in and allow it. It gets a code, which it trades for a
 * token that works for an hour and one that renews it for 30 days. Each person connects their own
 * app, which works for them and never does more than they can, and anyone can end their connections.
 *
 * Apps register by sending their name and where to come back to (dynamic client registration). The
 * site never fetches anything from an address an app gives.
 */

/** How long each token and code works. */
export const accessMinutes = 60;
export const refreshDays = 30;
const codeMinutes = 10;
/** An app nobody allowed is forgotten after this long. */
const unusedClientHours = 24;
/** How many apps can register in an hour, all together, so registering can't fill the database. */
const registrationsPerHour = 30;

export const accessPrefix = "cfa_";
export const refreshPrefix = "cfr_";

export interface ConnectionClient {
  id: string;
  name: string;
  redirectUris: string[];
}

export interface Connection {
  id: string;
  /** What the app called itself. */
  name: string;
  /** Where it was sent back to, which is how to tell one app from another that took its name. */
  host: string;
  person: { id: string; name: string };
  createdAt: string;
  usedAt: string | null;
}

export interface Tokens {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
}

export interface Asked {
  client: ConnectionClient;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
  until: number;
}

interface Code {
  clientId: string;
  redirectUri: string;
  challenge: string;
  personId: string;
  until: number;
}

// Tokens are 256 random bits, so a plain hash is enough.
const hashOf = (token: string) => createHash("sha256").update(`cf-oauth:${token}`).digest("hex");
const token = (prefix: string) => `${prefix}${randomBytes(32).toString("base64url")}`;
const wrong = (reason: string) => new ContentFlurryError("CF-AUTH016", { reason });
const sameText = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Whether an app may be sent back to this address: one on the web with https, or one on the person's
 * own computer, as the standard allows for apps there.
 */
export function redirectProblem(uri: string): string | null {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return `“${uri}” isn't a web address`;
  }
  if (url.hash) return `“${uri}” can't have a # part`;
  if (url.username || url.password) return `“${uri}” can't have a name or password in it`;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol === "https:" || (url.protocol === "http:" && local)) return null;
  return `“${uri}” has to start with https://, or be on this computer`;
}

export class Connections {
  private readonly host: StaffHost;
  /** Codes waiting to be traded, by their hash. In memory: one works for ten minutes. */
  private readonly codes = new Map<string, Code>();
  /** What apps asked, waiting for the person, by id. */
  private readonly asks = new Map<string, Asked>();

  constructor(host: StaffHost) {
    this.host = host;
  }

  /** An app registers, with its name and where it can be sent back to. Anyone can, a few at a time. */
  register(input: { client_name?: unknown; redirect_uris?: unknown }): ConnectionClient {
    this.prune();
    const name = typeof input.client_name === "string" ? input.client_name : "";
    const plain = name
      .replace(/[\p{Cc}\p{Cf}]/gu, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
    const uris = Array.isArray(input.redirect_uris) ? input.redirect_uris : [];
    if (
      !uris.length ||
      uris.length > 5 ||
      !uris.every((u) => typeof u === "string" && u.length <= 500)
    )
      throw wrong("give one to five addresses to come back to, in redirect_uris");
    const problem = (uris as string[]).map(redirectProblem).find(Boolean);
    if (problem) throw wrong(problem);
    const hourAgo = new Date(this.ms() - 3_600_000).toISOString();
    if (
      this.signIn().oauthClients.find({ query: { createdAt: { $gt: hourAgo } } }).length >=
      registrationsPerHour
    )
      throw wrong("too many apps registered in the last hour. Try again later");
    const client = { id: randomUUID(), name: plain || "An AI app", redirectUris: uris as string[] };
    this.signIn().oauthClients.create({ ...client, createdAt: this.host.now(), usedAt: null });
    return client;
  }

  /**
   * An app sends someone here to let it in. What it asks is checked before they see anything, and kept
   * for ten minutes under an id: one that isn't registered, or would be sent somewhere it didn't
   * register, is never sent anywhere (RFC 9700).
   */
  ask(q: Readonly<Record<string, string | undefined>>, resource: string): string {
    this.prune();
    const client = this.client(q.client_id ?? "");
    if (!client || !q.redirect_uri || !client.redirectUris.includes(q.redirect_uri))
      throw wrong("this app isn't registered here with that address");
    if (q.response_type !== "code")
      throw wrong("the app has to ask for a code (response_type=code)");
    if (q.code_challenge_method !== "S256" || !/^[\w-]{43}$/.test(q.code_challenge ?? ""))
      throw wrong("the app has to send a code_challenge made with S256");
    if (q.resource && q.resource.replace(/\/$/, "") !== resource)
      throw wrong(`this site gives access to ${resource}, not ${q.resource}`);
    // Anyone can open the address, so how many wait is limited.
    if (this.asks.size >= 1000)
      throw wrong("too many are waiting to be let in. Try again in a few minutes");
    const id = randomUUID();
    this.asks.set(id, {
      client,
      redirectUri: q.redirect_uri,
      codeChallenge: q.code_challenge ?? "",
      state: q.state ?? null,
      until: this.ms() + codeMinutes * 60_000,
    });
    return id;
  }

  /** What an app asked, for the person to answer, or null when it ended. */
  asked(id: string): Asked | null {
    const one = this.asks.get(id);
    return one && one.until > this.ms() ? one : null;
  }

  /** Answer what an app asked: where to send the person back to, with a code or with no. Once. */
  answer(p: Principal, id: string, yes: boolean, issuer: string): string {
    const one = this.asked(id);
    if (!one) throw wrong("that was asked more than ten minutes ago. Connect again from the app");
    const code = yes
      ? this.allow(p, {
          clientId: one.client.id,
          redirectUri: one.redirectUri,
          codeChallenge: one.codeChallenge,
        })
      : null;
    this.asks.delete(id);
    const back = new URL(one.redirectUri);
    if (code) back.searchParams.set("code", code);
    else back.searchParams.set("error", "access_denied");
    if (one.state !== null) back.searchParams.set("state", one.state);
    back.searchParams.set("iss", issuer);
    return back.href;
  }

  /** The app that registered with this id, or null. */
  client(id: string): ConnectionClient | null {
    const row = this.signIn().oauthClients.get({ id });
    return row ? { id: row.id, name: row.name, redirectUris: row.redirectUris as string[] } : null;
  }

  /**
   * The person lets the app work for them. They confirmed it's them with a passkey just now, so a
   * page someone else opened in their browser can't do it. Returns the code to send the app back with.
   */
  allow(
    p: Principal,
    ask: { clientId: string; redirectUri: string; codeChallenge: string },
  ): string {
    this.host.allow(p, {
      can: "anyone",
      to: "let an AI app work for you",
      person: true,
      confirm: true,
    });
    const client = this.client(ask.clientId);
    if (!client?.redirectUris.includes(ask.redirectUri))
      throw wrong("this app isn't registered here with that address");
    if (!/^[\w-]{43}$/.test(ask.codeChallenge))
      throw wrong("the app has to send a code_challenge made with S256");
    const code = token("cfc_");
    this.codes.set(hashOf(code), {
      clientId: client.id,
      redirectUri: ask.redirectUri,
      challenge: ask.codeChallenge,
      personId: p.id,
      until: this.ms() + codeMinutes * 60_000,
    });
    this.host.audit(p, "connection.allow", client.id, `Let ${client.name} work for them`);
    return code;
  }

  /** The app trades its code for tokens. The code works once, with the verifier only the app knows. */
  trade(ask: { code: string; clientId: string; redirectUri: string; verifier: string }): Tokens {
    const key = hashOf(ask.code);
    const code = this.codes.get(key);
    this.codes.delete(key);
    const challenge = createHash("sha256").update(ask.verifier).digest("base64url");
    if (
      !code ||
      code.until < this.ms() ||
      code.clientId !== ask.clientId ||
      code.redirectUri !== ask.redirectUri ||
      !/^[\w.~-]{43,128}$/.test(ask.verifier) ||
      !sameText(challenge, code.challenge)
    )
      throw wrong("that code isn't right, was used already, or ended");
    if (stoppedPerson(this.host, code.personId))
      throw wrong("the person's access is paused or ended");
    const tokens = this.tokens();
    this.host.tx(() => {
      this.signIn().connections.create({
        id: randomUUID(),
        clientId: code.clientId,
        personId: code.personId,
        ...tokens.kept,
        oldRefreshHash: null,
        createdAt: this.host.now(),
        usedAt: null,
      });
      this.signIn().oauthClients.update(
        { id: code.clientId, usedAt: { $exists: false } },
        { usedAt: this.host.now() },
      );
    });
    return tokens.sent;
  }

  /**
   * New tokens for a refresh token. Each works once: one that was used before was copied, so the
   * connection ends, and whoever has either copy has to be let in again.
   */
  renew(ask: { refreshToken: string; clientId: string }): Tokens {
    const hash = hashOf(ask.refreshToken);
    const { connections } = this.signIn();
    const stolen = connections.get({ oldRefreshHash: hash });
    if (stolen) {
      connections.remove({ id: stolen.id });
      this.host.record({
        action: "connection.ended",
        principalId: stolen.personId,
        target: stolen.clientId,
        summary: "Ended an AI app's connection: an old refresh token was used again",
      });
      throw wrong("that refresh token was used already, so the connection ended");
    }
    const row = connections.get({ refreshHash: hash, clientId: ask.clientId });
    if (!row || row.refreshUntil <= this.host.now() || stoppedPerson(this.host, row.personId))
      throw wrong("that refresh token isn't right or has ended");
    const tokens = this.tokens();
    connections.update({ id: row.id }, { ...tokens.kept, oldRefreshHash: hash });
    return tokens.sent;
  }

  /** Who a token works for, as the agent `agentId` acting for them, or null. */
  who(accessToken: string, agentId: string): Principal | null {
    if (!accessToken.startsWith(accessPrefix)) return null;
    const { connections } = this.signIn();
    const row = connections.get({ accessHash: hashOf(accessToken) });
    if (!row || row.accessUntil <= this.host.now() || stoppedPerson(this.host, row.personId))
      return null;
    if (!row.usedAt || this.ms() - Date.parse(row.usedAt) > 5 * 60_000)
      connections.update({ id: row.id }, { usedAt: this.host.now() });
    const client = this.client(row.clientId);
    return this.host.principal({
      id: agentId,
      kind: "agent",
      name: client?.name ?? "An AI app",
      for: { id: row.personId },
    });
  }

  /** The connections `p` made, or everyone's for someone who looks after people. */
  find(p: Principal): Connection[] {
    this.host.allow(p, { can: "anyone", to: "see AI apps that work for you", person: true });
    // Their own, or everyone's when their roles open that.
    const rows = this.host.asPerson(p).content.connections.find({ sort: { createdAt: -1 } });
    return rows.map((r) => {
      const client = this.client(r.clientId);
      const person = this.host.db.principals.find({ id: r.personId }).only("name").first();
      return {
        id: r.id,
        name: client?.name ?? "An AI app",
        host: new URL(client?.redirectUris[0] ?? "https://unknown").host,
        person: { id: r.personId, name: person?.name ?? "" },
        createdAt: r.createdAt,
        usedAt: r.usedAt,
      };
    });
  }

  /** End a connection: its tokens stop working at once. */
  end(p: Principal, id: string): void {
    const { connections } = this.host.asPerson(p).content;
    const row = connections.get({ id });
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "connection", id });
    connections.remove({ id });
    this.host.audit(p, "connection.end", row.clientId, "Ended an AI app's connection");
  }

  /** Someone is gone, and so is every app that worked for them. */
  forget(personId: string): void {
    this.signIn().connections.remove({ personId });
  }

  /** Letting apps in and checking their tokens is part of signing in. */
  private signIn() {
    return this.host.asRole("sign-in").content;
  }

  private tokens() {
    const access = token(accessPrefix);
    const refresh = token(refreshPrefix);
    const now = this.ms();
    return {
      sent: {
        access_token: access,
        token_type: "Bearer" as const,
        expires_in: accessMinutes * 60,
        refresh_token: refresh,
      },
      kept: {
        accessHash: hashOf(access),
        accessUntil: new Date(now + accessMinutes * 60_000).toISOString(),
        refreshHash: hashOf(refresh),
        refreshUntil: new Date(now + refreshDays * 86_400_000).toISOString(),
      },
    };
  }

  /** Forget codes and apps that weren't used in time. */
  private prune(): void {
    const now = this.ms();
    for (const [key, code] of this.codes) if (code.until < now) this.codes.delete(key);
    for (const [id, one] of this.asks) if (one.until < now) this.asks.delete(id);
    const before = new Date(now - unusedClientHours * 3_600_000).toISOString();
    const { oauthClients, connections } = this.signIn();
    oauthClients.remove({ usedAt: { $exists: false }, createdAt: { $lt: before } });
    connections.remove({ refreshUntil: { $lt: this.host.now() } });
  }

  private ms(): number {
    return Date.parse(this.host.now());
  }
}
