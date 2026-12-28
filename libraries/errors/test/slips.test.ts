import { describe, expect, it } from "vitest";
import { slips } from "../src/slips.ts";

describe("slips", () => {
  it("counts added, missed, changed and swapped letters, and stops at the limit", () => {
    expect(slips("grace", "grace", 2)).toBe(0);
    expect(slips("grace", "grac", 2)).toBe(1);
    expect(slips("grace", "garce", 2)).toBe(1);
    expect(slips("grace", "brake", 2)).toBe(2);
    expect(slips("grace", "freedom", 2)).toBe(3);
  });
});
