import { redirectProblem } from "@contentflurry/authentication";
import { type Broker, isContentFlurryError } from "@contentflurry/core";
import { Limit } from "@contentflurry/limits";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { visitorOf } from "../middleware/visitors.ts";
import { isSecure } from "./api.ts";

/** Where an app sends someone to let it in: a page of the admin, which needs them signed in. */
const connectPage = "/admin/connect";

/**
 * How AI apps connect with OAuth 2.1 (D-252), at the addresses the standards name: what the site
 * offers, registering, letting someone in, and trading a code for tokens. The person answers on the
 * admin's connect page; everything else is for the app, so it answers in JSON the way OAuth does.
 */
export function oauthAddresses(options: {
  broker: Broker;
  origin: (c: Context) => string;
  publicUrl: string | undefined;
}): Hono {
  const { broker, origin, publicUrl } = options;
  const app = new Hono();
  // Codes and tokens only travel over https, as keys do.
  app.use("/oauth/*", async (c, next) => {
    if (!isSecure(c, publicUrl))
      return c.json({ error: "invalid_request", error_description: "Connect over https." }, 400);
    await next();
  });
  // Registering and trading are open to anyone, so one address gets a few tries a minute.
  const tries = new Limit({ most: 30 });
  const limited = (c: Context) => {
    const ip = visitorOf(c);
    if (tries.full(ip)) return true;
    tries.add(ip);
    return false;
  };
  const resource = (c: Context) => `${origin(c)}/mcp`;
  const oops = (c: Context, error: string, description: string, status: 400 | 401 | 429 = 400) =>
    c.json({ error, error_description: description }, status, { "Cache-Control": "no-store" });

  const protectedResource = (c: Context) =>
    c.json({
      resource: resource(c),
      authorization_servers: [origin(c)],
      bearer_methods_supported: ["header"],
      resource_name: "This site's tools for AI agents",
    });
  app.get("/.well-known/oauth-protected-resource", protectedResource);
  app.get("/.well-known/oauth-protected-resource/mcp", protectedResource);

  app.get("/.well-known/oauth-authorization-server", (c) =>
    c.json({
      issuer: origin(c),
      authorization_endpoint: `${origin(c)}/oauth/authorize`,
      token_endpoint: `${origin(c)}/oauth/token`,
      registration_endpoint: `${origin(c)}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      authorization_response_iss_parameter_supported: true,
    }),
  );

  const small = bodyLimit({
    maxSize: 16 * 1024,
    onError: (c) => oops(c, "invalid_request", "Too big."),
  });

  app.post("/oauth/register", small, async (c) => {
    if (limited(c)) return oops(c, "invalid_request", "Too many tries. Wait a minute.", 429);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return oops(c, "invalid_client_metadata", "Send the app's details as JSON.");
    }
    try {
      const client = broker.connections.register(
        typeof body === "object" && body !== null ? body : {},
      );
      return c.json(
        {
          client_id: client.id,
          client_name: client.name,
          redirect_uris: client.redirectUris,
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
        },
        201,
        { "Cache-Control": "no-store" },
      );
    } catch (err) {
      if (!isContentFlurryError(err, "CF-AUTH016")) throw err;
      const uris = (body as { redirect_uris?: unknown } | null)?.redirect_uris;
      const badUri =
        Array.isArray(uris) && uris.some((u) => typeof u === "string" && redirectProblem(u));
      return oops(c, badUri ? "invalid_redirect_uri" : "invalid_client_metadata", err.message);
    }
  });

  // What the app asks is checked here, before the person sees anything, then they answer in the admin.
  // The page goes on to the admin by itself rather than by a redirect: arriving from the app's site,
  // the browser wouldn't send the admin's cookie, which only goes with this site's own requests.
  app.get("/oauth/authorize", (c) => {
    const id = broker.connections.ask(c.req.query(), resource(c));
    const next = `${connectPage}?ask=${encodeURIComponent(id)}`;
    return c.html(
      `<!doctype html><meta charset="utf-8"><title>Connecting</title><p><a href="${next}">Continue</a></p>`,
      200,
      { Refresh: `0; url=${next}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    );
  });

  app.post("/oauth/token", small, async (c) => {
    if (limited(c)) return oops(c, "invalid_request", "Too many tries. Wait a minute.", 429);
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const field = (name: string) => (typeof form[name] === "string" ? (form[name] as string) : "");
    const clientId = field("client_id");
    if (!broker.connections.client(clientId))
      return oops(c, "invalid_client", "This app isn't registered here.", 401);
    if (field("resource") && field("resource").replace(/\/$/, "") !== resource(c))
      return oops(c, "invalid_target", `This site gives access to ${resource(c)}.`);
    try {
      const tokens =
        field("grant_type") === "authorization_code"
          ? broker.connections.trade({
              code: field("code"),
              clientId,
              redirectUri: field("redirect_uri"),
              verifier: field("code_verifier"),
            })
          : field("grant_type") === "refresh_token"
            ? broker.connections.renew({ refreshToken: field("refresh_token"), clientId })
            : null;
      if (!tokens)
        return oops(c, "unsupported_grant_type", "Use authorization_code or refresh_token.");
      return c.json(tokens, 200, { "Cache-Control": "no-store", Pragma: "no-cache" });
    } catch (err) {
      if (!isContentFlurryError(err, "CF-AUTH016")) throw err;
      return oops(c, "invalid_grant", err.message);
    }
  });

  return app;
}
