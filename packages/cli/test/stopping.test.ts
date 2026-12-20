import { type AddressInfo, connect } from "node:net";
import { serve } from "@hono/node-server";
import { expect, it } from "vitest";
import { stopServing } from "../src/stopping.ts";

const start = async () => {
  const server = serve({ fetch: () => new Response("Hello"), port: 0, hostname: "127.0.0.1" });
  await new Promise((ready) => server.once("listening", ready));
  const { port } = server.address() as AddressInfo;
  /** A visitor who has sent the first half of a request. */
  const halfway = async () => {
    const socket = connect(port, "127.0.0.1");
    let got = "";
    socket.on("data", (data) => {
      got += data;
    });
    const closed = new Promise<string>((done) => socket.on("close", () => done(got)));
    socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n");
    await new Promise((sent) => setTimeout(sent, 50));
    return { socket, closed };
  };
  return { server, port, halfway };
};

it("answers the request that's open, and takes no new ones", async () => {
  const { server, port, halfway } = await start();
  const { socket, closed } = await halfway();
  const stopped = stopServing(server, 5000);
  await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();
  // It asks to keep the connection, as browsers do. The server still stops.
  socket.write("\r\n");
  expect(await closed).toContain("Hello");
  await stopped;
});

it("doesn't wait forever for someone who never finishes", async () => {
  const { server, halfway } = await start();
  const { closed } = await halfway();
  await stopServing(server, 100);
  expect(await closed).not.toContain("Hello");
});
