import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { isPublicAddress } from "@contentflurry/outbound";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ask, readCapped } from "../src/fetch.ts";
import { checkPublicUrl, createFetcher } from "../src/index.ts";

describe("outbound requests from an import", () => {
  it("knows which addresses are private", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.20.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "0.0.0.0",
      "100.64.0.1",
      "::1",
      "::",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
      "224.0.0.1",
      "::ffff:a9fe:a9fe",
      "64:ff9b::a9fe:a9fe",
      "2002:7f00:1::",
      "2001:db8::1",
    ]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    for (const ip of ["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111"]) {
      expect(isPublicAddress(ip), ip).toBe(true);
    }
    expect(isPublicAddress("not-an-ip")).toBe(false);
  });

  it("refuses local, private and odd addresses", async () => {
    const lookup = async (host: string) =>
      host === "intranet.example"
        ? ["10.0.0.5"]
        : host === "mixed.example"
          ? ["1.1.1.1", "127.0.0.1"]
          : ["93.184.216.34"];
    await expect(checkPublicUrl("http://localhost/", async () => ["127.0.0.1"])).rejects.toThrow(
      /private network/,
    );
    await expect(checkPublicUrl("https://intranet.example/", lookup)).rejects.toThrow(
      /private network/,
    );
    await expect(checkPublicUrl("https://mixed.example/", lookup)).rejects.toThrow(
      /private network/,
    );
    await expect(checkPublicUrl("http://[::1]:8080/", lookup)).rejects.toThrow(/private network/);
    await expect(checkPublicUrl("http://169.254.169.254/latest/meta-data", lookup)).rejects.toThrow(
      /private network/,
    );
    await expect(checkPublicUrl("file:///etc/passwd", lookup)).rejects.toThrow(
      /only http and https/,
    );
    await expect(checkPublicUrl("https://user:pw@site.example/", lookup)).rejects.toThrow(
      /user name or password/,
    );
    await expect(checkPublicUrl("nonsense", lookup)).rejects.toThrow(/isn't a web address/);
    expect((await checkPublicUrl("https://site.example/blog", lookup)).toString()).toBe(
      "https://site.example/blog",
    );
  });

  it("checks the address before making any request", async () => {
    const get = createFetcher({ lookup: async () => ["127.0.0.1"] });
    await expect(get("http://looks-public.example/", { maxBytes: 10 })).rejects.toThrow(
      /CF-IMP001|private network/,
    );
  });
});

describe("fetching a page", () => {
  let server: Server;
  let port = 0;
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/big") return res.end("x".repeat(5000));
      res.setHeader("content-encoding", "gzip");
      res.end(gzipSync(req.url === "/bomb" ? "x".repeat(100_000) : `for ${req.headers.host}`));
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => server.close());

  it("goes to the address that was checked, whatever the name leads to by then", async () => {
    // This name doesn't exist, so only the checked address can have been used.
    const res = await ask(new URL(`http://blog.invalid:${port}/`), ["127.0.0.1"], 5000);
    expect(Buffer.from(await readCapped(res, 1000, "x")).toString()).toBe(
      `for blog.invalid:${port}`,
    );
  });

  it("stops at a size limit, also for a small file that unpacks to a large one", async () => {
    for (const path of ["big", "bomb"]) {
      const res = await ask(new URL(`http://blog.invalid:${port}/${path}`), ["127.0.0.1"], 5000);
      await expect(readCapped(res, 1000, "x")).rejects.toThrow(/CF-IMP003|larger|MB/);
    }
  });
});
