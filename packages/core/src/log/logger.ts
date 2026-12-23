import { logFormatFor as formatFor } from "@contentflurry/log";

export * from "@contentflurry/log";

/** JSON lines or readable ones, as CONTENTFLURRY_LOG_FORMAT or the terminal says. */
export const logFormatFor = (env: Record<string, string | undefined>, tty: boolean) =>
  formatFor(env, tty, "CONTENTFLURRY_LOG_FORMAT");
