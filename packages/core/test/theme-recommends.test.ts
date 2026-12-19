import { describe, expect, it } from "vitest";
import { parseThemeBlocks, parseThemeRecommends, themeIdProblem } from "../src/index.ts";

describe("theme recommendations", () => {
  it("reads types and plugins a theme suggests, and drops anything malformed", () => {
    const json = JSON.stringify({
      recommends: {
        types: [
          { id: "book", label: "Books", why: "The home page shows a shelf of books" },
          { id: "Bad Id!", label: "Nope" },
          "not an object",
        ],
        pages: [{ id: "books", label: "Books" }, { id: "/no" }],
        plugins: [{ id: "reading-time" }, { id: "x".repeat(80) }],
      },
    });
    expect(parseThemeRecommends(json)).toEqual({
      types: [{ id: "book", label: "Books", why: "The home page shows a shelf of books" }],
      pages: [{ id: "books", label: "Books", why: "" }],
      plugins: [{ id: "reading-time", label: "reading-time", why: "" }],
    });
    expect(parseThemeRecommends("{")).toEqual({ types: [], pages: [], plugins: [] });
    expect(parseThemeRecommends(undefined)).toEqual({ types: [], pages: [], plugins: [] });
  });
});

it("reads a theme's own blocks, and leaves out what can't be one", () => {
  const blocks = {
    "key-points": { label: "Key points", hint: "In short", start: ["heading", "list", "script"] },
    bare: {},
    callout: { label: "Mine" },
    "Not a name": {},
  };
  expect(parseThemeBlocks(JSON.stringify({ blocks }))).toEqual([
    { name: "key-points", label: "Key points", hint: "In short", start: ["heading", "list"] },
    { name: "bare", label: "Bare", hint: "From your theme", start: ["text"] },
  ]);
  expect(parseThemeBlocks("{")).toEqual([]);
  expect(parseThemeBlocks('{"blocks": "x"}')).toEqual([]);
});

it("says why a theme's id can't be used, and nothing when there's none or it's fine", () => {
  expect(themeIdProblem('{"id":"my-theme"}')).toContain('"my-theme" can\'t be used');
  expect(themeIdProblem('{"id":7}')).toContain("7 can't be used");
  for (const fine of ['{"id":"harbor"}', "{}", "null", "{", undefined])
    expect(themeIdProblem(fine)).toBeNull();
});
