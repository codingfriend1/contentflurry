import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { ownerPrincipal } from "@contentflurry/admin";
import {
  type Broker,
  builtInTypes,
  contrastRatio,
  createLogger,
  type Data,
  isContentFlurryError,
  loadConfig,
  type Principal,
  readEnv,
  sharedPlaces,
  type ThemeBlock,
  themeIdProblem,
} from "@contentflurry/core";
import { isThemeSource, maxFontBytes, type RenderResult } from "@contentflurry/render";
import type { ContentType, FieldDef } from "@contentflurry/schema";
import { isCollection, linksTo } from "@contentflurry/schema";
import { createSite, type Site, themeDir } from "@contentflurry/server";
import { markdownToDoc } from "@contentflurry/text";
import { t } from "./messages.ts";
import { pageProblems } from "./page-checks.ts";

type Out = (line: string) => void;

/** Everything the editor can make, so a theme meets all of it. */
const everything = (
  blocks: readonly ThemeBlock[],
) => `An opening paragraph with **bold**, *italic*, \`code\` and [a link](/).

## A heading

- One thing
- Another

1. First
2. Second

### A smaller heading

> Someone said this.

| Name | Number |
| --- | --- |
| One | 1 |

\`\`\`
some code
\`\`\`

::: callout tip
A tip.
:::

::: features
### One
Words about it.

### Two
Words about it.
:::

::: banner
### Come along

[A button](/){.button}
:::
${blocks.map((b) => `\n::: ${b.name}\nFirst words.\n\nLast words.\n:::\n`).join("")}`;

// One dot, the smallest picture there is.
const picture = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** Puts two items of every kind on an empty site: one with everything filled in, and one with the least it can have. */
function addSamples(broker: Broker, owner: Principal, blocks: readonly ThemeBlock[]) {
  const image = broker.images.create(owner, {
    bytes: new Uint8Array(picture),
    filename: "sample.png",
    alt: "A sample picture",
    width: 1,
    height: 1,
  });
  const body = markdownToDoc(everything(blocks));
  const made = new Map<string, { full?: string; paths: string[] }>();

  const value = (field: FieldDef, words: string): unknown => {
    switch (field.kind) {
      case "text":
        if (field.format === "email") return "ada@example.com";
        return field.format ? undefined : words.slice(0, field.maxLength ?? words.length);
      case "richText":
        return body;
      case "number":
        return field.default ?? field.min ?? 3;
      case "boolean":
        return true;
      case "datetime":
        return "2026-01-15T12:00:00.000Z";
      case "choice": {
        const [first] = Object.keys(field.choices);
        return field.many ? [first] : first;
      }
      case "url":
        return "https://example.com/";
      case "media":
        return field.many ? [image.id] : image.id;
      case "reference": {
        const id = add(linksTo(field)[0] ?? "")?.full;
        return id && (field.many ? [id] : id);
      }
      // Only the plugin that has one knows what's in it, so it's as empty as it can be.
      case "json":
        return field.required ? {} : undefined;
      default:
        return undefined;
    }
  };
  const item = (type: string, def: ContentType, full: boolean) => {
    const title = def.titleField ?? "title";
    const slug = (def.one ?? type).toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const data: Data = {};
    for (const [name, field] of Object.entries(def.fields)) {
      if (name === "hideFromSearch") continue;
      const words =
        name === title
          ? full
            ? "A sample with everything filled in, and a title that takes more than one line"
            : "A bare one"
          : "A few sample words.";
      const v =
        field.kind === "slug"
          ? full
            ? `${slug}-full`
            : `${slug}-bare`
          : full || field.required || name === title
            ? value(field, words)
            : undefined;
      if (v !== undefined) data[name] = v;
    }
    const doc = broker.createDraft(owner, type, data);
    // A kind that's never published is there as soon as it's made.
    return broker.plain.has(type) ? doc : broker.publish(owner, doc.id);
  };
  const add = (type: string) => {
    const before = made.get(type);
    const def = broker.types[type];
    if (before || !def || !isCollection(def)) return before;
    const entry: { full?: string; paths: string[] } = { paths: [] };
    // First, so two kinds that name each other don't go on forever.
    made.set(type, entry);
    for (const full of [true, false]) {
      const doc = item(type, def, full);
      if (full) entry.full = doc.id;
      if (def.route)
        entry.paths.push(def.route.replace(/:(\w+)/g, (_, name) => String(doc.data[name] ?? "")));
    }
    return entry;
  };
  const pages: { name: string; path: string }[] = [];
  for (const [type, def] of Object.entries(broker.types)) {
    for (const path of add(type)?.paths ?? [])
      pages.push({ name: broker.kinds.called(type).many, path });
    const list = /^(\/[\w-]+)\/:slug$/.exec(def.route ?? "")?.[1];
    // The ones that come with ContentFlurry have pages of their own for that.
    if (list && !(type in builtInTypes))
      pages.push({ name: t("themeListOf", { type: broker.kinds.called(type).many }), path: list });
  }
  return pages;
}

