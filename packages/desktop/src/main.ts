import { env } from "node:process";
import { createLogger, logCrashes } from "@contentflurry/core";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { startDesktop } from "./start.ts";

// Launched by the Claude desktop app (see manifest.json); stdin/stdout carry MCP.
logCrashes(createLogger());
await startDesktop(env, new StdioServerTransport());
// Claude is gone when it closes stdin. Without this, the site would go on running unseen and keep its port.
process.stdin.once("close", () => process.exit(0));
