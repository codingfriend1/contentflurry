import { describe, expect, it } from "vitest";
import { formOf } from "../src/forms/form.ts";
import { inputOf, inputsOf, labelOf } from "../src/forms/inputs.ts";
import { f } from "../src/schema/define.ts";

describe("inputs", () => {
  it("says which control each field needs, with its words and limits", () => {
    expect(labelOf("opening_hours")).toBe("Opening hours");
    expect(labelOf("publishedAt")).toBe("Published At");
    const [title, price, size, tags] = inputsOf(
      {
        title: f.text({ required: true, maxLength: 80 }),
        price: f.money({ currency: "USD" }),
        size: f.choice({ s: "Small", l: "Large" }),
        tags: f.reference("tags", { many: true }),
      },
      { title: "Soup", price: 1250, tags: "a" },
    );
    expect(title).toMatchObject({
      control: "text",
      label: "Title",
      value: "Soup",
      maxLength: 80,
      required: true,
    });
    expect(price).toMatchObject({ control: "money", currency: "USD", value: "12.50" });
    expect(size).toMatchObject({ control: "select", value: "", empty: true });
    expect(tags).toMatchObject({ control: "link", to: ["tags"], many: true, value: ["a"] });
  });

  it("shows a few choices side by side once one is always chosen", () => {
    const size = f.choice({ s: "Small", l: "Large" });
    expect(inputOf("size", size, "s", { settled: true }).control).toBe("segmented");
    expect(inputOf("size", size, "x", { settled: true })).toMatchObject({
      control: "select",
      value: "",
    });
  });
});

describe("formOf", () => {
  it("puts fields under their headings, and finds what links to the collection", () => {
    const form = formOf(
      "recipes",
      {
        recipes: {
          drafts: true,
          fields: {
            title: f.text(),
            calories: f.number({ group: "Nutrition" }),
            tags: f.reference("tags", { many: true }),
          },
        },
        tags: { fields: { name: f.text() } },
        comments: { fields: { on: f.reference(["recipes", "pages"]) } },
      },
      (field) => field !== "secret",
    );
    expect(form.groups).toEqual([
      { heading: "", fields: ["title", "tags"] },
      { heading: "Nutrition", fields: ["calories"] },
    ]);
    expect(form.links).toEqual(["tags"]);
    expect(form.linkedFrom).toEqual([
      { collection: "comments", field: "on", many: false, only: false },
    ]);
    expect(form).toMatchObject({ publishing: true, languages: false, audience: false });
  });
});
