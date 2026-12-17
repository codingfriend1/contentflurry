import { type Broker, typeNames as plural, typeName } from "@contentflurry/core";
import {
  type FieldChoice,
  type FoundField,
  fieldsOf,
  type WordPressSite,
} from "@contentflurry/import-wordpress";
import type { FieldDef } from "@contentflurry/schema";
import { html } from "hono/html";
import { fieldKinds, isFieldKind, kindOf, kindWords } from "../field-kinds.ts";
import type { Html } from "../html.ts";
import { countOf } from "../role-words.ts";

// Where each custom field of an old site goes (D-164). Asked once, before anything is copied.

/** Set by the import itself, or not something to write over. */
const notThese = new Set(["title", "slug", "publishedAt", "parent", "categories", "tags"]);

/** The fields that everything with this custom field has, so it can go there. */
function places(broker: Broker, types: string[]): [string, FieldDef][] {
  const [first = "", ...others] = types;
  return Object.entries(broker.types[first]?.fields ?? {}).filter(
    ([name, field]) =>
      !notThese.has(name) &&
      field.kind !== "json" &&
      others.every((type) => broker.types[type]?.fields[name]?.kind === field.kind),
  );
}

const typesOf = (site: WordPressSite, found: FoundField) => [
  ...(found.items.some((item) => site.posts.includes(item)) ? ["post"] : []),
  ...(found.items.some((item) => site.pages.includes(item)) ? ["page"] : []),
];

const called = (name: string, field: FieldDef) => field.label ?? typeName(name);
const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** The question for each field, or `null` when the old site has none. */
export function fieldQuestions(broker: Broker, site: WordPressSite): Html | null {
  const { fields } = fieldsOf(site);
  if (!fields.length) return null;
  const question = (found: FoundField, i: number) => {
    const { key, field, items, example, wanted, fits } = found;
    const types = typesOf(site, found);
    const there = places(broker, types);
    const same = there.find(
      ([name, f]) =>
        letters(name) === letters(key) || letters(called(name, f)) === letters(field.label),
    );
    const suggested = same?.[0] ?? (there.some(([name]) => name === fits) ? fits : undefined);
    const kind = kindOf(field);
    // Any text can hold what's there. What it looks like comes first.
    const kinds = [...new Set([kind, "text", "long", "rich"] as const)];
    return html`<div class="field"><label for="field-${i}">${field.label}</label>
      <p class="muted" id="field-about-${i}">In ${countOf(items.length, "post or page", "posts and pages")}${example ? `, such as “${example}”` : ""}</p>
      <input type="hidden" name="field_${i}" value="${key}" />
      <select id="field-${i}" name="to_${i}" aria-describedby="field-about-${i}">
        <option value="">Leave it behind</option>
        <optgroup label="A new field on ${types.map((type) => plural(type).toLowerCase()).join(" and ")}">
          ${kinds.map((k) => html`<option value="new:${k}" ${wanted && !suggested && k === kind ? "selected" : ""}>New: ${k === kind ? kindWords(field) : fieldKinds[k][0]}</option>`)}
        </optgroup>
        ${
          there.length
            ? html`<optgroup label="A field you have, where it's empty">${there.map(([name, f]) => html`<option value="into:${name}" ${name === suggested ? "selected" : ""}>${called(name, f)}</option>`)}</optgroup>`
            : ""
        }
      </select></div>`;
  };
  const all = fields.map((found, i) => [found, question(found, i)] as const);
  const [likely, others] = [true, false].map((wanted) =>
    all.filter(([found]) => found.wanted === wanted).map(([, asked]) => asked),
  );
  return html`${likely}
    ${others?.length ? html`<details ${likely?.length ? "" : "open"}><summary>${countOf(others.length, "more that looks", "more that look")} like a plugin's own notes</summary>${others}</details>` : ""}`;
}

/** What was chosen for each. */
export function fieldAnswers(
  site: WordPressSite,
  body: Record<string, unknown>,
): Map<string, FieldChoice> {
  const answers = new Map<string, FieldChoice>();
  const found = new Map(fieldsOf(site).fields.map((f) => [f.key, f.field]));
  for (const [name, key] of Object.entries(body)) {
    const field = name.startsWith("field_") ? found.get(String(key)) : undefined;
    if (!field) continue;
    const [way, to = ""] = String(body[`to_${name.slice(6)}`] ?? "").split(":");
    if (way === "into") answers.set(String(key), { into: to });
    if (way === "new" && isFieldKind(to))
      answers.set(String(key), {
        add: to === kindOf(field) ? field : fieldKinds[to][2]({ label: field.label }),
      });
  }
  return answers;
}
