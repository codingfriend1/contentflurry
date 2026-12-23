import { createHash } from "node:crypto";
import { Broker, openDatabase } from "@contentflurry/core";
import { Hono } from "hono";
import { beforeEach, expect, it } from "vitest";
import { createLoginLink, mountAdmin, ownerPrincipal } from "../src/index.ts";

let broker: Broker;
let app: Hono;
let session: string;
let time: number;
const back = "https://claude.example/callback";
const verifier = "v".repeat(50);
let clientId = "";

beforeEach(async () => {
  time = Date.now();
  broker = new Broker({ clock: () => new Date(time), db: openDatabase(":memory:") });
  app = new Hono();
  mountAdmin(app, { broker, secret: "s", agentId: "agent:claude-desktop" });
  const link = new URL(createLoginLink("s", "http://localhost"));
  session =
    (await app.request(link.pathname + link.search)).headers.get("set-cookie")?.split(";")[0] ?? "";
});

const asked = () => {
  const client = broker.connections.register({ client_name: "Claude", redirect_uris: [back] });
  clientId = client.id;
  return broker.connections.ask(
    {
      client_id: client.id,
      redirect_uri: back,
      response_type: "code",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state: "xyz",
    },
    "http://localhost/mcp",
  );
};
const open = (ask: string) =>
  app.request(`/admin/connect?ask=${ask}`, { headers: { cookie: session } });
const answer = async (ask: string, allow: string) => {
  const form = await (await open(ask)).text();
  const csrf = /name="_csrf" value="([^"]+)"/.exec(form)?.[1] ?? "";
  return app.request("/admin/connect", {
    method: "POST",
    body: new URLSearchParams({ _csrf: csrf, ask, allow }),
    headers: {
      cookie: session,
      "content-type": "application/x-www-form-urlencoded",
      origin: "http://localhost",
      host: "localhost",
    },
  });
};

it("asks the person, then sends the app back with a code it can trade", async () => {
  const ask = asked();
  const page = await (await open(ask)).text();
  expect(page).toContain("Let Claude work on this site for you?");
  expect(page).toContain("claude.example");
  const res = await answer(ask, "yes");
  const to = new URL(/url=(.+)$/.exec(res.headers.get("refresh") ?? "")?.[1] ?? "");
  expect(to.searchParams.get("state")).toBe("xyz");
  const tokens = broker.connections.trade({
    code: to.searchParams.get("code") ?? "",
    clientId,
    redirectUri: back,
    verifier,
  });
  expect(broker.connections.who(tokens.access_token, "agent:claude-desktop")).toMatchObject({
    for: { id: ownerPrincipal.id },
  });
  // Asked once, answered once.
  expect((await open(ask)).status).toBe(410);
});

it("sends the app back with a no, and asks for a passkey when the sign-in is old", async () => {
  const no = new URL(
    /url=(.+)$/.exec((await answer(asked(), "no")).headers.get("refresh") ?? "")?.[1] ?? "",
  );
  expect(no.searchParams.get("error")).toBe("access_denied");
  time += 60 * 60_000;
  const res = await answer(asked(), "yes");
  expect(res.status).toBe(403);
  expect(await res.text()).toContain("Confirm it's you");
});
