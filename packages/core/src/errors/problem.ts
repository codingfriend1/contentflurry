import { randomBytes } from "node:crypto";
import type { ErrorCode } from "./codes.ts";
import { type ContentFlurryError, isContentFlurryError } from "./content-flurry-error.ts";

/**
 * An error response in the IETF format for HTTP APIs, Problem Details (RFC 9457), served as
 * `application/problem+json`. `code`, `fix` and `reference` are extension members: `reference`
 * matches the server log line, so an owner can find the full details of an unexpected error.
 */
export interface Problem {
  type: string;
  title: string;
  status: number;
  detail: string;
  code?: ErrorCode;
  fix?: string;
  reference?: string;
}

/** Plain words for the statuses people meet, with what to do next. */
export const statusMessages: Record<number, { title: string; detail: string }> = {
  400: {
    title: "Something in the request isn't right",
    detail: "Check what you entered and try again.",
  },
  401: { title: "Please sign in", detail: "Sign in, then try again." },
  403: {
    title: "You can't do that here",
    detail: "Ask the site owner if you think you should be able to.",
  },
  404: { title: "Page not found", detail: "The address may be mistyped, or the page has moved." },
  405: {
    title: "That isn't allowed here",
    detail: "This address doesn't accept that kind of request.",
  },
  409: {
    title: "Someone changed this at the same time",
    detail: "Reload to get the latest version, then make your change again.",
  },
  413: { title: "That's too large", detail: "Send something smaller and try again." },
  415: {
    title: "That kind of file isn't supported",
    detail: "Use one of the supported file types and try again.",
  },
  422: { title: "Some fields need fixing", detail: "Correct the fields listed and try again." },
  429: { title: "Too many tries", detail: "Wait a minute, then try again." },
  500: {
    title: "Something went wrong on our side",
    detail:
      "Try again in a moment. If it keeps happening, tell the site owner and give them the reference.",
  },
  503: { title: "The site is busy or being updated", detail: "Try again in a minute." },
};

export function statusMessage(status: number): { title: string; detail: string } {
  return (
    statusMessages[status] ??
    (status >= 500 ? statusMessages[500] : statusMessages[400]) ?? {
      title: "Something went wrong",
      detail: "Try again.",
    }
  );
}

/** The HTTP status each kind of known error answers with. Anything not listed is a 400. */
const statusByCode: Partial<Record<ErrorCode, number>> = {
  "CF-AUTH001": 403,
  "CF-AUTH002": 401,
  "CF-AUTH003": 422,
  "CF-AUTH005": 422,
  "CF-AUTH007": 403,
  "CF-AUTH008": 403,
  "CF-AUTH009": 403,
  "CF-AUTH010": 422,
  "CF-AUTH011": 403,
  "CF-AUTH012": 403,
  "CF-AUTH013": 409,
  "CF-API001": 422,
  "CF-API002": 403,
  "CF-API003": 401,
  "CF-API004": 403,
  "CF-API005": 428,
  "CF-HOOK001": 422,
  "CF-HOOK002": 409,
  "CF-DOC001": 404,
  "CF-DOC002": 422,
  "CF-DOC003": 409,
  "CF-DOC004": 422,
  "CF-DOC005": 404,
  "CF-DOC007": 409,
  "CF-DOC008": 422,
  "CF-DOC012": 409,
  "CF-DOC013": 422,
  "CF-DOC016": 404,
  "CF-EXT005": 404,
  "CF-EXT006": 409,
  "CF-EXT007": 409,
  "CF-EXT008": 413,
  "CF-MAIL004": 422,
  "CF-MAIL005": 409,
  "CF-MEM001": 422,
  "CF-MEM002": 410,
  "CF-MEM003": 429,
  "CF-MEM004": 403,
  "CF-MEM005": 409,
  "CF-MEM006": 404,
  "CF-MEM007": 401,
  "CF-MEM008": 403,
  "CF-MEM009": 422,
  "CF-MED001": 415,
  "CF-MED002": 413,
  "CF-MED006": 403,
  "CF-MED007": 404,
  "CF-PLG002": 503,
  "CF-PLG014": 409,
  "CF-SUB001": 422,
};

export function statusOf(err: ContentFlurryError): number {
  return statusByCode[err.code] ?? 400;
}

/** A short id for one error, shown to the person and written to the log beside the details. */
export function newReference(): string {
  return randomBytes(6).toString("hex");
}

/**
 * The problem to send for any error. A known error (ContentFlurryError) says what's wrong and how
 * to fix it; anything else is only a safe 500 with a reference, never its message or stack.
 */
export function toProblem(err: unknown, reference?: string): Problem {
  if (isContentFlurryError(err)) {
    const status = statusOf(err);
    return {
      type: `https://contentflurry.com/guides/error-codes#${err.code.toLowerCase()}`,
      title: statusMessage(status).title,
      status,
      detail: err.message,
      code: err.code,
      fix: err.fix,
      ...(reference ? { reference } : {}),
    };
  }
  return problemFor(500, undefined, reference);
}

/** The problem for a bare status, with an optional plain detail in place of the default one. */
export function problemFor(status: number, detail?: string, reference?: string): Problem {
  const words = statusMessage(status);
  return {
    type: "about:blank",
    title: words.title,
    status,
    detail: detail ?? words.detail,
    ...(reference ? { reference } : {}),
  };
}
