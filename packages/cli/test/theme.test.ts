import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, readEnv } from "@contentflurry/core";
import { createSite, type FolderChange } from "@contentflurry/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/index.ts";
import { pageProblems } from "../src/page-checks.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const siteDir = (theme = "@contentflurry/theme-starter", plugins: string[] = []) => {
  const dir = mkdtempSync(join(tmpdir(), "cf-theme-"));
  dirs.push(dir);
  writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
  // Vitest reads the tsconfig.json that comes with a theme, which extends one in the installed package.
  mkdirSync(join(dir, "node_modules/contentflurry"), { recursive: true });
  writeFileSync(join(dir, "node_modules/contentflurry/tsconfig.json"), "{}");
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default {\n  theme: ${JSON.stringify(theme)},\n  plugins: ${JSON.stringify(plugins)},\n};\n`,
  );
  return dir;
};
const run = async (...argv: string[]) => {
  const lines: string[] = [];
  const code = await main(argv, {}, "v24.11.0", (l) => lines.push(l));
  return { code, output: lines.join("\n") };
};
const shell = `import { Shell as Original } from "./Shell.original.tsx";
export const Shell = (props) => <Original {...props} title={"Mine: " + props.title} />;
`;

describe("a theme that builds on another", () => {
  it("starts as the other one, and one file can be changed", async () => {
    const dir = siteDir();
    expect((await run("new", "theme", "editorial", dir)).output).toContain("just like Editorial");
    expect(readFileSync(join(dir, "contentflurry.config.ts"), "utf8")).toContain(
      'theme: "./theme",',
    );
    expect((await run("new", "theme", "starter", dir)).output).toContain("CF-CLI005");
    expect((await run("new", "theme", "nope", dir)).output).toContain("starter, editorial");

    expect((await run("theme", "copy", "", dir)).output).toContain("  layouts/Home.tsx");
    const copied = await run("theme", "copy", "components/Shell.tsx", dir);
    expect(copied.output).toContain("theme/components/Shell.tsx is yours");
    expect(existsSync(join(dir, "theme/components/Shell.tsx"))).toBe(true);
    expect((await run("theme", "copy", "components/Shell.tsx", dir)).output).toContain("CF-CLI005");
    for (const file of ["../package.json", "/etc/passwd", "styles.css", "nope.tsx"])
      expect((await run("theme", "copy", file, dir)).output).toContain("CF-THM015");
    expect((await run("theme", "copy", "", siteDir())).output).toContain("CF-THM014");
  });

  it("shows each change as it's saved, and keeps the last one that works", async () => {
    const dir = siteDir();
    await run("new", "theme", "starter", dir);
    await run("theme", "copy", "components/Shell.tsx", dir);
    const changes: FolderChange[] = [];
    const site = await createSite(
      dir,
      readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
      createLogger({ sink: () => {} }),
      { noConfirm: true, onFolderChange: (change) => changes.push(change) },
    );
    try {
      const home = async () => (await site.app.request("/")).text();
      expect(await home()).not.toContain("Mine: ");
      const file = join(dir, "theme/components/Shell.tsx");
      writeFileSync(file, shell);
      await vi.waitFor(() => expect(changes).toContainEqual({ kind: "theme" }), 10_000);
      expect(await home()).toContain("<title>Mine: ");
      writeFileSync(file, `${shell}<<`);
      await vi.waitFor(() => expect(changes.at(-1)?.kind).toBe("problem"), 10_000);
      expect(changes.at(-1)).toMatchObject({ message: expect.stringContaining("Shell.tsx") });
      expect(await home()).toContain("<title>Mine: ");
    } finally {
      site.close();
    }
  });
});

describe("contentflurry theme test", () => {
  it("has samples for what every built-in plugin adds", async () => {
    const shelf = fileURLToPath(new URL("../../../plugins", import.meta.url));
    const plugins = readdirSync(shelf, { withFileTypes: true })
      .filter((f) => f.isDirectory())
      .map((f) => join(shelf, f.name));
    expect(plugins.length).toBeGreaterThan(4);
    const { code, output } = await run("theme", "test", siteDir(undefined, plugins));
    expect(output).toContain("[ok] Posts: ");
    expect(output).not.toContain("[problem]");
    expect(code).toBe(0);
  }, 30_000);

  it("finds nothing wrong with the themes that come with ContentFlurry", async () => {
    for (const name of ["starter", "editorial"]) {
      const { code, output } = await run("theme", "test", siteDir(`@contentflurry/theme-${name}`));
      expect(output).not.toMatch(/\[(problem|warning)\]/);
      expect(output).toContain("[ok] Posts: /blog/post-bare");
      expect(code).toBe(0);
    }
  });

  it("also draws the email to subscribers, if the theme has one", async () => {
    const dir = siteDir();
    await run("new", "theme", "starter", dir);
    expect((await run("theme", "test", dir)).output).not.toContain("email.tsx");
    const email = join(dir, "theme/email.tsx");
    writeFileSync(email, "export default ({ posts }) => <p>{posts[0].data.title}</p>;");
    expect(await run("theme", "test", dir)).toMatchObject({
      code: 0,
      output: expect.stringContaining("The email to subscribers"),
    });
    writeFileSync(email, 'export default () => { throw new Error("no soup"); };');
    expect(await run("theme", "test", dir)).toMatchObject({
      code: 1,
      output: expect.stringContaining("no soup"),
    });
  });

  it("says which page fails, and why", async () => {
    const dir = siteDir();
    await run("new", "theme", "starter", dir);
    await run("theme", "copy", "layouts/index.tsx", dir);
    const file = join(dir, "theme/layouts/index.tsx");
    writeFileSync(
      file,
      `export { Archive, Home, List, NotFound, Page, Search } from "./index.original.tsx";
