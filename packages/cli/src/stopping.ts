import type { serve } from "@hono/node-server";

/** How long open requests and jobs get when the server stops. Docker stops a program after 10 seconds. */
export const stopMs = 8_000;

/** Takes no new requests and waits for the open ones, for this long at most. Then they're cut off. */
export async function stopServing(
  server: ReturnType<typeof serve>,
  limitMs = stopMs,
): Promise<void> {
  const http = "closeIdleConnections" in server ? server : null;
  // A browser keeps its connection for a next request, and that one belongs to the next server.
  const idle = setInterval(() => http?.closeIdleConnections(), 100);
  const late = setTimeout(() => http?.closeAllConnections(), limitMs);
  await new Promise<void>((closed) => server.close(() => closed()));
  clearInterval(idle);
  clearTimeout(late);
}
