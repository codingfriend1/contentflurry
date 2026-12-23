import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { Hono } from "hono";
import { etag } from "hono/etag";
import { expect, it } from "vitest";
import { compressAnswers } from "../src/index.ts";

const page = "<p>A page that says the same thing many times.</p>".repeat(100);
const app = new Hono();
app.use(compressAnswers());
app.use("/style.css", etag());
app.get("/", (c) => c.html(page, 200, { Vary: "Cookie" }));
app.get("/style.css", (c) => c.body(page, 200, { "Content-Type": "text/css" }));
app.get("/small", (c) => c.html("<p>Hi</p>"));
app.get("/photo.jpg", (c) => c.body(page, 200, { "Content-Type": "image/jpeg" }));
app.get("/news", (c) => c.body(page, 200, { "Content-Type": "text/event-stream" }));
const get = (path: string, headers: Record<string, string> = {}) =>
  app.request(path, { headers: { "accept-encoding": "gzip, deflate, br", ...headers } });

it("sends pages compressed when the browser can take it", async () => {
  const br = await get("/");
  expect(br.headers.get("content-encoding")).toBe("br");
  expect(br.headers.get("vary")).toBe("Cookie, Accept-Encoding");
  const packed = Buffer.from(await br.arrayBuffer());
  expect(packed.length).toBeLessThan(page.length / 10);
  expect(brotliDecompressSync(packed).toString()).toBe(page);

  const gzip = await get("/", { "accept-encoding": "gzip" });
  expect(gzip.headers.get("content-encoding")).toBe("gzip");
  expect(gunzipSync(Buffer.from(await gzip.arrayBuffer())).toString()).toBe(page);

  const plain = await get("/", { "accept-encoding": "identity" });
  expect(plain.headers.get("content-encoding")).toBeNull();
  expect(await plain.text()).toBe(page);
});

it("keeps a fingerprint that still says the file hasn't changed", async () => {
  const first = await get("/style.css");
  const tag = first.headers.get("etag") ?? "";
  expect(tag).toMatch(/^W\//);
  expect((await get("/style.css", { "if-none-match": tag })).status).toBe(304);
});

it("leaves alone what's small, already packed, streamed, or for someone signed in", async () => {
  for (const [path, headers] of [
    ["/small", {}],
    ["/photo.jpg", {}],
    ["/news", {}],
    ["/", { cookie: "cf_session=secret" }],
    ["/", { authorization: "Bearer secret" }],
  ] as const) {
    const res = await get(path, headers);
    expect(res.headers.get("content-encoding"), path).toBeNull();
  }
});
