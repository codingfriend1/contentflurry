import { createHash } from "node:crypto";
import { AppConnections, type AskedByApp } from "@contentflurry/authentication";
import type { Principal } from "../../access/principal.ts";
import { askedEachTime } from "../../collections/asking.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { stoppedPerson } from "./checks.ts";
import type { StaffHost } from "./host.ts";

/** What an app's token starts with, which tells it from an outside tool's key. */
export const accessPrefix = "cfa_";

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

/**
 * AI apps that work for someone, connected the standard way (OAuth 2.1, D-252). The library does what
 * the standard says. Here is what this site adds: who may let an app in, which needs a passkey, what
 * goes in the activity log, and that an app works as Claude, for the person, so it never does more
 * than they can.
 */
export class Connections {
  readonly #host: StaffHost;
  readonly #apps: AppConnections;

  constructor(host: StaffHost) {
    this.#host = host;
    // Letting apps in and checking their tokens is part of signing in.
    const signIn = () => host.asRole("sign-in").content;
    this.#apps = new AppConnections({
      apps: askedEachTime(() => signIn().oauthClients),
      connections: askedEachTime(() => signIn().connections),
      now: () => host.now(),
      prefixes: { access: accessPrefix, refresh: "cfr_", code: "cfc_" },
      // Tokens are 256 random bits, so a plain hash is enough.
      hash: (token) => createHash("sha256").update(`cf-oauth:${token}`).digest("hex"),
      mayGetIn: (personId) => !stoppedPerson(host, personId),
      together: (work) => host.tx(work),
      copied: ({ personId, clientId }) =>
        host.record({
          action: "connection.ended",
          principalId: personId,
          target: clientId,
          summary: "Ended an AI app's connection: an old refresh token was used again",
        }),
      refuse: (reason) => new ContentFlurryError("CF-AUTH016", { reason }),
    });
  }

  // ---------- for the app ----------

  register: AppConnections["register"] = (input) => this.#apps.register(input);
  client: AppConnections["app"] = (id) => this.#apps.app(id);
  ask: AppConnections["ask"] = (query, resource) => this.#apps.ask(query, resource);
  trade: AppConnections["trade"] = (ask) => this.#apps.trade(ask);
  renew: AppConnections["renew"] = (ask) => this.#apps.renew(ask);

  /** Who a token works for, as the agent `agentId` acting for them, or null. */
  who(accessToken: string, agentId: string): Principal | null {
    const found = this.#apps.who(accessToken);
    return (
      found &&
      this.#host.principal({
        id: agentId,
        kind: "agent",
        name: found.app?.name ?? "An AI app",
        for: { id: found.personId },
      })
    );
  }

  // ---------- for the person ----------

  /** What an app asked, for the person to answer, or null when it ended. */
  asked(id: string): AskedByApp | null {
    return this.#apps.asked(id);
  }

  /** Answer what an app asked: where to send the person back to, with a code or with no. Once. */
  answer(p: Principal, id: string, yes: boolean, issuer: string): string {
    const asked = this.asked(id);
    const code =
      asked && yes
        ? this.allow(p, {
            clientId: asked.client.id,
            redirectUri: asked.redirectUri,
            codeChallenge: asked.codeChallenge,
          })
        : null;
    return this.#apps.answer(id, code, issuer);
  }

  /**
   * The person lets the app work for them. They confirmed it's them with a passkey just now, so a
   * page someone else opened in their browser can't do it. Returns the code to send the app back with.
   */
  allow(p: Principal, ask: Parameters<AppConnections["allow"]>[1]): string {
    this.#host.allow(p, "let an AI app work for you");
    const code = this.#apps.allow(p.id, ask);
    const name = this.client(ask.clientId)?.name ?? "an AI app";
    this.#host.audit(p, "connection.allow", ask.clientId, `Let ${name} work for them`);
    return code;
  }

  /** The connections `p` made, or everyone's for someone who looks after people. */
  find(p: Principal): Connection[] {
    this.#host.allow(p, "see AI apps that work for you");
    // Their own, or everyone's when their roles open that.
    const rows = this.#host.asPerson(p).content.connections.find({ sort: { createdAt: -1 } });
    return rows.map((r) => {
      const client = this.client(r.clientId);
      const person = this.#host.db.principals.find({ id: r.personId }).only("name").first();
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
    const { connections } = this.#host.asPerson(p).content;
    const row = connections.get({ id });
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "connection", id });
    connections.remove({ id });
    this.#host.audit(p, "connection.end", row.clientId, "Ended an AI app's connection");
  }

  /** Someone is gone, and so is every app that worked for them. */
  forget(personId: string): void {
    this.#apps.forget(personId);
  }
}
