import { expect, it } from "vitest";
import { Limit } from "../src/index.ts";

it("counts within a time, and forgets the quietest name when there are too many", () => {
  const c = new Limit({ most: 2, minutes: 1 / 60 });
  c.add("a", 0);
  c.add("a", 500);
  expect(c.full("a", 900)).toBe(true);
  expect(c.full("a", 1000)).toBe(false);
  for (let i = 0; i < 10_000; i++) c.add(`n${i}`, 900);
  expect(c.full("a", 900)).toBe(false);
  c.add("n9999", 901);
  expect(c.full("n9999", 901)).toBe(true);
});
