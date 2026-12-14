import { env } from "node:process";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { startDesktop } from "./start.ts";

// Launched by the Claude desktop app (see manifest.json); stdin/stdout carry MCP.
await startDesktop(env, new StdioServerTransport());
