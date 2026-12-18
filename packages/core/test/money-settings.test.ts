import { f } from "@contentflurry/schema";
import { expect, it } from "vitest";
import { settingField, settingValues } from "../src/index.ts";

it("keeps a money setting a whole number in a currency that exists", () => {
  expect(f.money({ currency: "USD" })).toEqual({ kind: "number", int: true, currency: "USD" });
  expect(settingField.safeParse({ kind: "number", label: "Gift", currency: "usd" }).success).toBe(
    false,
  );
  const gift = settingField.parse({ kind: "number", label: "Gift", currency: "USD", default: 500 });
  expect(settingValues({ gift }, { gift: 1250.4 })).toEqual({ gift: 1250 });
});
