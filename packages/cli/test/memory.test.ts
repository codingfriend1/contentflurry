import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const node = (code: string) => {
  const out = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    encoding: "utf8",
  });
  if (out.status !== 0) throw new Error(out.stderr);
  return out.stdout.trim();
};

it("a site starts without what it only needs to send email or for passkeys", () => {
  const loaded = node(`
    import { registerHooks } from "node:module";
    const names = new Set();
    registerHooks({ resolve(name, context, next) { names.add(name); return next(name, context); } });
    await import("./src/index.ts");
    console.log(JSON.stringify([...names]));
  `);
  const names = JSON.parse(loaded) as string[];
  expect(names).toContain("@contentflurry/server");
  expect(names).not.toContain("nodemailer");
  expect(names).not.toContain("@simplewebauthn/server");
});

it("a site keeps little room for objects that are soon thrown away", () => {
  const megabytes = (first: string) =>
    Number(
      node(`
        ${first}
        import { getHeapSpaceStatistics } from "node:v8";
        const kept = [];
        for (let i = 0; i < 3e6; i++) { kept[i % 1e5] = { i, text: "a" + i }; }
        const young = getHeapSpaceStatistics().find((s) => s.space_name === "new_space");
        console.log(young.space_size / 1048576);
      `),
    );
  expect(megabytes(`import "./src/small-heap.ts";`)).toBeLessThan(megabytes("") / 2);
});
