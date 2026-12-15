import { describe, expect, it } from "vitest";
import { parseThemeRecommends } from "../src/index.ts";

describe("theme recommendations", () => {
  it("reads types and plugins a theme suggests, and drops anything malformed", () => {
    const json = JSON.stringify({
      recommends: {
        types: [
          { id: "book", label: "Books", why: "The home page shows a shelf of books" },
          { id: "Bad Id!", label: "Nope" },
          "not an object",
        ],
        plugins: [{ id: "reading-time" }, { id: "x".repeat(80) }],
      },
    });
    expect(parseThemeRecommends(json)).toEqual({
      types: [{ id: "book", label: "Books", why: "The home page shows a shelf of books" }],
      plugins: [{ id: "reading-time", label: "reading-time", why: "" }],
    });
    expect(parseThemeRecommends("{")).toEqual({ types: [], plugins: [] });
    expect(parseThemeRecommends(undefined)).toEqual({ types: [], plugins: [] });
  });
});
