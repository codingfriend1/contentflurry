// A small registry on this computer. It hands out the packages in dist/npm and sends every other
// request on to npm, so scripts can try them the way a person would get them.
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const dist = join(root, "dist/npm");
export const npmjs = "https://registry.npmjs.org";
export const say = (line: string) => process.stdout.write(`${line}\n`);

export const versionBuilt = (): string =>
  JSON.parse(readFileSync(join(root, "build/npm/contentflurry/package.json"), "utf8")).version;

/** `key` is what the packages here are signed with, as npm signs its own. */
export async function localNpm() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const manifestOf = (name: string, origin: string) => {
    const manifest = JSON.parse(
      readFileSync(join(root, "build/npm", name, "package.json"), "utf8"),
    );
    const file = `${name}-${manifest.version}.tgz`;
    const integrity = `sha512-${createHash("sha512")
      .update(readFileSync(join(dist, file)))
      .digest("base64")}`;
    const sig = sign("sha256", Buffer.from(`${name}@${manifest.version}:${integrity}`), privateKey);
    manifest.dist = {
      tarball: `${origin}/${file}`,
      integrity,
      signatures: [{ keyid: "local", sig: sig.toString("base64") }],
    };
    return manifest;
  };
  const server = createServer((req, res) => {
    const origin = `http://localhost:${(server.address() as AddressInfo).port}`;
    const path = decodeURIComponent((req.url ?? "/").split("?")[0] as string).slice(1);
    const [name = "", version] = path.split("/");
    const json = (body: unknown) =>
      res.setHeader("Content-Type", "application/json").end(JSON.stringify(body));
    if (path.startsWith("@contentflurry/")) {
      // Bundled inside, so nobody's computer should ever ask for one.
      say(`Something asked npm for ${path}`);
      process.exitCode = 1;
      res.writeHead(404).end("{}");
    } else if (path.endsWith(".tgz") && readdirSync(dist).includes(path)) {
      res.end(readFileSync(join(dist, path)));
    } else if (["contentflurry", "create-contentflurry"].includes(name)) {
      const manifest = manifestOf(name, origin);
      if (version) json(manifest);
      else
        json({
          name,
          "dist-tags": { latest: manifest.version },
          versions: { [manifest.version]: manifest },
        });
    } else res.writeHead(307, { Location: `${npmjs}${req.url}` }).end();
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}/`,
    key: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
