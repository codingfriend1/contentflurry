import { isContentFlurryError } from "../errors/content-flurry-error.ts";
import { newReference } from "../errors/problem.ts";
import type { Logger } from "./logger.ts";

/**
 * What the log keeps about a caught error: its message and stack, with the stacks of whatever
 * caused it. Only for the log, which hides secrets in it; nobody is ever answered with these.
 */
export function errorFields(err: unknown): { error: string; stack?: string } {
  if (!(err instanceof Error)) return { error: String(err) };
  const stacks = [err.stack ?? ""];
  let cause = err.cause;
  for (let depth = 0; cause !== undefined && depth < 5; depth++) {
    stacks.push(
      `Caused by: ${cause instanceof Error ? (cause.stack ?? cause.message) : String(cause)}`,
    );
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  return { error: err.message, stack: stacks.filter(Boolean).join("\n") };
}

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

/**
 * The last resort for an error nothing caught: write it to the log, with secrets hidden, and stop.
 * Node's advice is not to carry on after one, since the app may be in a broken state; the host
 * starts it again. Without this Node prints the raw error, secrets and all.
 */
export function logCrashes(log: Logger): void {
  process.on("uncaughtException", (err, origin) => {
    log.error("ContentFlurry stopped because of an unexpected error", {
      event: "process.crash",
      origin,
      ...errorFields(err),
    });
    process.exit(1);
  });
}