export const Article = ({ doc }) => <><h1>{doc.data.title}</h1><h3>{doc.data.excerpt.trim()}</h3></>;
`,
    );
    writeFileSync(join(dir, "theme/logo.svg"), "<svg/>");
    writeFileSync(join(dir, "theme/theme.json"), '{"extends":"starter","id":"my-theme"}');
    const { code, output } = await run("theme", "test", dir);
    expect(code).toBe(1);
    expect(output).toContain("[ok] Pages: /page-full");
    expect(output).toMatch(/\[problem\] Posts: \/blog\/post-full\n.*<h3> “A few sample words\.”/);
    expect(output).toMatch(/\[problem\] Posts: \/blog\/post-bare\n.*trim/);
    expect(output).toContain("logo.svg isn't used");
    expect(output).toContain('[problem] theme.json, id: "my-theme" can\'t be used');
  });
});

describe("what's checked on a page", () => {
  const page = (body: string) =>
    `<!doctype html><html lang="en"><head><title>A &lt; b</title><style>a > b {}</style></head><body><main><h1>One</h1>${body}</main></body></html>`;

  it("has nothing to say about a good page", () => {
    expect(
      pageProblems(
        page(
          '<!-- <h1> --><h2>Two</h2><img src="a.png" alt=""><a href="/"><img src="b.png" alt="Home"/></a><label>Name <input name="n"></label><label for="q">Find</label><input id="q" type="search"><input type="hidden" name="x"><script>"<h1>"</script>',
        ),
      ),
    ).toEqual([]);
  });

  it("names each problem once", () => {
    const problems = pageProblems(
      '<html><body><h1 id="a">One</h1><h4 id="a">Four</h4><img src="x.png"><img src="x.png"><a href="/y"> </a><button class="menu"></button><input name="email"></body></html>',
    );
    for (const words of [
      "lang",
      "<title>",
      "<main>",
      "<h4> “Four”",
      "x.png",
      "/y",
      "menu",
      "email",
      '"a"',
    ])
      expect(problems.join("\n")).toContain(words);
    expect(problems).toHaveLength(9);
  });
});
