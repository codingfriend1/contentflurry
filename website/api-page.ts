// The web API page and the public openapi.json, made from what the server says about its own API, so
// they can't fall out of date.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { curlOf, endpointsOf, holds, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { createSite, describeApi } from "@contentflurry/server";

// biome-ignore lint/suspicious/noExplicitAny: an OpenAPI document, read loosely
type Json = any;

/** The API of a small made-up site with posts, pages and events. */
export async function exampleApi(): Promise<Json> {
  const dir = mkdtempSync(join(tmpdir(), "cf-website-api-"));
  const events = {
    ...{ one: "Event", route: "/events/:slug", titleField: "title" },
    fields: {
      title: { kind: "text", required: true },
      slug: { kind: "slug", indexed: true, unique: true, required: true },
      startsAt: { kind: "datetime", indexed: true },
      place: { kind: "text" },
      description: { kind: "richText" },
    },
  };
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default ${JSON.stringify({ theme: "@contentflurry/theme-starter", plugins: [], content: { events } })};`,
  );
  const env = readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") });
  const { broker, close } = await createSite(dir, env, createLogger({ sink: () => {} }));
  const key = broker.principal(ownerPrincipal);
  const types = ["posts", "pages", "events"];
  const api: Json = describeApi(broker, key, "https://example.com", types);
  close();
  rmSync(dir, { recursive: true, force: true });
  api.info.title = "ContentFlurry web API (example site)";
  api.info.description =
    "A made-up site with posts, pages and events. Your own site describes its own API at /api/v1/openapi.json, with your fields. See https://contentflurry.com/docs/web-api";
  return api;
}

/** One line of text for a table. */
const cell = (text = "") => text.replaceAll("|", "\\|").replace(/\s+/g, " ");
const at = (api: Json, schema: Json): Json =>
  schema?.$ref
    ? schema.$ref
        .split("/")
        .slice(1)
        .reduce((o: Json, k: string) => o[k], api)
    : schema;
/** The page at /docs/web-api-reference. It shows posts: every other kind of content works the same. */
export function apiPage(api: Json): string {
  const groups = new Map<string, string[]>([
    ["Content", []],
    ["Images", []],
    ["Search", []],
    ["Site", []],
  ]);
  for (const operation of endpointsOf(api)) {
    const { method, path } = operation;
    if (/^\/content\/(?!posts)/.test(path)) continue;
    const tag = path.startsWith("/content/") ? "Content" : (operation.tags[0] ?? "");
    const inputs = (operation.parameters ?? []).filter((p: Json) => p.in === "query");
    groups
      .get(tag)
      ?.push(
        `### ${method} ${path}`,
        [operation.summary, operation.description].filter(Boolean).join(". ").replace(/\.*$/, "."),
        `\`\`\`bash\n${curlOf(api, operation)}\n\`\`\``,
        ...(inputs.length
          ? [
              [
                "| Add to the address | What it does |",
                "|---|---|",
                ...inputs.map((p: Json) => `| \`${p.name}\` | ${cell(p.description)} |`),
              ].join("\n"),
            ]
          : []),
      );
  }
  const table = (schema: Json) =>
    [
      "| | Holds | |",
      "|---|---|---|",
      ...Object.entries<Json>(schema.properties).map(
        ([name, s]) => `| \`${name}\` | ${cell(holds(s))} | ${cell(s.description)} |`,
      ),
    ].join("\n");
  const schemas = api.components.schemas;
  return [
    `Every request of the [web API](/docs/web-api), shown with posts. Use \`pages\`, \`events\` or any other kind in place of \`posts\`.`,
    `**Want it in a tool?** Open \`https://contentflurry.com/openapi.json\` in an API tester or a code generator. It's [OpenAPI](https://www.openapis.org/) 3.1. Your own site has one at \`/api/v1/openapi.json\`, with your own fields.`,
    ...[...groups].flatMap(([name, parts]) => [`## ${name}`, ...parts]),
    "## What you get",
    "### An item",
    table(at(api, schemas.posts)),
    "### An image",
    table(at(api, schemas.Image)),
    "### A mistake",
    "Every `code` is in [Error codes](/guides/error-codes).",
    table(at(api, schemas.Problem)),
  ].join("\n\n");
}
