import { type McpContext, siteTools } from "@contentflurry/mcp";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/** The site's tools for the Claude desktop app, which talks to this program directly. */
export function createMcpServer(ctx: McpContext): McpServer {
  const { instructions, tools } = siteTools(ctx);
  const server = new McpServer({ name: "contentflurry", version: "0.0.0" }, { instructions });
  for (const { name, description, shape, annotations, run } of tools)
    server.registerTool(name, { description, inputSchema: shape, annotations }, run as never);
  return server;
}
