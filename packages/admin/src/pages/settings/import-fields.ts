import {
  type Broker,
  type CountedEvent,
  type EventName,
  oneOf,
  pageType,
  typeNames as plural,
  typeName,
} from "@contentflurry/core";
import {
  type FieldChoice,
  type FoundField,
  fieldsOf,
  type KindChoice,
  optionsOf,
  type WordPressSite,
  type WpItem,
} from "@contentflurry/import-wordpress";
import type { FieldDef } from "@contentflurry/schema";
import { html } from "hono/html";
import { fieldKinds, isFieldKind, kindOf, kindWords } from "../../field-kinds.ts";
import type { Html } from "../../html.ts";
import { countOf } from "../../role-words.ts";
import { alike, namedType } from "./import-types.ts";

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
    takes: broker.fields.takes(type),
  });
  return [
    { going: here("posts"), items: new Set(site.posts) },
    { going: here("pages"), items: new Set(site.pages) },
    { going: here("categories"), items: new Set(site.categories) },
    { going: here("tags"), items: new Set(site.tags) },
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
interface LikeAnswer extends EventName {
  label: string;
}

/** The built-in plugin's, offered also when it isn't on the site yet. */
const heart: LikeAnswer = {
  plugin: "reactions",
  name: "hearts",
  label: "Hearts in the Reactions plugin",
};

/** What visitors press, by name. Not what has choices, since a count doesn't say which. */
export const pressed = (events: Readonly<Record<string, CountedEvent>>) =>
  Object.entries(events).filter(([, { onePer, choices }]) => onePer && !choices);

/** What visitors press in each plugin on the site. */
export function likeAnswers(
  plugins: readonly {
    name: string;
    insights: Readonly<Record<string, CountedEvent>>;
  }[],
): LikeAnswer[] {
  const here = plugins.flatMap(({ name: plugin, insights }) =>
    pressed(insights).map(([name, { label }]) => ({
      plugin,
      name,
      label: `${sentence(label)} in the ${sentence(plugin)} plugin`,
    })),
  );
  return here.some((it) => it.plugin === heart.plugin) ? here : [heart, ...here];
}
const sentence = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1).replaceAll("-", " ");
const answerName = ({ plugin, name }: EventName) => `${plugin}/${name}`;

/** Whether an item of this type needs a title and an address, and nothing else. */
const needsOnlyTitle = (broker: Broker, type: string): boolean => {
  const def = broker.types[type];
  return (
    broker.fields.takes(type) &&
    (def?.titleField ?? "title") === "title" &&
    Object.entries(def?.fields ?? {}).every(
      ([name, f]) => !f.required || name === "title" || name === "slug",
    )
  );
};

/** The types that what's chosen in a field can become: all they need is a title. */
const linkable = (broker: Broker, from: Going[] = []): string[] =>
  Object.keys(broker.types).filter(
    (type) =>
      type !== "posts" &&
      type !== "pages" &&
      needsOnlyTitle(broker, type) &&
      from.every(({ name }) => name !== plural(type).toLowerCase()),
  );

/** Where a field can go, and where the question suggests. */
function aboutField(
  broker: Broker,
  site: WordPressSite,
  all: ReturnType<typeof going>,
  found: FoundField,
  presses: readonly LikeAnswer[],
) {
  const { key, field, items, wanted, fits, likes } = found;
  const to = all.filter((one) => items.some((item) => one.items.has(item))).map((one) => one.going);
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
  const into = same?.[0] ?? (there.some(([name]) => name === fits) ? fits : undefined);
  const kind = kindOf(field);
  // What a theme or plugin sorted things by was a list of its own there too, like categories.
  const options = optionsOf(site, found);
  const group = Boolean(site.groups?.[key]?.length);
  const types = options ? linkable(broker, to) : [];
  const sameType = alike(types, key, field.label);
  const described = options?.some((one) => one.excerpt?.rendered.trim());
  /** Each way to link to a type. One without an excerpt says where the descriptions go. */
  const linksTo = (type: string): [string, string][] => {
    const fields = Object.entries(broker.types[type]?.fields ?? {});
    if (!described || fields.some(([name]) => name === "excerpt"))
      return [[`link:${type}`, plural(type)]];
    const long = fields.filter(
      ([name, f]) =>
        !notThese.has(name) && (f.kind === "richText" || (f.kind === "text" && f.multiline)),
    );
    return [
      ...long.map(([name, f]): [string, string] => [
        `link:${type}>${name}`,
        `${plural(type)}, with each description in “${called(name, f)}”`,
      ]),
      [`link:${type}`, `${plural(type)}, without the descriptions`],
    ];
  };
  const suggested = press
    ? `event:${answerName(press)}`
    : into
      ? `into:${into}`
      : !wanted
        ? ""
        : group
          ? sameType
            ? (linksTo(sameType)[0]?.[0] ?? "link")
            : "link"
          : `new:${kind}`;
  return { to, there, kind, options, types, linksTo, suggested };
}

