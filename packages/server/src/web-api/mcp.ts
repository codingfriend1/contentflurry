import type { Broker, Logger } from "@contentflurry/core";
import { problemFor } from "@contentflurry/errors";
import { answerMcp, mcpVersions, siteTools } from "@contentflurry/mcp";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { sendProblem } from "../middleware/errors.ts";
import { apiLimits, type KeyEnv, type KeyGate } from "./api.ts";

/**
 * The address AI agents connect to, at /mcp. It takes the same keys as the web API, so an agent can
 * do what its key's roles allow and no more. Every message is a request of its own: the limits count
 * each one, and a key that ends stops working at once.
 */
export function agentAddress(options: {
  broker: Broker;
  gate: KeyGate;
  secret: string;
  siteUrl: (c: Context) => string;
  version: string | undefined;
  log: Logger;
  blocks?: () => readonly { name: string }[];
}): Hono<KeyEnv> {
  const { broker, gate, secret, log } = options;
  const app = new Hono<KeyEnv>();
  app.use(gate);
  app.use(
    bodyLimit({ maxSize: apiLimits.bodyBytes, onError: (c) => sendProblem(c, problemFor(413)) }),
  );
  app.post("/", async (c) => {
    const spoken = c.req.header("mcp-protocol-version");
    if (spoken && !mcpVersions.some((v) => v === spoken))
      return sendProblem(
        c,
        problemFor(400, `This site speaks MCP ${mcpVersions.join(", ")}, not ${spoken}.`),
      );
    let message: unknown;
    try {
      message = await c.req.json();
    } catch {
      return c.json(
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "That isn't valid JSON." } },
        400,
      );
    }
    const site = siteTools({
      broker,
      secret,
      log,
      agent: c.var.key,
      ...(options.blocks ? { blocks: options.blocks } : {}),
      siteUrl: options.siteUrl(c),
    });
    const answer = await answerMcp(site, options.version ?? "0.0.0", message);
    return answer ? c.json(answer) : c.body(null, 202);
  });
  // Nothing is sent by itself and nothing is remembered, so there's nothing to listen to or to end.
  app.all("/", (c) => {
    const answer = sendProblem(c, problemFor(405, "AI agents send their messages here with POST."));
    answer.headers.set("Allow", "POST");
    return answer;
  });
  return app;
}
