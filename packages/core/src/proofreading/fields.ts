import { isEmptyField as emptyOf } from "@contentflurry/proofreading";
import type { FieldDef } from "@contentflurry/schema";
import { textOf } from "../content/search.ts";

export { fieldLabel } from "@contentflurry/proofreading";

/** Whether a field holds nothing. Rich text with only a picture in it holds something. */
export const isEmptyField = (f: FieldDef | undefined, value: unknown): boolean =>
  emptyOf(f, value, textOf);
