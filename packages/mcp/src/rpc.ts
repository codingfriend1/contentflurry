import { z } from "zod";
import type { siteTools } from "./tools.ts";

/**
 * The part of MCP a website needs, for agents that connect over the web: say hello, list the tools,
 * use one. Each message is answered by itself and nothing is remembered between them, so a restart
 * or a second server changes nothing. The official package does this too, but brings a web server
 * and about ninety other packages with it (D-126).
 */
export const mcpVersions = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;

const message = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});

type Answer = { jsonrpc: "2.0"; id: string | number | null } & (
  | { result: unknown }
  | { error: { code: number; message: string } }
);

/** The answer to one message, or null for one that doesn't want any. */
export async function answerMcp(
  site: ReturnType<typeof siteTools>,
  version: string,
  input: unknown,
): Promise<Answer | null> {
  const read = message.safeParse(input);
  const wrong = (id: string | number | null, code: number, text: string): Answer => ({
    jsonrpc: "2.0",
    id,
    error: { code, message: text },
  });
  if (!read.success) return wrong(null, -32600, "That isn't an MCP message.");
  const { id, method, params = {} } = read.data;
  // A notice, or an answer to something. Nothing here waits for either.
  if (id === undefined || method === undefined) return null;
  const right = (result: unknown): Answer => ({ jsonrpc: "2.0", id, result });
  switch (method) {
    case "initialize":
      return right({
        protocolVersion: mcpVersions.find((v) => v === params.protocolVersion) ?? mcpVersions[0],
        capabilities: { tools: {} },
        serverInfo: { name: "contentflurry", title: "ContentFlurry", version },
        instructions: site.instructions,
      });
    case "ping":
      return right({});
    case "tools/list":
      return right({
        tools: site.tools.map(({ name, description, shape, annotations }) => ({
          name,
          description,
          inputSchema: z.toJSONSchema(z.object(shape), { io: "input" }),
          annotations,
        })),
      });
    case "tools/call": {
      const tool = site.tools.find((t) => t.name === params.name);
      if (!tool) return wrong(id, -32602, `There's no tool called ${String(params.name)}.`);
      return right(await tool.run(params.arguments));
    }
    default:
      return wrong(id, -32601, `This site doesn't do ${method}.`);
  }
}
