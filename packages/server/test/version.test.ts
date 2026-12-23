import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { ownVersion } from "../src/version.ts";

it("knows the ContentFlurry version it is", () => {
  const cli = JSON.parse(
    readFileSync(new URL("../../cli/package.json", import.meta.url), "utf8"),
  ) as { version: string };
  expect(ownVersion).toBe(cli.version);
});
