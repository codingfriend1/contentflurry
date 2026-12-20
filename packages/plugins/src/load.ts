import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { ContentFlurryError, plainIssue, pluralOf } from "@contentflurry/core";
import {
  compileModule,
  type InteractiveParts,
  interactiveFiles,
  readSources,
  runInSandbox,
} from "@contentflurry/render";
import { erasableFields, type TypeDef } from "@contentflurry/schema";
import { infoOf, type LoadedPlugin, manifestSchema } from "./definition.ts";
import { inferPermissions } from "./infer.ts";
import {
  asksFor,
  asksOf,
  docAsk,
  eventProblem,
  type PluginPermission,
  settled,
} from "./permissions.ts";
import { explain, explainSyntax } from "./where.ts";

const require = createRequire(import.meta.url);

/** The file a plugin starts in. With JSX in it, it's a `.tsx`. */
const starts = ["plugin.ts", "plugin.tsx"];
/** Which of a plugin's files it starts in, if it has one. */
export const pluginStart = (files: Record<string, unknown>) => starts.find((file) => files[file]);
export const startOf = (modules: Record<string, string>) =>
  starts.find((file) => `plugin:${file}` in modules) ?? "plugin.ts";

const describeEntry = (start: string) => `
import written from "plugin:${start}";
let plugin = written;
// Permissions may name a setting, whose value is only known on the site.
if (typeof plugin?.permissions === "function") {
  const known = plugin.settings ?? {};
  const asText = { value() { throw new Error("permissions: a setting has to be in there as it is, such as { slug: options.category }"); } };
  const options = new Proxy({}, {
    get(_, name) {
      if (!Object.hasOwn(known, name)) throw new Error(\`permissions: there's no setting called "\${String(name)}"\`);
      return Object.defineProperty({ $option: name }, Symbol.toPrimitive, asText);
    },
  });
  plugin = { ...plugin, permissions: plugin.permissions({ options }) };
}
globalThis.__cf_result = JSON.stringify(plugin ?? {}, (_, it) => (typeof it === "function" ? true : it));
`;

// What a plugin imports. Source in development; the desktop extension ships it already compiled to .js.
let sdk: Record<string, string> | undefined;
function sdkModules(): Record<string, string> {
  const read = (pkg: string, name: string) => {
    const root = join(dirname(require.resolve(`${pkg}/package.json`)), "src");
    const file =
      [`${name}.ts`, `${name}.tsx`].find((f) => existsSync(join(root, f))) ?? `${name}.js`;
    return compileModule(readFileSync(join(root, file), "utf8"), file);
  };
  sdk ??= {
    "@contentflurry/plugin-sdk": read("@contentflurry/plugin-sdk", "index"),
    "preact/jsx-runtime": read("@contentflurry/plugin-sdk", "jsx-runtime"),
    "@contentflurry/schema/f": read("@contentflurry/schema", "f"),
    "@contentflurry/schema/content": read("@contentflurry/schema", "content"),
    "@contentflurry/schema/insights": read("@contentflurry/schema", "insights"),
    "@contentflurry/schema/people": read("@contentflurry/schema", "people"),
  };
  return sdk;
}

/** For a plugin from before 0.24.0, which described its content another way than the settings file. */
const oldTypes =
  "`types` is called `content` now, as in contentflurry.config.ts. Keep each name, and write it as { url, titleField, public, fields } instead of type.collection({ route, title, shown, fields }), without importing `type`";

const noHost = () => {
  throw new Error("Plugins can't call the site while they are being loaded.");
};

function fail(dir: string, reason: string): never {
  throw new ContentFlurryError("CF-PLG001", { dir: basename(dir), reason });
}

/** Whether a path may be part of a plugin's source: code, no tests, nothing outside it. */
export function isPluginSource(path: string): boolean {
  return (
    /^(?:[\w-]+\/)*[\w.-]+\.[jt]sx?$/.test(path) &&
    !path.split("/").includes("..") &&
    !/\.test\./.test(path)
  );
}

/** A plugin folder's source files. */
export const readPluginSources = (dir: string) => readSources(dir, isPluginSource);

/** Read, compile and describe a plugin folder. Runs the plugin once, in the sandbox, to read its manifest. */
export async function loadPlugin(dir: string): Promise<LoadedPlugin> {
  let sources: Record<string, string> = {};
  try {
    sources = readPluginSources(dir);
  } catch (err) {
    fail(dir, (err as Error).message);
  }
  return loadPluginFiles(sources, dir);
}

/**
 * Compile plugin source and read its manifest in the sandbox. `label` names it in errors: the
 * folder, or the version an agent proposed.
 */
