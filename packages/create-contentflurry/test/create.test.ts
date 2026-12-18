import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../../core/src/index.ts";
// @ts-expect-error plain JavaScript, so it can run on an old Node.js and say so
import { create, packageManager, packageName } from "../index.js";

async function make(argv: string[], over: object = {}) {
  const ran: string[] = [];
  const lines: string[] = [];
  const code = await create(argv, {
    nodeVersion: "v24.23.0",
    agent: "npm/12.2.3 node/v24.23.0",
    ask: async () => "",
    run: (command: string, args: string[]) => {
      ran.push([command, ...args].join(" "));
      return 0;
    },
    out: (l: string) => lines.push(l),
    ...over,
  });
  return { code, ran, output: lines.join("\n") };
}
const fresh = () => join(mkdtempSync(join(tmpdir(), "cf-create-")), "My Site");

describe("create-contentflurry", () => {
  it("makes a site, installs and starts it", async () => {
    const dir = fresh();
    const { code, ran } = await make([dir]);
    expect(code).toBe(0);
    expect(ran).toEqual(["npm install", "npm run dev"]);
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    expect(pkg.name).toBe("my-site");
    expect(pkg.dependencies.contentflurry).toBe(
      JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version,
    );
    // People's data must never be committed with the site.
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toContain("data/");
    // Vitest reads tsconfig.json, which extends one in the package that wasn't really installed here.
    mkdirSync(join(dir, "node_modules/contentflurry"), { recursive: true });
    writeFileSync(join(dir, "node_modules/contentflurry/tsconfig.json"), "{}");
    const config = await import(join(dir, "contentflurry.config.ts"));
    expect(parseConfig(config.default).theme).toBe("@contentflurry/theme-editorial");
  });

  it("has a server.js that hosts can load with require(), as Hostinger's does", async () => {
    const dir = fresh();
    await make([dir]);
    const lib = join(dir, "node_modules/contentflurry");
    mkdirSync(lib, { recursive: true });
    writeFileSync(join(lib, "package.json"), '{"type":"module","exports":"./index.js"}');
    writeFileSync(
      join(lib, "index.js"),
      "export const main = async (args) => { console.log(args[0]); return 7; };",
    );
    const ran = spawnSync(process.execPath, ["-e", 'require("./server.js")'], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(ran.stderr).toBe("");
    expect(ran.stdout).toBe("start\n");
    expect(ran.status).toBe(7);
  });

  it("never touches a folder that has files in it", async () => {
    const dir = fresh();
    mkdirSync(dir);
    writeFileSync(join(dir, "package.json"), "mine");
    const { code, ran } = await make([dir]);
    expect(code).toBe(1);
    expect(ran).toEqual([]);
    expect(readFileSync(join(dir, "package.json"), "utf8")).toBe("mine");
  });

  it("stops before making anything on an old Node.js", async () => {
    const dir = fresh();
    for (const nodeVersion of ["v18.20.0", "v24.10.0"]) {
      const { code, output } = await make([dir], { nodeVersion });
      expect(code).toBe(1);
      expect(output).toContain("https://nodejs.org");
    }
    expect(existsSync(dir)).toBe(false);
  });

  it("says how to carry on when installing fails, and can leave the site stopped", async () => {
    const failed = await make([fresh()], { run: () => 1 });
    expect(failed.code).toBe(1);
    expect(failed.output).toContain("npm install");
    expect((await make([fresh(), "--no-start"])).ran).toEqual(["npm install"]);
    expect((await make(["--nope"])).code).toBe(1);
  });

  it("uses the package manager it was started with", () => {
    expect(packageManager("pnpm/12.28.0 npm/? node/v24.23.0")).toBe("pnpm");
    expect(packageManager(undefined)).toBe("npm");
    expect(packageName("/tmp/Été & Co")).toBe("t-co");
    expect(packageName("/tmp/___")).toBe("my-site");
  });
});
