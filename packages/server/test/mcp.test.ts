import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, type NewApiKey, type Principal, readEnv } from "@contentflurry/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { beforeEach, describe, expect, it } from "vitest";
import { createSite, type Site } from "../src/index.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
let site: Site;
beforeEach(async () => {
  site = await createSite(
    fixture,
    readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-mcp-")) }),
    createLogger({ sink: () => {} }),
  );
  site.broker.principal(owner);
});

const key = (input: Partial<NewApiKey> = {}) =>
  site.broker.keys.create(owner, { name: "Cursor", roles: ["editor"], days: 30, ...input });

/** The official client, connected the way an agent does it. */
async function connect(token: string) {
  const client = new Client({ name: "test", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: async (url, init) => site.app.request(String(url), init as RequestInit),
  });
  await client.connect(transport as Transport);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text: string; mimeType?: string }[];
      isError?: boolean;
    };
    return { ...r, text: r.content.map((x) => x.text ?? "").join("\n") };
  };
  return { client, call };
}
const raw = (body: unknown, headers: Record<string, string> = {}, method = "POST") =>
  site.app.request("http://localhost/mcp", {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });

describe("the address AI agents connect to", () => {
  it("lets an agent with a key read and draft, under the name the owner gave it", async () => {
    const { client, call } = await connect(key());
    expect(client.getServerVersion()?.name).toBe("contentflurry");
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("content_create_draft");
    // A key can't reach the design, plugins or the admin, so it isn't offered them.
    for (const name of ["theme_propose", "plugin_propose", "open_admin", "media_add"])
      expect(names).not.toContain(name);

    const made = await call("content_create_draft", {
      type: "posts",
      fields: { title: "Hello", slug: "hello", body: "Some **bold** text" },
    });
    const { id, preview } = JSON.parse(made.text) as { id: string; preview: string };
    expect((await site.app.request(preview)).status).toBe(200);
    expect((await site.app.request("/blog/hello")).status).toBe(404);
    expect(site.broker.history(owner, id)[0]?.message).toBe("Drafted by Cursor");
    const refused = await call("content_publish", { id });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("CF-API002");
  });

  it("keeps a key away from settings, the design and what plugins keep", async () => {
    const { call } = await connect(key({ publish: true }));
    const info = JSON.parse((await call("site_info")).text) as { types: object };
    expect(Object.keys(info.types)).toContain("posts");
    expect(Object.keys(info.types)).not.toContain("site");
    expect((await call("content_list", { type: "site" })).isError).toBe(true);
    const doc = site.broker.createDraft(owner, "site", { title: "Mine" });
    expect((await call("content_get", { id: doc.id })).isError).toBe(true);
    expect(
      (await call("content_update_draft", { id: doc.id, baseVersionId: doc.versionId, fields: {} }))
        .isError,
    ).toBe(true);
  });

  it("shows pictures, and takes a description", async () => {
    const picture = site.broker.images.create(owner, {
      bytes: new Uint8Array(
        readFileSync(new URL("../../../examples/demo/images/garden-rows.webp", import.meta.url)),
      ),
      filename: "garden.webp",
    });
    const { call } = await connect(key());
    expect((await call("media_search", { withoutDescription: true })).text).toContain(picture.id);
    const seen = await call("media_view", { id: picture.id });
    expect(seen.content[0]).toMatchObject({ type: "image", mimeType: "image/webp" });
    await call("media_describe", { id: picture.id, description: "Rows of garlic" });
    expect(site.broker.images.get(owner, picture.id)?.alt).toBe("Rows of garlic");
    expect((await call("media_search", { withoutDescription: true })).text).toContain('"total": 0');
  });

  it("needs a key, and stops when it's ended", async () => {
    const hello = { jsonrpc: "2.0", id: 1, method: "ping" };
    expect((await raw(hello)).status).toBe(401);
    expect((await raw(hello, { Authorization: "Bearer cfk_wrong" })).status).toBe(401);
    const headers = { Authorization: `Bearer ${key()}` };
    expect(await (await raw(hello, headers)).json()).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    for (const k of site.broker.keys.find(owner)) site.broker.keys.end(owner, k.id);
    expect((await raw(hello, headers)).status).toBe(401);
  });

  it("answers what it can't do as MCP asks", async () => {
    const headers = { Authorization: `Bearer ${key()}` };
    const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
    expect((await raw("", headers, "GET")).status).toBe(405);
    expect((await raw("", headers, "DELETE")).status).toBe(405);
    expect(
      (await raw({ jsonrpc: "2.0", method: "notifications/initialized" }, headers)).status,
    ).toBe(202);
    expect((await raw("{", headers)).status).toBe(400);
    expect((await raw(ping, { ...headers, "MCP-Protocol-Version": "1999-01-01" })).status).toBe(
      400,
    );
    const error = async (body: unknown) =>
      ((await (await raw(body, headers)).json()) as { error: { code: number } }).error.code;
    expect(await error({ ...ping, method: "resources/list" })).toBe(-32601);
    expect(await error({ ...ping, method: "tools/call", params: { name: "nope" } })).toBe(-32602);
    // Many at once would get round the limit on requests.
    expect(await error([ping, ping])).toBe(-32600);
  });
});
