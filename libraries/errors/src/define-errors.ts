import { type Problem, problemFor, statusMessage } from "./problem.ts";

/** Every error an app can answer with. `status` is 400 unless it says otherwise. */
export type ErrorCodes = Record<string, { status?: number; message: string; fix: string }>;
type Params = Record<string, string | number>;

const fill = (template: string, params: Params) =>
  template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in params ? String(params[key]) : match,
  );

/** One known error: what went wrong, and what to do about it. */
export class KnownError<Code extends string = string> extends Error {
  readonly code: Code;
  readonly fix: string;
  readonly docs: string | undefined;
  readonly status: number;

  constructor(
    entry: ErrorCodes[string],
    code: Code,
    params: Params = {},
    options: { cause?: unknown; docs?: string } = {},
  ) {
    super(fill(entry.message, params), { cause: options.cause });
    this.code = code;
    this.fix = fill(entry.fix, params);
    this.docs = options.docs;
    this.status = entry.status ?? 400;
  }

  toJSON(): { code: Code; message: string; fix: string; docs?: string } {
    const { code, message, fix, docs } = this;
    return { code, message, fix, ...(docs ? { docs } : {}) };
  }
}

/**
 * An app's errors, from one list of codes: the class to throw, a check for it, and the answer to send.
 *
 *     const { AppError, isAppError, toProblem } = defineErrors({ name: "ShopError", codes, docs });
 *     throw new AppError("SHOP-001", { item: "Soup" });
 */
export function defineErrors<const Codes extends ErrorCodes>(app: {
  name: string;
  codes: Codes;
  /** Where a code is explained. */
  docs: (code: string) => string;
}) {
  type Code = Extract<keyof Codes, string>;
  class AppError extends KnownError<Code> {
    constructor(code: Code, params?: Params, options?: { cause?: unknown; docs?: string }) {
      super(app.codes[code] as ErrorCodes[string], code, params, options);
      this.name = app.name;
    }
  }
  /** `code` can be a whole code, or the start of one for every error in an area. */
  const isAppError = (value: unknown, code = ""): value is AppError =>
    value instanceof AppError && value.code.startsWith(code);
  /** What to answer. An unknown error is a 500 with a reference, never its message or stack. */
  const toProblem = (err: unknown, reference?: string): Problem<Code> =>
    isAppError(err)
      ? {
          type: app.docs(err.code),
          title: statusMessage(err.status).title,
          status: err.status,
          detail: err.message,
          code: err.code,
          fix: err.fix,
          ...(reference ? { reference } : {}),
        }
      : (problemFor(500, undefined, reference) as Problem<Code>);
  return { AppError, isAppError, toProblem };
}
