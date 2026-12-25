import { f } from "@contentflurry/collections/schema";
import { describe, expect, it } from "vitest";
import {
  cleanRule,
  isEmptyField,
  looksLike,
  type Rule,
  type RuleWorld,
  ruleFixes,
  ruleProblem,
  ruleSentence,
} from "../src/index.ts";

const types = {
  reviews: {
    fields: {
      title: f.text(),
      rating: f.number(),
      body: f.richText(),
      author: f.reference("people"),
    },
  },
  people: { fields: { bio: f.text() } },
};
const site = { types, allowed: ["reviews", "people"], checksOf: () => ["pictures"] };
const world: RuleWorld = {
  types,
  nameOf: () => undefined,
  says: (check) => `the ${check} must be right`,
  textOf: (value) => (typeof value === "string" ? value : ""),
  live: (type, id) => (type === "people" && id === "p1" ? { bio: "" } : undefined),
  found: () => [{ check: "pictures", fix: "Describe the picture." }],
};
const rule: Rule = {
  type: "reviews",
  when: [{ field: "rating", op: "less", value: 3 }],
  must: [
    { field: "title", op: "longer", value: 5 },
    { field: "author.bio", op: "filled" },
  ],
};

describe("rules", () => {
  it("reads as a sentence, and says what to put right", () => {
    expect(ruleSentence(rule, world)).toBe(
      "When “Rating” is less than 3, “Title” must be longer than 5 letters and “Author”'s “Bio” must be filled in.",
    );
    expect(ruleFixes(rule, { rating: 2, title: "Bad", author: "p1" }, world)).toEqual([
      {
        field: "title",
        fix: "“Title” must be longer than 5 letters, because “Rating” is less than 3.",
      },
      {
        field: "author.bio",
        fix: "“Author”'s “Bio” must be filled in, because “Rating” is less than 3.",
      },
    ]);
    // It doesn't count here.
    expect(ruleFixes(rule, { rating: 4, title: "Bad" }, world)).toEqual([]);
  });

  it("asks the ready-made checks it names", () => {
    const pictures: Rule = { type: "reviews", when: [], must: [{ check: "pictures" }] };
    expect(ruleSentence(pictures, world)).toBe("The pictures must be right.");
    expect(ruleFixes(pictures, {}, world)).toEqual([
      { check: "pictures", fix: "Describe the picture." },
    ]);
    expect(ruleProblem({ ...pictures, must: [{ check: "links" }] }, site)).toBe(
      "reviews has nothing to check for links",
    );
  });

  it("can't be saved when it doesn't fit the fields", () => {
    expect(ruleProblem(rule, site)).toBeNull();
    expect(ruleProblem({ ...rule, type: "pages" }, site)).toBe(
      "the site has no content called pages",
    );
    expect(
      ruleProblem({ ...rule, must: [{ field: "rating", op: "contains", value: "x" }] }, site),
    ).toBe("“Rating” can't be compared that way");
    expect(ruleProblem({ ...rule, must: [{ field: "rating", op: "more" } as never] }, site)).toBe(
      "“Rating” needs a value",
    );
    // A suggestion can leave the value to the owner.
    expect(
      ruleProblem({ ...rule, must: [{ field: "rating", op: "more" } as never] }, site, true),
    ).toBeNull();
    expect(cleanRule({ ...rule, extra: 1 } as Rule)).toEqual(rule);
  });

  it("finds rich text with only a picture in it filled in", () => {
    const picture = { type: "doc", content: [{ type: "image", attrs: { src: "/a.png" } }] };
    expect(isEmptyField(f.richText(), picture, () => "")).toBe(false);
    expect(isEmptyField(f.richText(), { type: "doc", content: [] }, () => "")).toBe(true);
  });

  it("matches patterns at once, however they're written", () => {
    expect(looksLike("@@-#*", "xy-1 and more")).toBe(true);
    expect(looksLike("*.pdf", "a.pdf.doc")).toBe(false);
    expect(looksLike("*a*b", "xxaxxbxb")).toBe(true);
    expect(looksLike("", "")).toBe(true);
    const start = performance.now();
    expect(looksLike(`${"*a".repeat(90)}*b`, "a".repeat(20_000))).toBe(false);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
