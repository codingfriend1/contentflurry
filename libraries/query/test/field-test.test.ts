import { expect, it } from "vitest";
import { fieldTest } from "../src/index.ts";

const at = "json_extract(data, '$.x')";

it("puts every value in a parameter, never in the SQL", () => {
  const sneaky = "'); DROP TABLE plants; --";
  for (const test of ["is", "$in", "$ne"] as const) {
    const { sql, values } = fieldTest(
      at,
      { kind: "text" },
      test,
      test === "$in" ? [sneaky] : sneaky,
    );
    expect(sql).not.toContain("DROP");
    expect(JSON.stringify(values)).toContain("DROP");
  }
});

it("reads a missing yes-or-no as no, and a date as a moment", () => {
  expect(fieldTest(at, { kind: "boolean" }, "is", false)).toEqual({
    sql: `coalesce(${at}, 0) = ?`,
    values: [0],
  });
  expect(fieldTest(at, { kind: "datetime" }, "$gt", "2026-12-01T12").values).toEqual([
    "2026-12-01T12:00",
  ]);
  expect(() => fieldTest(at, { kind: "choice", many: true }, "$gt", "a")).toThrow(RangeError);
});