/** The answers as they're suggested, for an import that asks nobody, such as one in a terminal. */
export function suggestedFields(
  broker: Broker,
  site: WordPressSite,
  types: ReadonlyMap<string, KindChoice>,
  presses: readonly LikeAnswer[],
): Map<string, FieldChoice> {
  const all = going(broker, site, types);
  const { fields } = fieldsOf(
    site,
    all.flatMap(({ items }) => [...items]),
  );
  const body = Object.fromEntries(
    fields.flatMap((found, i) => [
      [`field_${i}`, found.key],
      [`to_${i}`, aboutField(broker, site, all, found, presses).suggested],
      [`fieldname_${i}`, oneOf(found.field.label)],
    ]),
  );
  const answers = fieldAnswers(broker, site, body, presses);
  // A list whose name can't be used is left behind, as a type is.
  if (answers.problem)
    for (const [key, choice] of answers.fields)
      if ("link" in choice && "add" in choice.link && broker.kinds.nameProblem(choice.link.add))
        answers.fields.delete(key);
  return answers.fields;
}

/** The question for each field, or `null` when the old site has none. */
export function fieldQuestions(
  broker: Broker,
  site: WordPressSite,
  types: ReadonlyMap<string, KindChoice>,
  presses: readonly LikeAnswer[],
  sent: Record<string, unknown> = {},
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
    const { key, field, items, example, likes } = found;
    const { to, there, kind, options, types, linksTo, suggested } = aboutField(
      broker,
      site,
      all,
      found,
      presses,
    );
    const chosen = typeof sent[`to_${i}`] === "string" ? String(sent[`to_${i}`]) : suggested;
    const option = (value: string, says: string) =>
      html`<option value="${value}" ${value === chosen ? "selected" : ""}>${says}</option>`;
    // Any text can hold what's there. What it looks like comes first.
    const kinds = [...new Set([kind, "text", "long", "rich"] as const)];
    return html`<div class="field import-type"><label for="field-${i}">${field.label}</label>
      <p class="muted" id="field-about-${i}">In ${countOf(items.length, "item")}${example ? `, such as “${example}”` : ""}</p>
      <input type="hidden" name="field_${i}" value="${key}" />
      <select id="field-${i}" name="to_${i}" aria-describedby="field-about-${i}">
        ${option("", "Leave it behind")}
        ${
          likes
            ? html`<optgroup label="What visitors press">${presses.map((it) => option(`event:${answerName(it)}`, it.label))}</optgroup>`
            : ""
        }
        ${
          to.every(({ takes }) => takes)
            ? html`<optgroup label="A new field on ${to.map(({ name }) => name).join(" and ")}">
          ${kinds.map((k) => option(`new:${k}`, `New: ${k === kind ? words(field) : fieldKinds[k][0]}`))}
        </optgroup>`
            : ""
        }
        ${
          options && to.every(({ takes }) => takes)
            ? html`<optgroup label="A list of its own, which ${to.map(({ name }) => name).join(" and ")} link to">
          ${option("link", `A new content type, with ${countOf(options.length, "item")} to choose from`)}
          ${types.map((t) => linksTo(t).map(([value, says]) => option(value, says)))}
        </optgroup>`
            : ""
        }
        ${
          there.length
            ? html`<optgroup label="A field you have, where it's empty">${there.map(([name, f]) => option(`into:${name}`, called(name, f)))}</optgroup>`
            : ""
        }
      </select>${options ? html`<div class="kind-name"><label for="field-name-${i}">What is one of them called?</label><input id="field-name-${i}" name="fieldname_${i}" value="${String(sent[`fieldname_${i}`] ?? oneOf(field.label))}" maxlength="40" aria-describedby="field-name-about-${i}" /><small id="field-name-about-${i}" class="muted">Such as “Genre”. Each gets a page that lists what links to it, and you add more under <strong>Content</strong>, the way you do with categories.</small></div>` : ""}</div>`;
  };
  const asked = fields.map((found, i) => [found, question(found, i)] as const);
  const [likely, others] = [true, false].map((wanted) =>
    asked.filter(([found]) => found.wanted === wanted).map(([, question]) => question),
  );
  return html`${likely}
    ${
      others?.length
        ? html`<details ${likely?.length ? "" : "open"}>
      <summary>${countOf(others.length, "more that looks", "more that look")} like a plugin's own notes</summary>${others}</details>`
        : ""
    }`;
}

/** What was chosen for each, and why one of the new content types can't have its name. */
export function fieldAnswers(
  broker: Broker,
  site: WordPressSite,
  body: Record<string, unknown>,
  presses: readonly LikeAnswer[],
): { fields: Map<string, FieldChoice>; problem: string | null } {
  let problem: string | null = null;
  const answers = new Map<string, FieldChoice>();
  const found = new Map(fieldsOf(site).fields.map((f) => [f.key, f.field]));
  for (const [name, key] of Object.entries(body)) {
    const field = name.startsWith("field_") ? found.get(String(key)) : undefined;
    if (!field) continue;
    const n = name.slice(6);
    const [way, to = ""] = String(body[`to_${n}`] ?? "").split(":");
    const press = way === "event" && presses.find((it) => answerName(it) === to);
    if (press) {
      const { label: _, ...event } = press;
      answers.set(String(key), { event });
    }
    if (way === "into") answers.set(String(key), { into: to });
    if (way === "link") {
      const [type = "", about] = to.split(">");
      const { choice, problem: wrong } = type
        ? { choice: { into: type }, problem: null }
        : namedType(broker, String(body[`fieldname_${n}`] ?? ""), linkable(broker));
      problem ??= wrong;
      answers.set(String(key), { link: choice, ...(about ? { about } : {}) });
    }
    if (way === "new" && isFieldKind(to))
      answers.set(String(key), {
        add: to === kindOf(field) ? field : fieldKinds[to][2]({ label: field.label }),
      });
  }
  return { fields: answers, problem };
}
