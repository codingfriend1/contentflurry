import { randomBytes } from "node:crypto";

/**
 * An error response in the IETF format for HTTP APIs, Problem Details (RFC 9457), served as
 * `application/problem+json`. `code`, `fix` and `reference` are extension members: `reference`
 * matches the server log line, so an owner can find the full details of an unexpected error.
 */
export interface Problem<Code extends string = string> {
  type: string;
  title: string;
  status: number;
  detail: string;
  code?: Code;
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

/** A short id for one error, shown to the person and written to the log beside the details. */
export function newReference(): string {
  return randomBytes(6).toString("hex");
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
