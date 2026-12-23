import { createHash } from "node:crypto";
import { beforeEach, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const agentId = "agent:claude-desktop";
const back = "https://claude.example/callback";
const verifier = "v".repeat(50);
const challenge = createHash("sha256").update(verifier).digest("base64url");
const code = (c: string) => expect.objectContaining({ code: c });

let broker: Broker;
let clock: Date;
const confirmed = () => ({ ...broker.principal(owner), confirmed: true });
const later = (minutes: number) => {
  clock = new Date(clock.getTime() + minutes * 60_000);
};

beforeEach(() => {
  clock = new Date("2026-01-01T00:00:00Z");
  broker = new Broker({ db: openDatabase(":memory:"), clock: () => clock });
  broker.principal(owner);
});

const connect = () => {
  const app = broker.connections.register({ client_name: "Claude", redirect_uris: [back] });
  const c = broker.connections.allow(confirmed(), {
    clientId: app.id,
    redirectUri: back,
    codeChallenge: challenge,
  });
  return {
    app,
    tokens: broker.connections.trade({ code: c, clientId: app.id, redirectUri: back, verifier }),
  };
};

it("lets an app work for the person who allowed it, as Claude, for an hour at a time", () => {
  const { app, tokens } = connect();
  expect(broker.connections.who(tokens.access_token, agentId)).toMatchObject({
    id: agentId,
    kind: "agent",
    name: "Claude",
    for: { id: owner.id },
  });
  expect(broker.connections.who("cfa_made-up", agentId)).toBeNull();
  later(61);
  expect(broker.connections.who(tokens.access_token, agentId)).toBeNull();
  // Another app can't use its refresh token.
  const other = broker.connections.register({ client_name: "Other", redirect_uris: [back] });
  expect(() =>
    broker.connections.renew({ refreshToken: tokens.refresh_token, clientId: other.id }),
  ).toThrow(code("CF-AUTH016"));
  const next = broker.connections.renew({ refreshToken: tokens.refresh_token, clientId: app.id });
  expect(broker.connections.who(next.access_token, agentId)).not.toBeNull();
  // A refresh token works once. Sent again, it was copied, so the connection ends.
  expect(() =>
    broker.connections.renew({ refreshToken: tokens.refresh_token, clientId: app.id }),
  ).toThrow(/used already/);
  expect(broker.connections.who(next.access_token, agentId)).toBeNull();
});

it("gives a code only to someone who just confirmed with a passkey, once, with the right verifier", () => {
  const app = broker.connections.register({ client_name: "Claude", redirect_uris: [back] });
  const ask = { clientId: app.id, redirectUri: back, codeChallenge: challenge };
  expect(() =>
    broker.connections.allow({ ...broker.principal(owner), confirmed: false }, ask),
  ).toThrow(code("CF-AUTH008"));
  expect(() =>
    broker.connections.allow(confirmed(), { ...ask, redirectUri: "https://evil.example/" }),
  ).toThrow(/isn't registered/);
  expect(() => broker.connections.allow(confirmed(), { ...ask, codeChallenge: "plain" })).toThrow(
    /S256/,
  );
  const trade = (c: string, more: Partial<{ verifier: string; redirectUri: string }> = {}) =>
    broker.connections.trade({ code: c, clientId: app.id, redirectUri: back, verifier, ...more });
  const one = broker.connections.allow(confirmed(), ask);
  expect(() => trade(one, { verifier: "w".repeat(50) })).toThrow(code("CF-AUTH016"));
  // A wrong try uses it up.
  expect(() => trade(one)).toThrow(code("CF-AUTH016"));
  const two = broker.connections.allow(confirmed(), ask);
  later(11);
  expect(() => trade(two)).toThrow(code("CF-AUTH016"));
  const claude = broker.principal({
    id: agentId,
    kind: "agent",
    name: "Claude",
    for: { id: owner.id },
  });
  expect(() => broker.connections.allow(claude, ask)).toThrow();
});

it("registers only addresses that are safe to come back to, a few an hour", () => {
  const register = (uris: unknown) => () =>
    broker.connections.register({ client_name: "X", redirect_uris: uris });
  expect(register(["http://example.com/cb"])).toThrow(/https/);
  expect(register(["https://user:pw@example.com/cb"])).toThrow(/password/);
  expect(register(["https://example.com/cb#x"])).toThrow(/#/);
  expect(register([])).toThrow(/one to five/);
  expect(register(["http://localhost:3000/cb"])).not.toThrow();
  for (let i = 1; i < 30; i++) register([back])();
  expect(register([back])).toThrow(/too many/);
  // One nobody let in goes after a day.
  later(25 * 60);
  expect(register([back])).not.toThrow();
});

it("lists and ends connections: your own, or anyone's for who looks after people", () => {
  const { tokens } = connect();
  const [one] = broker.connections.find(owner);
  expect(one).toMatchObject({ name: "Claude", host: "claude.example", person: { id: owner.id } });
  broker.connections.end(owner, one?.id ?? "");
  expect(broker.connections.who(tokens.access_token, agentId)).toBeNull();
  expect(broker.connections.find(owner)).toEqual([]);
});
