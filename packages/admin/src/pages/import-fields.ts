import { type Broker, typeNames as plural, typeName, type VoteAnswer } from "@contentflurry/core";
import {
  type FieldChoice,
  type FoundField,
  fieldsOf,
  type KindChoice,
  type WordPressSite,
  type WpItem,
} from "@contentflurry/import-wordpress";
import { type FieldDef, pageType } from "@contentflurry/schema";
import { html } from "hono/html";
import { fieldKinds, isFieldKind, kindOf, kindWords } from "../field-kinds.ts";
import type { Html } from "../html.ts";
import { countOf } from "../role-words.ts";

// Where each custom field of an old site goes (D-164). Asked once, before anything is copied.

/** Set by the import itself, or not something to write over. */
const notThese = new Set(["title", "slug", "publishedAt", "parent", "categories", "tags"]);

/** A type a custom field's items are going to, with what it's called. One that's new has no fields of its own yet. */
interface Going {
  name: string;
  fields: Record<string, FieldDef>;
  takes: boolean;
}

/** Where each old type goes. Those left behind aren't there. */
function going(
  broker: Broker,
  site: WordPressSite,
  types: ReadonlyMap<string, KindChoice>,
): { going: Going; items: ReadonlySet<WpItem> }[] {
  const here = (type: string): Going => ({
    name: plural(type).toLowerCase(),
    fields: broker.types[type]?.fields ?? {},
    takes: broker.takesFields(type),
  });
  return [
    { going: here("post"), items: new Set(site.posts) },
    { going: here("page"), items: new Set(site.pages) },
    ...site.kinds.flatMap(({ type, items }) => {
      const choice = types.get(type);
      if (!choice) return [];
      const to =
        "into" in choice
          ? here(choice.into)
          : { name: plural(choice.add).toLowerCase(), fields: pageType("new").fields, takes: true };
      return [{ going: to, items: new Set(items) }];
    }),
  ];
}

/** The fields that everything with this custom field has, so it can go there. */
function places(to: Going[]): [string, FieldDef][] {
  const [first, ...others] = to;
  return Object.entries(first?.fields ?? {}).filter(
    ([name, field]) =>
      !notThese.has(name) &&
      field.kind !== "json" &&
      others.every(({ fields }) => fields[name]?.kind === field.kind),
  );
}

const called = (name: string, field: FieldDef) => field.label ?? typeName(name);
const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Something visitors press that old likes can be added to, such as Reactions' heart. */
export interface LikeAnswer extends VoteAnswer {
  label: string;
}

/** The built-in plugin's, offered also when it isn't on the site yet. */
const heart: LikeAnswer = {
  plugin: "reactions",
  name: "heart",
  value: "yes",
  label: "Hearts in the Reactions plugin",
};

/** What each plugin on the site has for likes. Where there's more than one answer, a count doesn't say which. */
export function likeAnswers(
  plugins: readonly {
    name: string;
    votes: Record<string, { what: string; values: string[]; likes: string[] }>;
  }[],
): LikeAnswer[] {
  const here = plugins.flatMap(({ name: plugin, votes }) =>
    Object.entries(votes).flatMap(([name, { what, values, likes }]) =>
      likes[0] && values.length === 1
        ? [
            {
              plugin,
              name,
              value: likes[0],
              label: `${sentence(what)} in the ${sentence(plugin)} plugin`,
            },
          ]
        : [],
    ),
  );
  return here.some((it) => it.plugin === heart.plugin) ? here : [heart, ...here];
}
const sentence = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1).replaceAll("-", " ");
const answerName = ({ plugin, name }: VoteAnswer) => `${plugin}/${name}`;

