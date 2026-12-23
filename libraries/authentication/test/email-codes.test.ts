import { expect, it } from "vitest";
import { EmailCodes } from "../src/index.ts";

it("refuses a second email to one address within a minute, in the app's own words", () => {
  const codes = new EmailCodes({
    codes: undefined as never, // limit counts in memory
    now: () => "2026-12-23T10:00:00.000Z",
    guessed: () => {},
    hash: (text) => `#${text}`,
    refuse: (why, wait) => new Error(`${why}: ${wait}`),
  });
  codes.limit("ana@garden.example", "203.0.113.5");
  expect(() => codes.limit("ana@garden.example", "203.0.113.5")).toThrow("tooMany: a minute");
  // Another address isn't held back by the first.
  expect(() => codes.limit("bo@garden.example", "203.0.113.5")).not.toThrow();
});
