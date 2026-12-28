import { newReference } from "@contentflurry/errors";
import { errorFields, type Logger, logCrashes as stopOnCrash } from "@contentflurry/log";
import { isContentFlurryError } from "../errors/content-flurry-error.ts";

export { errorFields };
export const logCrashes = (log: Logger): void => stopOnCrash(log, "ContentFlurry");

/**
 * The words that may leave the server for an error. A known error's message is written for
 * people. Anything else is logged in full under a reference, and only the reference is given out.
 */
export function publicMessage(err: unknown, log: Logger | undefined, what: string): string {
  if (isContentFlurryError(err)) return err.message;
  const reference = newReference();
  log?.error(what, { event: "error.unexpected", reference, ...errorFields(err) });
  return `Something went wrong on the server. The details are in its log under reference ${reference}.`;
}
