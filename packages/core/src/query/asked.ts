import { signs, type Test } from "@contentflurry/query/compare";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";

/** The comparisons in one, each with something to compare with, since they can come from a plugin. */
export function testsOf(wanted: Test<unknown>, field: string, type: string) {
  const plain = (v: unknown) => ["string", "number", "boolean"].includes(typeof v);
  return Object.entries(wanted).map(([test, than]) => {
    const fits =
      test === "$exists"
        ? typeof than === "boolean"
        : test === "$in"
          ? Array.isArray(than) && than.every(plain)
          : Object.hasOwn(signs, test) && plain(than);
    if (!fits) throw new ContentFlurryError("CF-QRY005", { test, field, type });
    return [test as keyof typeof signs | "$in" | "$exists", than] as const;
  });
}
