import { expect, it } from "vitest";
import { nextRun } from "../src/index.ts";

it.each([
  [
    "later today",
    { every: "day", at: "08:00" },
    "2026-12-15T12:00:00Z",
    "2026-12-15T13:00:00.000Z",
  ],
  [
    "tomorrow, when it's that time now",
    { every: "day", at: "08:00" },
    "2026-12-15T13:00:00Z",
    "2026-12-16T13:00:00.000Z",
  ],
  [
    "next week",
    { every: "week", on: "tuesday", at: "06:00" },
    "2026-12-15T12:00:00Z",
    "2026-12-22T11:00:00.000Z",
  ],
  ["the next full hour", { every: "hour" }, "2026-12-15T12:00:00Z", "2026-12-15T13:00:00.000Z"],
  [
    "after the clocks went forward",
    { every: "day", at: "08:00" },
    "2026-03-07T14:00:00Z",
    "2026-03-08T12:00:00.000Z",
  ],
  [
    "a time the clocks skip",
    { every: "day", at: "02:30" },
    "2026-03-08T05:30:00Z",
    "2026-03-08T06:30:00.000Z",
  ],
] as const)("next run: %s", (_, schedule, after, next) => {
  expect(nextRun(schedule, after, "America/New_York")).toBe(next);
});
