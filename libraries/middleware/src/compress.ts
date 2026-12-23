import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import type { MiddlewareHandler } from "hono";

/** Smaller than this, compressing saves less than it costs. */
const least = 1024;
const text =
  /^(text\/(?!event-stream)|application\/(json|javascript|xml|manifest\+json|rss\+xml|atom\+xml)|image\/svg)/;

/**
 * Pages, styles and scripts go out compressed, when the browser can take it, as hosts in front of a
 * site often do. Only answers to someone who sent nothing that says who they are: compressing a secret
 * beside words a visitor chose can give the secret away, a little at a time (the BREACH attack).
 */
export function compressAnswers(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    const wants = c.req.header("accept-encoding") ?? "";
    const way = /\bbr\b/.test(wants) ? "br" : /\bgzip\b/.test(wants) ? "gzip" : null;
    const res = c.res;
    if (
      !way ||
      c.req.method !== "GET" ||
      c.req.header("cookie") ||
      c.req.header("authorization") ||
      res.status !== 200 ||
      res.headers.has("content-encoding") ||
      res.headers.has("set-cookie") ||
      res.headers.get("cache-control")?.includes("no-transform") ||
      !text.test(res.headers.get("content-type") ?? "")
    )
      return;
    const body = Buffer.from(await res.clone().arrayBuffer());
    if (body.length < least) return;
    const packed =
      way === "br"
        ? brotliCompressSync(body, {
            params: {
              [constants.BROTLI_PARAM_QUALITY]: 4,
              [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
            },
          })
        : gzipSync(body, { level: 6 });
    const headers = new Headers(res.headers);
    headers.set("Content-Encoding", way);
    headers.set("Content-Length", String(packed.length));
    headers.append("Vary", "Accept-Encoding");
    // The same page packed is other bytes, so its fingerprint can only say it's the same page.
    const tag = headers.get("etag");
    if (tag && !tag.startsWith("W/")) headers.set("ETag", `W/${tag}`);
    // Hono would put back the old answer's headers over these.
    c.res = undefined as unknown as Response;
    c.res = new Response(packed, { status: res.status, headers });
  };
}
