import { expect, it } from "vitest";
import { docToMarkdown, markdownToDoc } from "../src/index.ts";

// Text goes from the editor to Markdown and back all the time: for Claude, for the API, and for
// anyone who writes that way. Any mix of pieces has to come back as it was.

const inline = [
  "plain words",
  "**bold**",
  "*slanted*",
  "***both***",
  "`code * here`",
  "[a link](/about)",
  "[**bold link**](https://example.com/a_b)",
  "2 * 3 * 4",
  "snake_case_name",
  "1. not a list",
  "# not a heading",
  "a \\| pipe",
  "less < more & so on",
  "~~gone~~",
  "back\\\\slash",
];
const blocks = [
  "## A heading",
  "- one\n- two\n  - deeper\n- three",
  "1. first\n2. second",
  "> A quote\n>\n> in two parts",
  "```js\nconst a = '**not bold**';\n```",
  "---",
  "| a | b |\n| --- | --- |\n| 1 | **2** |",
  "::: callout tip\nMind the **step**.\n\n- one\n:::",
];

/** The same numbers every time, so a failure can be looked at again. */
function numbers(seed: number) {
  let n = seed;
  return (max: number) => {
    n = (n * 1103515245 + 12345) % 2147483648;
    return Math.floor((n / 2147483648) * max);
  };
}

it("keeps any mix of text and blocks through Markdown and back", () => {
  for (let seed = 1; seed <= 400; seed++) {
    const next = numbers(seed);
    const pick = (list: string[]) => list[next(list.length)] as string;
    const text = Array.from({ length: 2 + next(5) }, () =>
      next(2)
        ? Array.from({ length: 1 + next(4) }, () => pick(inline)).join(next(2) ? " " : ", ")
        : pick(blocks),
    ).join("\n\n");
    const doc = markdownToDoc(text);
    expect(markdownToDoc(docToMarkdown(doc)), `number ${seed}:\n${text}`).toEqual(doc);
  }
});
