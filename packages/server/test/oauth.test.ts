import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, type Principal, readEnv } from "@contentflurry/core";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  OAuthClientInformationMixed,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { beforeEach, expect, it } from "vitest";
import { createSite, type Site } from "../src/index.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const back = "https://claude.example/api/mcp/auth_callback";
let site: Site;
beforeEach(async () => {
  site = await createSite(
    fixture,
    readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-oauth-")) }),
    createLogger({ sink: () => {} }),
  );
  site.broker.principal(owner);
});
const request = (url: string, init?: RequestInit) => site.app.request(url, init);

/** An app the way the official MCP client does it, with the person letting it in. */
function app() {
  let client: OAuthClientInformationMixed | undefined;
  let tokens: OAuthTokens | undefined;
  let verifier = "";
  let code = "";
  const provider: OAuthClientProvider = {
    redirectUrl: back,
    clientMetadata: { client_name: "Claude", redirect_uris: [back] },
    clientInformation: () => client,
    saveClientInformation: (c) => {
      client = c;
    },
    tokens: () => tokens,
    saveTokens: (t) => {
      tokens = t;
    },
    saveCodeVerifier: (v) => {
      verifier = v;
    },
    codeVerifier: () => verifier,
    // The browser opens the site, which goes on to the admin, where the owner allows it.
    redirectToAuthorization: async (url) => {
      const page = await request(url.href);
      expect(page.status).toBe(200);
      const ask = /ask=([\w-]+)/.exec(page.headers.get("refresh") ?? "")?.[1] ?? "";
      const to = site.broker.connections.answer(
        { ...site.broker.principal(owner), confirmed: true },
        ask,
        true,
        "http://localhost",
      );
      const answer = new URL(to);
      expect(answer.origin + answer.pathname).toBe(back);
      expect(answer.searchParams.get("iss")).toBe("http://localhost");
      code = answer.searchParams.get("code") ?? "";
    },
  };
  const transport = () =>
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      authProvider: provider,
      fetch: async (url, init) => request(String(url), init as RequestInit),
    });
  return {
    tokens: () => tokens,
    async connect() {
      const first = transport();
      await expect(
        new Client({ name: "t", version: "1" }).connect(first as Transport),
      ).rejects.toThrow(UnauthorizedError);
      await first.finishAuth(code);
      const mcp = new Client({ name: "t", version: "1" });
      await mcp.connect(transport() as Transport);
      return mcp;
    },
  };
}

it("lets Claude on the web connect: it finds where, registers, and the owner lets it in", async () => {
  const a = app();
  const mcp = await a.connect();
  const tools = (await mcp.listTools()).tools.map((t) => t.name);
  expect(tools).toContain("content_find");
  // It works as Claude for the owner, so ending it on their account stops it.
  const [one] = site.broker.connections.find(owner);
  expect(one).toMatchObject({ name: "Claude", host: "claude.example" });
  site.broker.connections.end(owner, one?.id ?? "");
  const after = await request("http://localhost/mcp", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${a.tokens()?.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  expect(after.status).toBe(401);
});

it("says where to connect, and a token works only for AI agents", async () => {
  const none = await request("http://localhost/mcp", { method: "POST", body: "{}" });
  expect(none.headers.get("www-authenticate")).toBe(
    'Bearer resource_metadata="http://localhost/.well-known/oauth-protected-resource/mcp"',
  );
  const meta = await (
    await request("http://localhost/.well-known/oauth-protected-resource/mcp")
  ).json();
  expect(meta).toMatchObject({
    resource: "http://localhost/mcp",
    authorization_servers: ["http://localhost"],
  });
  const a = app();
  await a.connect();
  const api = await request("http://localhost/api/v1/types", {
    headers: { Authorization: `Bearer ${a.tokens()?.access_token}` },
  });
  expect(api.status).toBe(401);
});

it("never sends anyone to an address the app didn't register, and refuses a code without PKCE", async () => {
  const reg = await request("http://localhost/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "X", redirect_uris: ["http://evil.example/cb"] }),
  });
  expect(reg.status).toBe(400);
  expect(await reg.json()).toMatchObject({ error: "invalid_redirect_uri" });
  const good = (await (
    await request("http://localhost/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: "X", redirect_uris: [back] }),
    })
  ).json()) as { client_id: string };
  const ask = (q: Record<string, string>) =>
    request(
      `http://localhost/oauth/authorize?${new URLSearchParams({ client_id: good.client_id, response_type: "code", ...q })}`,
    );
  const elsewhere = await ask({
    redirect_uri: "https://evil.example/cb",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
  });
  expect(elsewhere.status).toBe(400);
  expect(elsewhere.headers.get("location")).toBeNull();
  expect(
    (
      await ask({
        redirect_uri: back,
        code_challenge: "a".repeat(43),
        code_challenge_method: "plain",
      })
    ).status,
  ).toBe(400);
  const token = await request("http://localhost/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: "cfc_made-up",
      client_id: good.client_id,
      redirect_uri: back,
      code_verifier: "v".repeat(50),
    }),
  });
  expect(token.status).toBe(400);
  expect(await token.json()).toMatchObject({ error: "invalid_grant" });
});
