import { expect, it } from "vitest";
import { type FieldDef, f } from "../src/schema/define.ts";
import { check } from "../src/validation/validate.ts";

const every: [FieldDef, ...unknown[]][] = [
  [f.text({ required: true, maxLength: 3 }), "", null, 5, "long one"],
  [f.text({ format: "timeZone" } as never), "Mars/Base", 4],
  [f.richText({ required: true }), null, "words", { type: "p" }, { type: "doc", content: [{}] }],
  [f.slug({ required: true }), "", "Not This", 4],
  [f.number({ min: 2, max: 5 }), "x", 1, 9, Number.NaN, [1]],
  [f.int(), 1.5, "x"],
  [f.money({ currency: "USD", min: 100 }), 5, 1.5, "x"],
  [f.boolean(), "yes", 1],
  [f.datetime(), "tomorrow", 5],
  [f.choice({ l: "Left", r: "Right" }), "up", 5],
  [f.choice({ l: "Left", r: "Right" }, { many: true }), "l", ["up"], [5]],
  [
    f.url({ https: true, maxLength: 30 }),
    "http://a.example",
    5,
    `https://a.example/${"x".repeat(30)}`,
  ],
  [f.url(), "javascript:alert(1)", 5],
  [f.media(), "nope", 5],
  [f.media({ many: true }), "nope", ["nope"], [5]],
  [f.reference("posts", { required: true }), null, "nope"],
  [f.reference("posts", { many: true }), "nope", ["nope"]],
  [f.json({ required: true }), undefined, () => 1],
];
it("says what's wrong in a plain sentence, for every kind of field and mistake", () => {
  const said = every.flatMap(([field, ...values]) =>
    values.map((v) => {
      const { problems } = check({ size: { ...field, label: "Size" } }, { size: v });
      expect(problems, JSON.stringify([field, v])).toHaveLength(1);
      return problems[0]?.problem ?? "";
    }),
  );
  for (const one of said) {
    expect(one).toMatch(/^[A-Z“].*Size.*\.$/);
    expect(one).not.toMatch(/invalid|expected|received|too (small|big)|undefined|NaN/i);
  }
});
