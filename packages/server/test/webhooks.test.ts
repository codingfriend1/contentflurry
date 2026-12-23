import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Broker,
  createLogger,
  openDatabase,
  type Principal,
  webhookSecret,
} from "@contentflurry/core";
import { afterEach, beforeEach, expect, it } from "vitest";
import { startTimers } from "../src/background/timers.ts";
import { postWebhook, signedMessage, startWebhooks } from "../src/background/webhooks.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const anywhere = { allowed: () => true };
const message = { headers: { "webhook-id": "m1" }, body: "{}" };

let server: Server;
let at: string;
let got: { headers: IncomingMessage["headers"]; body: string }[];
let answer: { status: number; headers?: Record<string, string> } | null;
beforeEach(async () => {
  got = [];
  answer = { status: 200 };
  server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    got.push({ headers: req.headers, body });
    if (answer) res.writeHead(answer.status, answer.headers).end("a long answer nobody reads");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/in`;
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
});

it("signs so that a Standard Webhooks library accepts it", () => {
  const { headers, body } = signedMessage(
    {
      id: "m1",
      webhookId: "w1",
      url: at,
      event: "content.published",
      at: "2026-01-01T00:00:00.000Z",
      data: { id: "d1" },
    },
    {
      siteSecret: "site",
      siteUrl: "https://mine.example",
      now: new Date("2026-01-01T00:00:05Z"),
    },
  );
  expect(JSON.parse(body)).toEqual({
    type: "content.published",
    timestamp: "2026-01-01T00:00:00.000Z",
    site: "https://mine.example",
    data: { id: "d1" },
  });
  const secret = webhookSecret("site", "w1");
  expect(secret).toMatch(/^whsec_/);
  expect(webhookSecret("site", "w2")).not.toBe(secret);
  const key = Buffer.from(secret.slice(6), "base64");
  const expected = createHmac("sha256", key).update(`m1.1767225605.${body}`).digest("base64");
  expect(headers).toMatchObject({
    "webhook-id": "m1",
    "webhook-timestamp": "1767225605",
    "webhook-signature": `v1,${expected}`,
  });
});

it("posts the message, and passes on what the tool answered", async () => {
  expect(await postWebhook(at, message, anywhere)).toEqual({ status: 200 });
  expect(got[0]).toMatchObject({ headers: { "webhook-id": "m1" }, body: "{}" });
  answer = { status: 503, headers: { "Retry-After": "120" } };
  expect(await postWebhook(at, message, anywhere)).toEqual({ status: 503, retryAfter: 120 });
});

it("doesn't follow a redirect, and gives up on a tool that never answers", async () => {
  answer = { status: 302, headers: { Location: at } };
  expect(await postWebhook(at, message, anywhere)).toEqual({ status: 302 });
  expect(got).toHaveLength(1);
  answer = null;
  expect(await postWebhook(at, message, { ...anywhere, timeoutMs: 100 })).toHaveProperty("problem");
});

it("never reaches a private address, by number or by a name that leads to one", async () => {
  const problem = "The address leads to this computer or a private network";
  const port = new URL(at).port;
  const leadsTo = (...ips: string[]) =>
    ((_host: string, _options: unknown, done: (...args: unknown[]) => void) =>
      done(
        null,
        ips.map((address) => ({ address, family: 4 })),
      )) as never;
  expect(await postWebhook(at, message)).toEqual({ problem });
  expect(await postWebhook(`http://[::1]:${port}/`, message)).toEqual({ problem });
  for (const resolve of [leadsTo("127.0.0.1"), leadsTo("93.184.216.34", "127.0.0.1")])
    expect(await postWebhook(`http://tool.example:${port}/`, message, { resolve })).toEqual({
      problem,
    });
  expect(got).toEqual([]);
});

it("sends what's waiting in order, stops at a failure, and one slow tool doesn't hold up another", async () => {
  const broker = new Broker({
    db: openDatabase(join(mkdtempSync(join(tmpdir(), "cf-send-")), "site.db")),
  });
  broker.principal(owner);
  const add = (name: string) =>
    broker.webhooks.create(owner, {
      name,
      url: `https://${name}.example/`,
      events: ["content.published"],
    }).id;
  const [slow, quick] = [add("slow"), add("quick")];
  const calls: string[] = [];
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  const log = createLogger({ sink: () => {} });
  const timers = startTimers(log);
  const sender = startWebhooks({
    broker,
    secret: "site",
    log,
    timers,
    post: async (url) => {
      calls.push(url);
      if (url.includes("slow")) await held;
      return { status: url.includes("slow") ? 500 : 200 };
    },
  });
  for (const slug of ["a", "b"])
    broker.publish(owner, broker.createDraft(owner, "posts", { title: slug, slug }).id);
  const waiting = sender.send(slow);
  await sender.send(quick);
  expect(broker.webhooks.deliveries(owner, quick).map((d) => d.status)).toEqual(["sent", "sent"]);
  release();
  await waiting;
  expect(calls.filter((u) => u.includes("slow"))).toHaveLength(1);
  timers.stop();
});
