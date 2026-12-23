import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { builtInTypes } from "@contentflurry/core";
import { f, type } from "@contentflurry/schema";
import { expect, it } from "vitest";
// @ts-expect-error: the installer is plain JavaScript
import { siteFiles } from "../../create-contentflurry/index.js";
import { main } from "../src/index.ts";
import { type typesFile, writeTypes } from "../src/types.ts";

const root = resolve(import.meta.dirname, "../../..");

/** What TypeScript says about this code, on a site with these types. */
function check(types: Parameters<typeof typesFile>[0], code: string): string {
  const dir = mkdtempSync(join(tmpdir(), "cf-types-"));
  writeTypes(dir, types);
  writeFileSync(join(dir, "code.ts"), code);
  const paths = { "@contentflurry/schema/content": [join(root, "packages/schema/src/content.ts")] };
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "es2023",
        lib: ["es2023"],
        types: [],
        module: "preserve",
        moduleResolution: "bundler",
        allowImportingTsExtensions: true,
        noEmit: true,
        strict: true,
        paths,
      },
    }),
  );
  return spawnSync(join(root, "node_modules/.bin/tsc"), ["--project", dir], { encoding: "utf8" })
    .stdout;
}

const shop = {
  ...builtInTypes,
  case_studies: type.collection({
    fields: {
      title: f.text({ required: true, label: "Title */ of it" }),
      size: f.choice({ small: "Small", "very-big": "Very big" }, { many: true }),
      "odd-name": f.number(),
      pages: f.reference("pages", { many: true }),
      lead: f.reference("posts"),
    },
  }),
};

it("describes every kind of content, so code that gets a field wrong is told", () => {
  const use = (body: string) => `import type { Content } from "@contentflurry/schema/content";
export async function go(content: Content) {
${body}
}`;
  const right = use(`
  const [study] = await content.case_studies.find({
    query: { title: { $gt: "A" }, pages: { slug: "a" } }, sort: { title: -1 }, with: { lead: true, pages: true }, limit: 2,
  });
  if (!study) return;
  const title: string = study.title;
  const sizes: ("small" | "very-big")[] | undefined = study.size;
  const odd: number | undefined = study["odd-name"];
  const lead: string | undefined = study.lead?.title;
  const pages: string[] = study.pages.map((page) => page.title);
  const plain = await content.case_studies.get(study.id);
  const id: string | undefined = plain?.lead;
  const some = await content.case_studies.get({ query: { title: "A" }, with: { lead: true } });
  const url: string | null | undefined = some?.lead?.url;
  await content.case_studies.create({ title: "A", size: ["small"] });
  const n: number = await content.case_studies.find({ query: { status: "draft" } }).update({ title: "B" });
  const said: string | undefined = (await content.comments.find({ limit: 1 }))[0]?.text;
  const other = await content.something_else?.get("a");
  return [title, sizes, odd, lead, pages, id, url, n, said, other?.anything];`);
  expect(check(shop, right)).toBe("");
  const wrong = check(
    shop,
    use(`  const study = await content.case_studies.get("a");
  study?.titel;
  await content.case_studies.update("a", { size: ["huge"] });
  await content.case_studies.create({ title: 5 });
  study?.lead?.title;`),
  );
  for (const line of [4, 5, 6, 7]) expect(wrong).toContain(`code.ts(${line},`);
});

it("is written by a command, and only when something changed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cf-types-"));
  for (const name of ["package.json", "contentflurry.config.ts"])
    writeFileSync(join(dir, name), siteFiles("any")[name]);
  writeFileSync(join(dir, "tsconfig.json"), '{ "include": ["plugins"] }');
  const lines: string[] = [];
  expect(await main(["types", dir], {}, "v24.23.0", (l) => lines.push(l))).toBe(0);
  expect(readFileSync(join(dir, "contentflurry-types.d.ts"), "utf8")).toContain("posts: Posts;");
  expect(lines.join("\n")).toContain('Add "contentflurry-types.d.ts" to "include"');
  expect(writeTypes(dir, shop)).toBe(true);
  expect(writeTypes(dir, shop)).toBe(false);
  expect(existsSync(join(dir, "data"))).toBe(true);
  expect(siteFiles("any")["tsconfig.json"]).toContain("contentflurry-types.d.ts");
});

it("puts what a plugin brings under its name", () => {
  const types = {
    ...builtInTypes,
    "plugins.opening_hours.day": type.collection({ fields: { day: f.text({ required: true }) } }),
  };
  const use = (line: string) =>
    check(
      types,
      `import type { Content } from "@contentflurry/schema/content";
export async function go(content: Content) { ${line} }`,
    );
  expect(
    use(
      `const all = await content.plugins.opening_hours.day.find(); const d: string | undefined = all[0]?.day; return d;`,
    ),
  ).toBe("");
  expect(use(`await content.plugins.opening_hours.day.create({ day: 5 });`)).toContain("TS2");
});
