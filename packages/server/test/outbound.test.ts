import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it } from "vitest";
import { sendOutside } from "../src/outbound.ts";

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});
async function listen(answer: RequestListener): Promise<string> {
  server = createServer(answer);
  await new Promise<void>((done) => server?.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}
const get = { method: "GET", headers: {} };
const anywhere = { allowed: () => true, maxBytes: 100 };

it("reads an answer, and doesn't follow a redirect", async () => {
  const url = await listen((_, res) => res.writeHead(302, { location: "/other" }).end("moved"));
  expect(await sendOutside(url, get, anywhere)).toMatchObject({
    status: 302,
    headers: { location: "/other" },
    body: "moved",
  });
});

it("gives up on an answer that's too large, too slow or never ends", async () => {
  const url = await listen((req, res) => {
    res.write("x".repeat(req.method === "GET" ? 200 : 10));
  });
  expect(await sendOutside(url, get, anywhere)).toEqual({ problem: "Its answer is too large" });
  expect(
    await sendOutside(url, { ...get, method: "POST" }, { ...anywhere, timeoutMs: 100 }),
  ).toEqual({ problem: "It didn't answer within 1 seconds" });
});

it("never reaches this computer", async () => {
  let asked = 0;
  const url = await listen((_, res) => {
    asked++;
    res.end();
  });
  for (const to of [url, url.replace("127.0.0.1", "localhost")])
    expect(await sendOutside(to, get, { maxBytes: 100 })).toEqual({
      problem: "The address leads to this computer or a private network",
    });
  expect(asked).toBe(0);
});
