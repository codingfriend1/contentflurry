import { describe, expect, it } from "vitest";
import { erasableFields, erasableProblem as problemWith } from "../src/index.ts";
import { type FieldDef, f } from "../src/schema/define.ts";

const settings = { taxRecordPreservationDays: "settings.taxRecordPreservationDays" } as const;
type TaxRecordDays = typeof settings.taxRecordPreservationDays;
const erasableProblem = (fields: Record<string, FieldDef>) =>
  problemWith(fields, Object.values(settings));

const days = (
  autoEraseAfterDays: number,
  requiredPreservationDays: number | TaxRecordDays = 0,
) => ({
  eraseOnRequest: true,
  requiredPreservationDays: requiredPreservationDays,
  autoEraseAfterDays,
});

describe("fields that are erased when someone asks", () => {
  it("finds them with the address first, and none in a type that isn't about people", () => {
    const fields = {
      name: f.text(days(30, 30)),
      item: f.text(),
      company: f.text(days(30, settings.taxRecordPreservationDays)),
      email: f.email(days(90)),
    };
    expect(erasableProblem(fields)).toBeNull();
    expect(erasableFields({ fields })).toEqual({
      emailField: "email",
      fields: [
        { name: "email", autoEraseAfterDays: 90, requiredPreservationDays: 0 },
        { name: "name", autoEraseAfterDays: 30, requiredPreservationDays: 30 },
        {
          name: "company",
          autoEraseAfterDays: 30,
          requiredPreservationDays: settings.taxRecordPreservationDays,
        },
      ],
    });
    expect(erasableFields({ fields: { email: f.email() } })).toBeNull();
  });

  it.each([
    ["no address", { name: f.text(days(30)) }, "name", /by their address/],
    [
      "an unmarked address",
      { name: f.text(days(30)), email: f.email() },
      "name",
      /by their address/,
    ],
    ["two addresses", { email: f.email(days(30)), to: f.email(days(30)) }, "to", /one person/],
    [
      "one that outlasts it",
      { email: f.email(days(30)), name: f.text(days(31)) },
      "name",
      /longer/,
    ],
    ["no end", { email: f.email({ eraseOnRequest: true }) }, "email", /if nobody asks/],
    ["too many days", { email: f.email(days(4000)) }, "email", /1 to 3650/],
    ["only days", { email: f.email({ autoEraseAfterDays: 30 }) }, "email", /add `eraseOnRequest/],
    [
      "preserving past the end",
      { email: f.email(days(30, 31)) },
      "email",
      /preserved for 31 days and erased after 30/,
    ],
    [
      "another word",
      { email: f.email(days(30, "forever" as never)) },
      "email",
      /taxRecordPreservationDays/,
    ],
  ])("refuses %s", (_, fields, field, message) => {
    expect(erasableProblem(fields)).toEqual({ field, message: expect.stringMatching(message) });
  });
});
