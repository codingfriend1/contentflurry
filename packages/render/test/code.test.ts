import { codeParts } from "@contentflurry/schema/code";
import { describe, expect, it } from "vitest";

const marked = (code: string, language: string) =>
  codeParts(code, language)
    .filter(([kind, text]) => kind !== "text" && text.trim())
    .map(([kind, text]) => `${kind} ${text}`);

describe("codeParts", () => {
  it("marks comments, keywords, strings and calls", () => {
    expect(marked('const a = find("soup"); // quick', "ts")).toEqual([
      "keyword const",
      "function find",
      'string "soup"',
      "comment // quick",
    ]);
  });

  it("tells tags from types, and reads the words between tags as words", () => {
    expect(marked("<p>Don't leave for {name} in a hurry</p>", "tsx")).toEqual([
      "tag <p",
      "tag </p",
    ]);
    expect(marked("Record<string, Item>", "ts")).toEqual([]);
    expect(marked('<a href="https://example.com">Go</a>', "tsx")).toEqual([
      "tag <a",
      "property href",
      'string "https://example.com"',
      "tag </a",
    ]);
  });

  it("knows commands, JSON and styles", () => {
    expect(marked('curl -H "Authorization: Bearer KEY" https://example.com', "bash")).toEqual([
      "function curl",
      "property -H",
      'string "Authorization: Bearer KEY"',
    ]);
    expect(marked('{ "minutes": 20, "live": true }', "json")).toEqual([
      'property "minutes"',
      "number 20",
      'property "live"',
      "keyword true",
    ]);
    expect(marked(".card { color: red; /* warm */ }", "css")).toEqual([
      "property color",
      "comment /* warm */",
    ]);
  });

  it("never changes the code, whatever it is", () => {
    for (const code of [
      "",
      "`open",
      "<",
      "a > b && c < d",
      "/* never closed",
      "'\"`<>{}",
      "é 🍲\n\n",
    ])
      for (const language of ["tsx", "bash", "json", "css", "cobol", "constructor", ""])
        expect(
          codeParts(code, language)
            .map(([, text]) => text)
            .join(""),
        ).toBe(code);
  });

  it("reads a long text quickly", () => {
    const start = performance.now();
    for (const code of [
      "<p>".repeat(6000),
      "x>".repeat(9000),
      "}".repeat(19_000),
      "a ".repeat(9999),
    ])
      codeParts(code, "tsx");
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it("reads text without spaces quickly, such as an image inside CSS", () => {
    const started = performance.now();
    for (const language of ["css", "ts", "json", "bash"])
      for (const piece of ["a", "a-", "/*"])
        codeParts(piece.repeat(19_000 / piece.length), language);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
