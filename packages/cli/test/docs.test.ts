import { execFile } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "rolldown/utils";
import { describe, expect, it } from "vitest";
import { main } from "../src/index.ts";

// Every example in the website's docs, so what people copy works. One with a file name is put in a
// site, as a reader would, and that site is checked with the commands the docs tell them to use. The
// others are only pieces, which have to be written correctly.
const root = fileURLToPath(new URL("../../..", import.meta.url));
const docs = join(root, "website/content/docs");

interface Example {
  language: string;
  file: string;
  code: string;
}
const pages = [
  ...readdirSync(docs).filter((name) => name.endsWith(".md")),
  "../pages/developers.md",
].map((name) => {
  const text = readFileSync(join(docs, name), "utf8");
  const examples = [...text.matchAll(/^( *)```(\w+)(?: (\S+))?\n([\s\S]*?)^\1```$/gm)].map(
    ([, , language = "", file = "", code = ""]): Example => ({ language, file, code }),
  );
  // A page that builds something up shows a file more than once.
  const steps: Map<string, string>[] = [];
  for (const { file, code } of examples) {
    if (!/^(contentflurry\.config\.ts|theme\/|plugins\/)/.test(file)) continue;
    if (!steps.length || steps.at(-1)?.has(file)) steps.push(new Map(steps.at(-1)));
    steps.at(-1)?.set(file, code);
  }
  return { name, text, examples, steps };
});

const own = (path: string) => join(root, "packages", path);
const tsconfig = {
  compilerOptions: {
    ...{ target: "es2023", lib: ["es2023"], module: "preserve", moduleResolution: "bundler" },
    ...{ allowImportingTsExtensions: true, noEmit: true, strict: true, skipLibCheck: true },
    ...{ jsx: "react-jsx", jsxImportSource: "preact" },
    ...{ types: ["node"], typeRoots: [join(root, "node_modules/@types")] },
    rootDirs: ["../../theme", join(root, "themes/starter")],
    paths: {
      "@contentflurry/plugin-sdk": [own("plugin-sdk/src/index.tsx")],
      "@contentflurry/theme-sdk": [own("theme-sdk/src/index.tsx")],
      "@contentflurry/schema": [own("schema/src/index.ts")],
      "@contentflurry/schema/*": [own("schema/src/*.ts")],
      "contentflurry/testing": [own("cli/src/testing.ts")],
      preact: [own("theme-sdk/node_modules/preact/src/index.d.ts")],
      "preact/*": [own("theme-sdk/node_modules/preact/*/src/index.d.ts")],
    },
  },
};

const run = async (...argv: string[]) => {
  const lines: string[] = [];
  const code = await main(argv, {}, "v24.11.0", (line) => lines.push(line));
  return { code, output: lines.join("\n") };
};

/** A page about a plugin's test goes on from the page that made the plugin. */
const plugins = new Map(
  pages.flatMap(({ examples }) =>
    examples.flatMap(({ file, code }) => (/\/plugin\.tsx?$/.test(file) ? [[file, code]] : [])),
  ) as [string, string][],
);

async function makeSite(given: Map<string, string>): Promise<string> {
  const files = new Map(given);
  for (const path of given.keys()) {
    const plugin = path.replace(".test.ts", ".tsx");
    const code = plugins.get(plugin);
    if (path.endsWith(".test.ts") && !given.has(path.replace(".test", "")) && code)
      files.set(plugin, given.get(plugin) ?? code);
  }
  const dir = mkdtempSync(join(tmpdir(), "cf-docs-"));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const paths = [...files.keys()];
  const folders = new Set(
    paths.flatMap((path) => /^plugins\/[^/]+(?=\/plugin\.)/.exec(path)?.[0] ?? []),
  );
  write("package.json", '{ "type": "module" }');
  write("node_modules/contentflurry/tsconfig.json", JSON.stringify(tsconfig));
  mkdirSync(join(dir, "node_modules/@contentflurry"));
  symlinkSync(own("schema"), join(dir, "node_modules/@contentflurry/schema"));
  write(
    "tsconfig.json",
    JSON.stringify({
      extends: "./node_modules/contentflurry/tsconfig.json",
      include: ["*.ts", "plugins", "theme", own("theme-sdk/src/originals.d.ts")],
    }),
  );
  write(
    "contentflurry.config.ts",
    `export default {
  theme: "@contentflurry/theme-starter",
  plugins: ${JSON.stringify([...folders].map((path) => `./${path}`))},
  content: {},
};
`,
  );
  if (paths.some((path) => path.startsWith("theme/"))) {
    const whole = files.get("theme/theme.json")?.includes('"extends"') === false;
    if (whole) cpSync(join(root, "themes/starter"), join(dir, "theme"), { recursive: true });
    else await run("new", "theme", "starter", dir);
    if (whole)
      write(
        "contentflurry.config.ts",
        'export default { theme: "./theme", plugins: [], content: {} };\n',
      );
  }
  for (const [path, text] of files) write(path, text);
  return dir;
}

const typecheck = (dir: string) =>
  new Promise<string>((done) =>
    execFile(join(root, "node_modules/.bin/tsc"), ["-p", dir], { cwd: dir }, (_, out) =>
      // Only what's wrong in the site itself: our own code is checked with our own settings.
      done(
        out
          .split("\n")
          .filter(
            (line) => line.includes(basename(dir)) || /^(plugins|theme|contentflurry)/.test(line),
          )
          .join("\n"),
      ),
    ),
  );

