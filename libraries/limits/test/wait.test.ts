import { expect, it } from "vitest";
import { waitFor } from "../src/index.ts";

it("says how long to wait until something may be done again", () => {
  const limit = { most: 2, minutes: 10 };
  const now = "2026-01-01T12:00:00.000Z";
  const at = (minute: number) => `2026-01-01T11:${minute}:00.000Z`;
  expect(waitFor(limit, [], now)).toBeNull();
  expect(waitFor(limit, [at(55)], now)).toBeNull();
  expect(waitFor(limit, [at(55), at(52)], now)).toBe(2 * 60_000);
  expect(waitFor(limit, [at(52), at(55), at(58)], now)).toBe(5 * 60_000);
  // Exactly ten minutes ago is long enough.
  expect(waitFor(limit, [at(50), at(55)], now)).toBeNull();
});
