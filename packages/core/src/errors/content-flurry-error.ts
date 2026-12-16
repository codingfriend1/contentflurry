import { type ErrorCode, errorCodes } from "./codes.ts";

type Params = Record<string, string | number>;

function fill(template: string, params: Params): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in params ? String(params[key]) : match,
  );
}

export class ContentFlurryError extends Error {
  readonly code: ErrorCode;
  readonly fix: string;
  readonly docs: string | undefined;

  constructor(
    code: ErrorCode,
    params: Params = {},
    options: { cause?: unknown; docs?: string } = {},
  ) {
    const entry = errorCodes[code];
    super(fill(entry.message, params), { cause: options.cause });
    this.name = "ContentFlurryError";
    this.code = code;
    this.fix = fill(entry.fix, params);
    this.docs = options.docs;
  }

  toJSON(): { code: ErrorCode; message: string; fix: string; docs?: string } {
    return {
      code: this.code,
      message: this.message,
      fix: this.fix,
      ...(this.docs ? { docs: this.docs } : {}),
    };
  }
}

/** `code` can be a whole code, or the start of one for every error in an area, such as `CF-MAIL`. */
export function isContentFlurryError(value: unknown, code = ""): value is ContentFlurryError {
  return value instanceof ContentFlurryError && value.code.startsWith(code);
}