/** The question for each field, or `null` when the old site has none. */
export function fieldQuestions(
  broker: Broker,
  site: WordPressSite,
  types: ReadonlyMap<string, KindChoice>,
  presses: readonly LikeAnswer[],
): Html | null {
  const all = going(broker, site, types);
  const { fields } = fieldsOf(
    site,
    all.flatMap(({ items }) => [...items]),
  );
  if (!fields.length) return null;
  /** A field that links to the old site's books says so in its words. */
  const words = (field: FieldDef) => {
    const kind = field.kind === "reference" && site.kinds.find(({ type }) => type === field.to);
    return kind ? `${fieldKinds.reference[0]}: ${kind.label.toLowerCase()}` : kindWords(field);
  };
  const question = (found: FoundField, i: number) => {
    const { key, field, items, example, wanted, fits, likes } = found;
    const to = all
      .filter((one) => items.some((item) => one.items.has(item)))
      .map((one) => one.going);
    const there = places(to);
    const same = there.find(
      ([name, f]) =>
        letters(name) === letters(key) || letters(called(name, f)) === letters(field.label),
    );
    // The one that's called the same, such as likes for likes.
    const press =
      likes && !same
        ? (presses.find(({ name }) => key.toLowerCase().includes(name)) ?? presses[0])
        : undefined;
    const suggested = same?.[0] ?? (there.some(([name]) => name === fits) ? fits : undefined);
    const kind = kindOf(field);
    // Any text can hold what's there. What it looks like comes first.
    const kinds = [...new Set([kind, "text", "long", "rich"] as const)];
    return html`<div class="field"><label for="field-${i}">${field.label}</label>
      <p class="muted" id="field-about-${i}">In ${countOf(items.length, "item")}${example ? `, such as “${example}”` : ""}</p>
      <input type="hidden" name="field_${i}" value="${key}" />
      <select id="field-${i}" name="to_${i}" aria-describedby="field-about-${i}">
        <option value="">Leave it behind</option>
        ${
          likes
            ? html`<optgroup label="What visitors press">${presses.map((it) => html`<option value="votes:${answerName(it)}" ${it === press ? "selected" : ""}>${it.label}</option>`)}</optgroup>`
            : ""
        }
        ${
          to.every(({ takes }) => takes)
            ? html`<optgroup label="A new field on ${to.map(({ name }) => name).join(" and ")}">
          ${kinds.map((k) => html`<option value="new:${k}" ${wanted && !suggested && !press && k === kind ? "selected" : ""}>New: ${k === kind ? words(field) : fieldKinds[k][0]}</option>`)}
        </optgroup>`
            : ""
        }
        ${
          there.length
            ? html`<optgroup label="A field you have, where it's empty">${there.map(([name, f]) => html`<option value="into:${name}" ${name === suggested ? "selected" : ""}>${called(name, f)}</option>`)}</optgroup>`
            : ""
        }
      </select></div>`;
  };
  const asked = fields.map((found, i) => [found, question(found, i)] as const);
  const [likely, others] = [true, false].map((wanted) =>
    asked.filter(([found]) => found.wanted === wanted).map(([, question]) => question),
  );
  return html`${likely}
    ${others?.length ? html`<details ${likely?.length ? "" : "open"}><summary>${countOf(others.length, "more that looks", "more that look")} like a plugin's own notes</summary>${others}</details>` : ""}`;
}

/** What was chosen for each. */
export function fieldAnswers(
  site: WordPressSite,
  body: Record<string, unknown>,
  presses: readonly LikeAnswer[],
): Map<string, FieldChoice> {
  const answers = new Map<string, FieldChoice>();
  const found = new Map(fieldsOf(site).fields.map((f) => [f.key, f.field]));
  for (const [name, key] of Object.entries(body)) {
    const field = name.startsWith("field_") ? found.get(String(key)) : undefined;
    if (!field) continue;
    const [way, to = ""] = String(body[`to_${name.slice(6)}`] ?? "").split(":");
    const press = way === "votes" && presses.find((it) => answerName(it) === to);
    if (press) {
      const { label: _, ...votes } = press;
      answers.set(String(key), { votes });
    }
    if (way === "into") answers.set(String(key), { into: to });
    if (way === "new" && isFieldKind(to))
      answers.set(String(key), {
        add: to === kindOf(field) ? field : fieldKinds[to][2]({ label: field.label }),
      });
  }
  return answers;
}
