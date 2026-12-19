import { type Broker, htmlToText, typeNames as plural } from "@contentflurry/core";
import {
  canHold,
  type KindChoice,
  type WordPressSite,
  type WpKind,
} from "@contentflurry/import-wordpress";
import { html } from "hono/html";
import type { Html } from "../html.ts";
import { countOf } from "../role-words.ts";

// Where each content type of an old site goes, such as its books (D-166). Asked before its fields.

/** “Books” becomes “Book”, as a start: whoever imports can change it. */
export const oneOf = (label: string) =>
  label
    .replace(/([^aeiou\s])ies$/i, (all, letter) =>
      /^(mov|ser|cook)/i.test(all) ? all : `${letter}y`,
    )
    .replace(/(ch|sh|x|ss)es$/i, "$1")
    .replace(/([^s])s$/i, "$1")
    .trim()
    .slice(0, 40);
const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** The type that's called one of these. One a plugin brings can have its name in front, as in `shop_book`. */
export function alike(types: readonly string[], ...called: string[]): string | undefined {
  const words = called.map(letters).filter(Boolean);
  const is = (type: string) =>
    words.some((word) => word === letters(type) || word === letters(plural(type)));
  return types.find(is) ?? types.find((t) => t.includes("_") && is(t.slice(t.indexOf("_") + 1)));
}

const holders = (broker: Broker) => Object.keys(broker.types).filter((t) => canHold(broker, t));

/** The question for each, or `null` when the old site only had posts and pages. */
export function typeQuestions(
  broker: Broker,
  site: WordPressSite,
  sent: Record<string, unknown> = {},
): Html | null {
  if (!site.kinds.length) return null;
  const question = (kind: WpKind, i: number) => {
    const { type, label, items } = kind;
    const name = oneOf(label);
    const there = holders(broker);
    const chosen = String(sent[`kindto_${i}`] ?? suggestedFor(broker, kind));
    const title = htmlToText(items[0]?.title?.rendered ?? "");
    const option = (value: string, words: string) =>
      html`<option value="${value}" ${value === chosen ? "selected" : ""}>${words}</option>`;
    return html`<div class="field import-type"><label for="kind-${i}">${label}</label>
      <p class="muted" id="kind-about-${i}">${countOf(items.length, "item")}${title ? `, such as “${title}”` : ""}</p>
      <input type="hidden" name="kind_${i}" value="${type}" />
      <select id="kind-${i}" name="kindto_${i}" aria-describedby="kind-about-${i}">
        ${option("", "Leave them behind")}
        ${option("new", "A new content type")}
        <optgroup label="A content type you have">${there.map((t) => option(`into:${t}`, broker.called(t).many))}</optgroup>
      </select>
      <div class="kind-name"><label for="kind-name-${i}">What is one of them called?</label><input id="kind-name-${i}" name="kindname_${i}" value="${String(sent[`kindname_${i}`] ?? name)}" maxlength="40" /></div></div>`;
  };
  const all = site.kinds.map((kind, i) => [kind, question(kind, i)] as const);
  const [likely, others] = [true, false].map((wanted) =>
    all.filter(([kind]) => kind.wanted === wanted).map(([, asked]) => asked),
  );
  return html`${likely}
    ${others?.length ? html`<details ${likely?.length ? "" : "open"}><summary>${countOf(others.length, "more that visitors", "more that visitors")} couldn't open there</summary>${others}</details>` : ""}`;
}

/** What the question suggests: the type here that's called the same, a new one if visitors could open them, or nothing. */
function suggestedFor(broker: Broker, { type, label, wanted }: WpKind): string {
  const same = alike(holders(broker), type, label, oneOf(label));
  return same ? `into:${same}` : wanted ? "new" : "";
}

/** The answers as they're suggested, for an import that asks nobody, such as one in a terminal. */
export function suggestedTypes(broker: Broker, site: WordPressSite): Map<string, KindChoice> {
  const body = Object.fromEntries(
    site.kinds.flatMap((kind, i) => [
      [`kind_${i}`, kind.type],
      [`kindto_${i}`, suggestedFor(broker, kind)],
      [`kindname_${i}`, oneOf(kind.label)],
    ]),
  );
  // A name that can't be used, such as one taken by a plugin, leaves that type behind.
  const types = new Map<string, KindChoice>();
  for (const [type, choice] of typeAnswers(broker, body).types)
    if (!("add" in choice) || !broker.typeProblem(choice.add)) types.set(type, choice);
  return types;
}

/** A type by what one of them is called: one that's here, or a new one if it can have that name. */
export function namedType(
  broker: Broker,
  called: string,
  among = holders(broker),
): { choice: KindChoice; problem: string | null } {
  const name = called.trim();
  const same = among.find((t) => broker.called(t).one.toLowerCase() === name.toLowerCase());
  return same
    ? { choice: { into: same }, problem: null }
    : { choice: { add: name }, problem: broker.typeProblem(name) };
}

/** What was chosen for each, and why one of the new names can't be used. */
export function typeAnswers(
  broker: Broker,
  body: Record<string, unknown>,
): { types: Map<string, KindChoice>; problem: string | null } {
  const types = new Map<string, KindChoice>();
  let problem: string | null = null;
  for (const [field, type] of Object.entries(body)) {
    if (!/^kind_\d+$/.test(field)) continue;
    const n = field.slice(5);
    const to = String(body[`kindto_${n}`] ?? "");
    if (to.startsWith("into:")) types.set(String(type), { into: to.slice(5) });
    if (to !== "new") continue;
    const { choice, problem: wrong } = namedType(broker, String(body[`kindname_${n}`] ?? ""));
    problem ??= wrong;
    types.set(String(type), choice);
  }
  return { types, problem };
}
