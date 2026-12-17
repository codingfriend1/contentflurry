import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { npmKeys, signed } from "../../server/test/npm-registry.ts";
import { checkSignatures } from "../src/install.ts";

const integrity = "sha512-abc";
/** Checks an install of ContentFlurry with one dependency, which npm says `about`. */
const check = (about: (url: string) => Response | Promise<Response>) => {
  const dir = mkdtempSync(join(tmpdir(), "cf-install-"));
  const lock = {
    packages: {
      "": { name: "here" },
      "node_modules/contentflurry": { version: "1.2.0", integrity },
      "node_modules/contentflurry/node_modules/@a/b": { version: "3.0.0", integrity },
      "node_modules/contentflurry/node_modules/ours": { version: "0.0.1", inBundle: true },
    },
  };
  writeFileSync(join(dir, "package-lock.json"), JSON.stringify(lock));
  const ask = async (url: string) =>
    url === "https://registry.npmjs.org/contentflurry/1.2.0"
      ? Response.json({ dist: { signatures: signed("contentflurry", "1.2.0", integrity) } })
      : about(url);
  return checkSignatures(dir, undefined, ask as typeof fetch, npmKeys);
};

describe("what an update installs", () => {
  it("has npm's signature on all of it", async () => {
    const asked: string[] = [];
    await check((url) => {
      asked.push(url);
      return Response.json({ dist: { signatures: signed("@a/b", "3.0.0", integrity) } });
    });
    expect(asked).toEqual(["https://registry.npmjs.org/@a%2fb/3.0.0"]);
  });

  it.each([
    ["without a signature", {}, "missing or wrong"],
    ["signed for another file", signed("@a/b", "3.0.0", "sha512-other"), "missing or wrong"],
    ["signed for another version", signed("@a/b", "2.0.0", integrity), "missing or wrong"],
    ["signed with another key", [{ keyid: "SHA256:else", sig: "AAAA" }], "a key this version"],
  ])("isn't used when a dependency is %s", async (_what, signatures, why) => {
    await expect(check(() => Response.json({ dist: { signatures } }))).rejects.toThrow(why);
  });

  it("isn't used when npm can't say", async () => {
    await expect(check(() => new Response("", { status: 503 }))).rejects.toThrow(
      "npm couldn't be asked who signed @a/b",
    );
  });
});