const sites = pages.flatMap(({ name, steps }) =>
  steps.map((files, i) => ({ name: steps.length > 1 ? `${name}, step ${i + 1}` : name, files })),
);

describe("the examples in the docs", () => {
  // One at a time: a page has a second or two to be drawn, and busy computers make that a guess.
  it.each(sites)(
    "$name works in a site",
    async ({ files }) => {
      const dir = await makeSite(files);
      const paths = [...files.keys()];
      const types = await run("types", dir);
      expect(types.code, types.output).toBe(0);
      const problems = await typecheck(dir);
      const theme = paths.some((path) => path.startsWith("theme/"))
        ? await run("theme", "test", dir)
        : null;
      const plugin = paths.some((path) => path.startsWith("plugins/"))
        ? await run("plugin", "test", "", dir)
        : null;
      expect(problems).toBe("");
      if (theme) expect(theme.output).not.toMatch(/\[(problem|warning)\]/);
      if (theme) expect(theme.code).toBe(0);
      if (plugin) expect(plugin.code, plugin.output).toBe(0);
    },
    60_000,
  );

  const pieces = pages.flatMap(({ name, examples }) =>
    examples
      .filter(({ language, file }) => /^(tsx?|jsx?|json)$/.test(language) && !file)
      .map(({ language, code }) => ({ name, language, code })),
  );
  it("has pieces that are written correctly", () => {
    const wrong = pieces.filter(({ language, code }) => {
      if (language === "json")
        return [code, `{${code}}`].every((text) => {
          try {
            JSON.parse(text);
            return false;
          } catch {
            return true;
          }
        });
      const imports = /^(import .*\n+)*/.exec(code)?.[0] ?? "";
      const rest = code.slice(imports.length);
      const ways = [
        code,
        `${imports}async () => {${rest}}`,
        `${imports}({${rest}})`,
        `${imports}<>${rest}</>`,
      ];
      return ways.every((text) => parseSync("piece.tsx", text).errors.length > 0);
    });
    expect(wrong.map(({ name, code }) => `${name}: ${code}`)).toEqual([]);
  });

  it("have a reference with everything a plugin and a theme can use", () => {
    const reference = pages
      .filter(({ name }) => name.startsWith("9"))
      .map(({ text }) => text)
      .join("\n");
    const sources: [string, string[]][] = [
      [
        "plugin-sdk/src/index.tsx",
        "PluginDefinition Widget Service PluginContext PluginRequest PluginEvent ServiceCalls ServiceMessage ServiceAnswer Count".split(
          " ",
        ),
      ],
      [
        "theme-sdk/src/index.tsx",
        ["Theme", "PageContext", "LayoutProps", "DocumentProps", "Search"],
      ],
      [
        "schema/src/content.ts",
        ["ItemBase", "TextFacts", "Found", "ContentOf", "FindOptions", "GetOptions"],
      ],
      ["schema/src/people.ts", ["GroupsApi", "GroupMembers", "PeopleOf", "PeopleActions"]],
      ["schema/src/insights.ts", ["Insights", "InsightsApi"]],
    ];
    const missing = sources.flatMap(([file, names]) => {
      const source = readFileSync(own(file), "utf8");
      return names.flatMap((name) => {
        const body = new RegExp(`export interface ${name}\\b[^{]*\\{([\\s\\S]*?)\\n\\}`).exec(
          source,
        );
        const members = [...(body?.[1] ?? "").matchAll(/^ {2}(\w+)\??[:(<]/gm)].map((m) => m[1]);
        expect(members.length, name).toBeGreaterThan(0);
        return members.flatMap((member) =>
          new RegExp(`\\b${member}\\b`).test(reference) ? [] : [`${name}.${member}`],
        );
      });
    });
    expect(missing).toEqual([]);
  });

  it("link only to pages and headings that are there", () => {
    const guides = join(root, "website/content/guides");
    const slug = (file: string) => file.replace(/^\d+[a-z]?-/, "").replace(/\.md$/, "");
    const anchor = (title: string) =>
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 60);
    const headings = new Map([
      ["/guides/error-codes", new Set<string>()],
      ["/docs/web-api-reference", new Set<string>()],
    ]);
    const texts = [
      ...pages.map(({ name, text }) => [`/docs/${slug(name)}`, text] as const),
      ...readdirSync(guides).map(
        (file) => [`/guides/${slug(file)}`, readFileSync(join(guides, file), "utf8")] as const,
      ),
    ];
    for (const [path, text] of texts) {
      const titles = [...text.replace(/```[\s\S]*?```/g, "").matchAll(/^#{2,4} (.+)$/gm)];
      headings.set(path, new Set(titles.map((m) => anchor(m[1] ?? ""))));
    }
    const broken = texts.flatMap(([from, text]) =>
      [...text.matchAll(/\]\((\/(?:docs|guides)\/[^)#]+)?(?:#([^)]+))?\)/g)].flatMap(
        ([link, path = from, at]) => {
          const there = headings.get(path);
          return there && (!at || there.has(at)) ? [] : [`${from}: ${link}`];
        },
      ),
    );
    expect(broken).toEqual([]);
  });
});
