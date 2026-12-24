import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isPluginKind } from "@contentflurry/core";
import { type ContentType, type FieldDef, linksTo } from "@contentflurry/schema";

export const typesName = "contentflurry-types.d.ts";

const key = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));
/** `case_studies` → `CaseStudies`. Two kinds can't get the same one: `_` is part of it where it has to be. */
const called = (type: string) =>
  type
    .replaceAll(".", "_")
    .replace(
      /(^|_+)([a-z])/g,
      (_, gap: string, letter: string) =>
        "_".repeat(Math.max(gap.length - 1, 0)) + letter.toUpperCase(),
    );

function holds(field: FieldDef): string {
  const many = (one: string) => ("many" in field && field.many ? `${one}[]` : one);
  switch (field.kind) {
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "richText":
      return "object";
    case "json":
      return "unknown";
    case "choice": {
      const one =
        Object.keys(field.choices)
          .map((c) => JSON.stringify(c))
          .join(" | ") || "string";
      return field.many ? `(${one})[]` : one;
    }
    default:
      return many("string");
  }
}

/** One line of words for people, safe inside a comment. */
const note = (text: string | undefined) =>
  text ? `      /** ${text.replace(/\s+/g, " ").replaceAll("*/", "* /")} */\n` : "";

/** TypeScript for every kind of content a site has, so an editor suggests and checks their fields. */
export function typesFile(types: Readonly<Record<string, ContentType>>): string {
  const names = Object.keys(types).sort();
  const used = new Map<string, string>();
  for (const type of names) {
    let name = called(type);
    for (let n = 2; [...used.values()].includes(name); n++) name = `${called(type)}${n}`;
    used.set(type, name);
  }
  const one = (type: string, name = type) => `${key(name)}: ${used.get(type)};`;
  const ofPlugins = Map.groupBy(names.filter(isPluginKind), (type) => type.split(".")[1] ?? "");
  const plugins = [...ofPlugins].map(
    ([plugin, its]) =>
      `    ${key(plugin)}: {\n${its.map((type) => `      ${one(type, type.split(".")[2])}\n`).join("")}    };\n`,
  );
  const kinds = names.map((type) => {
    const def = types[type] as ContentType;
    const fields = Object.entries(def.fields).map(
      ([name, field]) =>
        `${note([field.label, field.sensitive ? "Sensitive: themes never get it, and a plugin needs permission for it." : ""].filter(Boolean).join(". ") || undefined)}      ${key(name)}${field.required ? "" : "?"}: ${holds(field)};\n`,
    );
    const links = Object.entries(def.fields).flatMap(([name, field]) => {
      if (field.kind !== "reference") return [];
      // A link to one of several types holds an item of any of them.
      const to = linksTo(field).filter((t) => used.has(t));
      if (!to.length) return [];
      const item = to.map((t) => `Item<${used.get(t)}>`).join(" | ");
      return `      ${key(name)}: ${field.many ? `(${item})[]` : `${item} | null`};\n`;
    });
    return `  interface ${used.get(type)} extends Kind {
    fields: {
${fields.join("")}    };
    links: {
${links.join("")}    };
    url: ${def.route ? "string" : "null"};
  }
`;
  });
  return `// Every kind of content this site has, for code editors. \`npx contentflurry types\` writes it, and
// \`contentflurry dev\` keeps it up to date, so changes made here are lost.
import "@contentflurry/schema/content";

declare module "@contentflurry/schema/content" {
${kinds.join("\n")}
  interface Kinds {
${names
  .filter((type) => !isPluginKind(type))
  .map((type) => `    ${one(type)}\n`)
  .join("")}  }
${plugins.length ? `\n  interface PluginKinds {\n${plugins.join("")}  }\n` : ""}}
`;
}

/** Write it, if it says something else. Returns whether it did. */
export function writeTypes(siteDir: string, types: Readonly<Record<string, ContentType>>): boolean {
  const file = join(siteDir, typesName);
  const text = typesFile(types);
  if (existsSync(file) && readFileSync(file, "utf8") === text) return false;
  writeFileSync(file, text);
  return true;
}

/** Whether the site's own tsconfig.json leaves the file out, so its editor doesn't know the types. */
export function leftOut(siteDir: string): boolean {
  const file = join(siteDir, "tsconfig.json");
  return existsSync(file) && !readFileSync(file, "utf8").includes(typesName);
}