/** Files that a site would leave out of the theme without a word. */
function leftOut(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((f) => relative(dir, join(dir, f)).split(sep).join("/"))
    .filter((f) => !/(^|\/)(node_modules|\.)/.test(f) && statSync(join(dir, f)).isFile())
    .filter((f) => {
      if (/^fonts\/[\w.-]+\.woff2$/.test(f)) return statSync(join(dir, f)).size > maxFontBytes;
      return (
        !isThemeSource(f) &&
        !/^(package\.json|LICENSE\w*|[\w./-]+\.(md|txt)|.*\.test\.\w+)$/i.test(f)
      );
    });
}

/** Colors that start out too close to read. */
function faintColors({ renderer }: Site): string[] {
  const { options } = renderer.theme;
  return Object.values(options).flatMap((o) => {
    const other = o.kind === "color" && o.contrastWith ? options[o.contrastWith] : undefined;
    if (o.kind !== "color" || other?.kind !== "color") return [];
    const ratio = contrastRatio(o.default, other.default);
    if (ratio >= 4.5) return [];
    return [t("themeFaint", { one: o.label, other: other.label, ratio: ratio.toFixed(1) })];
  });
}

/**
 * Draws every kind of page with the site's theme, on a site of its own with sample content, and checks
 * each. Gives the command's exit code.
 */
export async function testTheme(siteDir: string, out: Out): Promise<number> {
  const folder = resolve(siteDir);
  const { theme } = await loadConfig(folder);
  const dir = themeDir(folder, theme);
  const dataDir = mkdtempSync(join(tmpdir(), "contentflurry-theme-"));
  let site: Site | undefined;
  let failed = 0;
  const say = (result: "checkPassed" | "checkWarned" | "checkFailed", line: string) => {
    if (result === "checkFailed") failed++;
    out(`[${t(result)}] ${line}`);
  };
  try {
    site = await createSite(
      folder,
      readEnv({ CONTENTFLURRY_DATA_DIR: dataDir }),
      createLogger({ sink: () => {} }),
      { confirm: false, outside: false, mail: async () => null },
    );
    const { broker, renderer } = site;
    const owner = broker.principal(ownerPrincipal);
    const draw = async (
      name: string,
      path: string,
      run: () => Promise<RenderResult>,
      status = 200,
    ) => {
      const result = await run();
      const why = result.failure ?? result.error;
      const problems =
        result.status !== status || !result.html
          ? [
              why instanceof Error
                ? why.message
                : String(why ?? t("themeStatus", { status: result.status })),
            ]
          : pageProblems(result.html);
      say(problems.length ? "checkFailed" : "checkPassed", `${name}: ${path}`);
      for (const p of problems) out(`    ${p}`);
    };
    const at = (path: string) => () => renderer.render(path);
    await draw(t("themeEmptyHome"), "/", at("/"));
    const pages = addSamples(broker, owner, renderer.theme.blocks);
    await draw(t("themeHome"), "/", at("/"));
    for (const { name, path } of pages) await draw(name, path, at(path));
    await draw(t("themeSearch"), "/search", () => renderer.renderSearch("sample"));
    await draw(t("themeSearchNone"), "/search", () => renderer.renderSearch("zebra"));
    await draw(t("themeNotFound"), "/not-here", at("/not-here"), 404);

    try {
      const ids = renderer.emails.newest(["posts"], 2);
      const words = { opening: "Hello", footer: "Goodbye", stopUrl: "/subscribe/stop" };
      if ((await renderer.emails.draw(ids, words)) !== null) say("checkPassed", t("themeEmail"));
    } catch (err) {
      say("checkFailed", `${t("themeEmail")}\n    ${err instanceof Error ? err.message : err}`);
    }

    const idProblem = themeIdProblem(site.themes.sources()["theme.json"]);
    if (idProblem) say("checkFailed", idProblem);
    const warn = (line: string) => say("checkWarned", line);
    for (const line of faintColors(site)) warn(line);
    for (const file of leftOut(dir)) warn(t("themeLeftOut", { file }));
    const has = new Set(renderer.theme.places.map((p) => p.id));
    for (const p of sharedPlaces) if (!has.has(p.id)) warn(t("themeNoPlace", { place: p.id }));
    if (!renderer.theme.showsComments) warn(t("themeNoComments"));
  } catch (err) {
    if (!isContentFlurryError(err)) throw err;
    say("checkFailed", `${err.code}: ${err.message}\n    ${t("fixLabel")}: ${err.fix}`);
  } finally {
    site?.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
  out(failed ? t("themeTestFailed", { count: failed }) : t("themeTestPassed"));
  return failed ? 1 : 0;
}
