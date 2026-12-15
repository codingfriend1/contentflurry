import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** S3-like storage in memory. It doesn't check signatures: see the signing test for those. */
export async function fakeStorage() {
  const files = new Map<string, Buffer>();
  const requests: { method: string; key: string }[] = [];
  let refuse: ((method: string, key: string) => [number, string] | undefined) | undefined;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const key = decodeURIComponent(url.pathname).split("/").slice(2).join("/");
    const method = req.method ?? "";
    const parts: Buffer[] = [];
    for await (const p of req) parts.push(p);
    requests.push({ method, key });
    const no = refuse?.(method, key);
    if (no) {
      res.writeHead(no[0]).end(`<Error><Code>${no[1]}</Code></Error>`);
      return;
    }
    if (method === "PUT") files.set(key, Buffer.concat(parts));
    else if (method === "DELETE") files.delete(key);
    else if (url.searchParams.has("list-type")) {
      const prefix = url.searchParams.get("prefix") ?? "";
      const names = [...files.keys()].filter((k) => k.startsWith(prefix)).sort();
      if (url.searchParams.get("delimiter")) {
        const folders = new Set(
          names.map((k) => `${prefix}${k.slice(prefix.length).split("/")[0]}/`),
        );
        res.end(
          `<R>${[...folders].map((f) => `<CommonPrefixes><Prefix>${f}</Prefix></CommonPrefixes>`).join("")}</R>`,
        );
        return;
      }
      // Two at a time, so the next page is always asked for.
      const from = Number(url.searchParams.get("continuation-token") ?? 0);
      const more = from + 2 < names.length;
      res.end(
        `<R>${names
          .slice(from, from + 2)
          .map((k) => `<Contents><Key>${k}</Key></Contents>`)
          .join(
            "",
          )}<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${from + 2}</NextContinuationToken>` : ""}</R>`,
      );
      return;
    } else {
      const file = files.get(key);
      if (file) res.end(file);
      else res.writeHead(404).end("<Error><Code>NoSuchKey</Code></Error>");
      return;
    }
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    files,
    requests,
    options: { instead: `http://127.0.0.1:${(server.address() as AddressInfo).port}` },
    refuse(how: typeof refuse) {
      refuse = how;
    },
    close: () => server.close(),
  };
}
