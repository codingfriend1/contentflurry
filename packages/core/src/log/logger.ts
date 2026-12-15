import { stderr } from "node:process";

export type LogLevel = "debug" | "info" | "warn" | "error";
const order: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export type LogSink = (line: string) => void;

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
  child(fields: Record<string, unknown>): Logger;
}

// Fields whose values are never written, whatever they hold.
const secretKey =
  /pass(word|phrase)?|secret|token|cookie|authori[sz]ation|api[-_]?key|session|credential|private[-_]?key|signature|^sig$|otp|recovery/i;
// Secrets and personal data that can turn up inside ordinary text, such as an error message.
const patterns: [RegExp, string][] = [
  [/\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, "[email]"],
  [/\bBearer\s+[\w.~+/=-]+/gi, "Bearer [hidden]"],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[hidden]"],
  [/([?&;](?:token|n|sig|signature|key|secret|code|password)=)[^&\s"']+/gi, "$1[hidden]"],
  [/\b(?:sk|pk|rk|ghp|gho|github_pat|xox[abp])[-_][\w-]{16,}/g, "[hidden]"],
  [/\b[a-f0-9]{40,}\b/gi, "[hidden]"],
];

/** Text with any secrets or email addresses in it replaced. */
export function redactText(text: string): string {
  return patterns.reduce((t, [re, to]) => t.replace(re, to), text);
}

/**
 * A copy of a log field with secrets removed: values under secret-sounding names are hidden, and
 * text is scrubbed of tokens and email addresses, so a careless log call can't leak them.
 */
export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return redactText(value);
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message),
      stack: redactText(value.stack ?? ""),
    };
  }
  if (!value || typeof value !== "object" || depth > 6) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      secretKey.test(k) && v !== undefined && v !== null && v !== ""
        ? "[hidden]"
        : redact(v, depth + 1),
    ]),
  );
}

// Structured JSON lines on stderr, so stdout stays free for CLI output and the MCP stdio transport.
export function createLogger(
  options: { level?: LogLevel; sink?: LogSink; base?: Record<string, unknown> } = {},
): Logger {
  const level = options.level ?? "info";
  const sink = options.sink ?? ((line) => stderr.write(`${line}\n`));
  const base = options.base ?? {};
  const write = (lvl: LogLevel, msg: string, fields?: Record<string, unknown>) => {
    if (order[lvl] < order[level]) return;
    const safe = redact({ ...base, ...fields }) as Record<string, unknown>;
    sink(
      JSON.stringify({ time: new Date().toISOString(), level: lvl, msg: redactText(msg), ...safe }),
    );
  };
  return {
    debug: (m, f) => write("debug", m, f),
    info: (m, f) => write("info", m, f),
    warn: (m, f) => write("warn", m, f),
    error: (m, f) => write("error", m, f),
    child: (fields) => createLogger({ level, sink, base: { ...base, ...fields } }),
  };
}
