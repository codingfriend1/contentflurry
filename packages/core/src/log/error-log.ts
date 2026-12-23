import { type ErrorLog, keepCrashes as keep } from "@contentflurry/log";

export * from "@contentflurry/log";

/** Also keep the error that stops ContentFlurry, before Node stops it. */
export const keepCrashes = (errors: ErrorLog): (() => void) =>
  keep(errors, "ContentFlurry stopped because of an unexpected error");
