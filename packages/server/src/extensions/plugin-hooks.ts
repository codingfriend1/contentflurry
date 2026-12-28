import { problemFor } from "@contentflurry/errors";
import { Limit } from "@contentflurry/limits";
import type { PluginHost } from "@contentflurry/plugins";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { sendProblem } from "../middleware/errors.ts";

/** More than any payment or booking service sends in one message. */
const hookBytes = 512 * 1024;

/**
 * Where outside services tell a plugin something, such as that a payment went through (D-206), at
 * `/_hook/<plugin>/<hook>`. A service that signs has its signature checked before the plugin hears of
 * the message. A service that doesn't is passed on as unsigned, for the plugin to check with it.
 *
 * A service sends again when the answer isn't a success, so a plugin that fails answers 500.
 */
export function pluginHooks(plugins: PluginHost): Hono {
  const app = new Hono();
  const heard = new Limit({ most: 120 });
  app.post(
    "/_hook/:plugin/:hook",
    bodyLimit({ maxSize: hookBytes, onError: (c) => sendProblem(c, problemFor(413)) }),
    async (c) => {
      const name = c.req.param("plugin");
      const hook = c.req.param("hook");
      const it = plugins.hooks.get(name, hook);
      if (!it || !plugins.isActive(name)) return c.notFound();
      const body = await c.req.text();
      // Checked before it's counted, so forged messages can't use up the room for real ones.
      const signed = plugins.hooks.signed(name, hook, body, (h) => c.req.header(h));
      if (signed === false)
        return c.json({ problem: "The signature is missing or doesn't match." }, 401);
      if (heard.full(name)) return sendProblem(c, problemFor(429));
      heard.add(name);
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(c.req.header()))
        if (!/^(cookie|authorization)$/i.test(k)) headers[k.toLowerCase()] = v.slice(0, 2000);
      try {
        const answer = (await plugins.call(
          name,
          it.run,
          { req: { body, headers, signed: signed === true } },
          { visitor: true },
        )) as { status?: unknown } | null;
        const status = Number(answer?.status ?? 200);
        return c.json(
          { received: true },
          // A failure the plugin chose, or else a success.
          (Number.isInteger(status) && status >= 400 && status <= 599 ? status : 200) as 200,
        );
      } catch {
        return c.json({ problem: "The plugin couldn't take it. Send it again later." }, 500);
      }
    },
  );
  return app;
}
