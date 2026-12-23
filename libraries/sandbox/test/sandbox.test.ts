import { expect, it } from "vitest";
import { runInSandbox, runInSandboxNow, SandboxError } from "../src/index.ts";

const space = { name: "recipe", allowed: "nothing" };

it("runs code with only what it's given", async () => {
  const result = await runInSandbox({
    entry: `import { twice } from "recipe:math.js";
      const { soup } = JSON.parse(__cf_input);
      const { value } = JSON.parse(__cf_call("salt", "{}"));
      globalThis.__cf_result = twice(soup) + " " + value + " " + typeof process;`,
    modules: { "recipe:math.js": "export const twice = (s) => s + s;" },
    host: (name) => (name === "salt" ? "pinch" : null),
    input: { soup: "pea" },
    space,
  });
  expect(result).toBe("peapea pinch undefined");
});

it("refuses an import it wasn't given, in its own words", () => {
  expect(() =>
    runInSandboxNow({
      entry: `import fs from "node:fs"; globalThis.__cf_result = "";`,
      modules: {},
      host: () => null,
      input: null,
      space,
    }),
  ).toThrow('Import of "node:fs" is not allowed in recipes. Allowed packages: nothing');
});

it("stops code at its time limit", () => {
  const run = () =>
    runInSandboxNow({
      entry: "for (;;) {}",
      modules: {},
      host: () => null,
      input: null,
      limits: { timeoutMs: 100 },
      space,
    });
  expect(run).toThrow(SandboxError);
  expect(run).toThrow("The recipe took too long.");
});

it("never shows the code the app's own errors", () => {
  const result = runInSandboxNow({
    entry: `globalThis.__cf_result = JSON.parse(__cf_call("secret", "{}")).error;`,
    modules: {},
    host: () => {
      throw new Error("password=hunter2");
    },
    input: null,
    space,
  });
  expect(result).toBe("The site couldn't do that because of a server error.");
});
