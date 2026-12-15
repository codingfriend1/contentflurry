import { env } from "node:process";
import { createLogger, logCrashes } from "@contentflurry/core";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { startDesktop } from "./start.ts";

// Launched by the Claude desktop app (see manifest.json); stdin/stdout carry MCP.
logCrashes(createLogger());
await startDesktop(env, new StdioServerTransport());