export async function loadPluginFiles(
  sources: Record<string, string>,
  label: string,
  version?: string,
): Promise<LoadedPlugin> {
  const dir = label;
  const modules: Record<string, string> = {};
  for (const [rel, text] of Object.entries(sources)) {
    if (!isPluginSource(rel)) continue;
    try {
      modules[`plugin:${rel}`] = compileModule(text, rel);
    } catch (err) {
      fail(dir, explainSyntax(err, rel, sources));
    }
  }
  const begins = starts.filter((file) => `plugin:${file}` in modules);
  if (!begins.length) fail(dir, "there is no plugin.ts or plugin.tsx");
  if (begins.length > 1) fail(dir, "it has both a plugin.ts and a plugin.tsx. Keep one of them");
  Object.assign(modules, sdkModules());
  let interactive: InteractiveParts;
  try {
    interactive = interactiveFiles("plugin", modules);
  } catch (err) {
    fail(dir, `interactive: ${(err as Error).message}`);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(
      await runInSandbox({
        entry: describeEntry(startOf(modules)),
        modules,
        host: noHost,
        input: null,
        kind: "plugin",
      }),
    );
  } catch (err) {
    const reason = explain(err, sources);
    fail(dir, reason.includes('nothing called "type" to import') ? oldTypes : reason);
  }
  if (typeof raw === "object" && raw !== null && "types" in raw) fail(dir, oldTypes);
  const parsed = manifestSchema.safeParse(raw);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    fail(dir, issue ? plainIssue(manifestSchema, issue) : "its definition isn't valid");
  }
  const badEvent = Object.keys(parsed.data.events).map(eventProblem).find(Boolean);
  if (badEvent) fail(dir, `events: ${badEvent}`);
  const own = Object.entries(modules).flatMap(([name, code]) =>
    name.startsWith("plugin:") ? [code] : [],
  );
  const { permissions: written } = parsed.data;
  const { permissions: inferred, doc, unclear } = inferPermissions(own);
  if (unclear && !written.length)
    fail(
      dir,
      `the code picks ${unclear === "people" ? "who" : "a content type"} while it runs, as in \`${unclear}[name]\`, so ContentFlurry can't tell what it needs. Say it in the definition, such as \`permissions: [{ can: ["see"], tables: ["${unclear === "people" ? "members" : "posts"}"] }]\``,
    );
  const { settings } = parsed.data;
  const found = notItsOwn(inferred, parsed.data).map((p) => settled(p, settings));
  const asks = asksFor([...written, ...found], settings);
  if (!Array.isArray(asks)) fail(dir, `permissions: ${asks.problem}`);
  const info = infoOf(parsed.data, [...interactive.parts.keys()]);
  info.permissions = doc ? [docAsk, ...asks] : asks;
  // The address is how a person's items are found, by the site and by the plugin.
  for (const t of Object.values(info.types)) {
    const about = erasableFields(t);
    if (about) Object.assign(t.fields[about.emailField] ?? {}, { indexed: true });
  }
  const both = Object.keys(info.votes).find((name) => Object.hasOwn(info.polls, name));
  if (both) fail(dir, `"${both}" is in both \`votes\` and \`polls\`. Give one another name`);
  const strange = Object.entries(info.webhooks).find(
    ([, h]) => !Object.hasOwn(info.services, h.from),
  );
  if (strange)
    fail(
      dir,
      `webhooks.${strange[0]}: "${strange[1].from}" isn't one of the plugin's \`services\``,
    );
  const prefix = `${info.name.replaceAll("-", "_")}_`;
  const several = pluralOf(prefix.slice(0, -1));
  const badType = Object.keys(info.types).find(
    (t) => !t.startsWith(prefix) && `${t}_` !== prefix && t !== several,
  );
  if (badType)
    fail(
      dir,
      `"${badType}" can't be in \`content\`, which is for what the plugin brings itself. If your site already has it, take it out of \`content\`: the plugin can use it anyway. Otherwise call it "${prefix}${badType}"`,
    );
  const noSlug = Object.entries(info.types).find(
    ([, t]) =>
      t.route &&
      (t.fields.slug?.kind !== "slug" || !t.fields.slug.required || !t.fields.slug.unique),
  )?.[0];
  if (noSlug)
    fail(
      dir,
      `"${noSlug}" has a \`url\`, so it needs slug: f.slug({ from: "title", unique: true, required: true })`,
    );
  if (Object.keys(info.events).some((e) => e.startsWith(`${info.name}:`)))
    fail(dir, "events: a plugin isn't told about its own events");
  const ownEvent = Object.keys(parsed.data.events).find((e) =>
    Object.hasOwn(info.types, e.split(".")[0] ?? ""),
  );
  if (ownEvent)
    fail(
      dir,
      `events: "${ownEvent}" is about the plugin's own data, which isn't announced to any plugin`,
    );
  info.permissions.push(...asksOf(info));
  return {
    dir,
    info,
    modules,
    sources,
    interactive,
    ...(version ? { version } : {}),
  };
}

/** What it needs from others. Its own types need nothing, but what those link to may be the site's. */
function notItsOwn(
  inferred: readonly PluginPermission[],
  { content: own, people }: { content: Record<string, TypeDef>; people: object },
): PluginPermission[] {
  const keepsPeople =
    Object.keys(people).length > 0 || Object.values(own).some((type) => erasableFields(type));
  return inferred.flatMap((p) => {
    let [table = ""] = p.tables;
    if (table === "me") return keepsPeople ? [] : [{ ...p, tables: ["members"] }];
    for (let [type = "", name = ""] = table.split("."); Object.hasOwn(own, type); ) {
      const field = own[type]?.fields[name];
      if (field?.kind !== "reference") return [];
      table = [field.to, ...table.split(".").slice(2)].join(".");
      [type = "", name = ""] = table.split(".");
    }
    return [{ ...p, tables: [table] }];
  });
}

/** Content types the plugins bring, to add to the site's own. */
export function pluginTypes(plugins: readonly LoadedPlugin[]): Record<string, TypeDef> {
  return Object.assign({}, ...plugins.map((p) => p.info.types));
}
