import { defineErrors } from "@contentflurry/errors";
import { errorCodes } from "./codes.ts";

const errors = defineErrors({
  name: "ContentFlurryError",
  codes: errorCodes,
  docs: (code) => `https://contentflurry.com/guides/error-codes#${code.toLowerCase()}`,
});

export const ContentFlurryError = errors.AppError;
export type ContentFlurryError = InstanceType<typeof ContentFlurryError>;
export const isContentFlurryError: (value: unknown, code?: string) => value is ContentFlurryError =
  errors.isAppError;
export const { toProblem } = errors;
