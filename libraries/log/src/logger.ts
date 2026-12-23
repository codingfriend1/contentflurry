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
  // Ends in letters, so a package version in a stack trace (hono@4.1.2) isn't taken for one.
  [/\b[\w.+-]+@[\w-]+(\.[\w-]+)*\.(?:xn--[\w-]+|[a-z]{2,})\b/gi, "[email]"],
  [/\bBearer\s+[\w.~+/=-]+/gi, "Bearer [hidden]"],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[hidden]"],
  [/([?&;](?:token|n|sig|signature|key|secret|code|password)=)[^&\s"']+/gi, "$1[hidden]"],
  [/\b((?:token|secret|password|passphrase|api[-_]?key)=)[^&\s"']+/gi, "$1[hidden]"],
  [/\b(?:sk|pk|rk|ghp|gho|github_pat|xox[abp])[-_][\w-]{16,}/g, "[hidden]"],
  [/\bcfk_[\w-]{16,}/g, "[hidden]"],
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

export type LogFormat = "json" | "pretty";

/** One log line as auditors receive it: the same fields in either format. */
export interface LogRecord {
  /** UTC, millisecond precision. */
  time: string;
  level: LogLevel;
  msg: string;
  [field: string]: unknown;
}

// Colors only when a person is watching a terminal that supports them (https://no-color.org).
// FORCE_COLOR turns them on where a host's log viewer shows colors but isn't a terminal.
const colorsWanted = (env: Record<string, string | undefined>, tty: boolean) =>
  !("NO_COLOR" in env) &&
  ((env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "0") || (tty && env.TERM !== "dumb"));

const paint = (on: boolean) => (code: string, text: string) =>
  on ? `\x1b[${code}m${text}\x1b[0m` : text;

const levelLook: Record<LogLevel, [string, string]> = {
  debug: ["DEBUG", "90"],
  info: ["INFO ", "36"],
  warn: ["WARN ", "33"],
  error: ["ERROR", "31;1"],
};

// The event's family colors its tag, so security lines stand out when scanning.
const eventColor = (event: string) =>
  /^(auth|signin|signout|request\.(denied|refused|limited)|security)/.test(event)
    ? "35"
    : event.startsWith("http")
      ? "34"
      : event.startsWith("audit")
        ? "32"
        : "90";

const fieldText = (v: unknown): string => {
  // Quoted when it holds control characters too, so a value can't fake a line or color the terminal.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are the point.
  if (typeof v === "string") return /[\s="\x00-\x1f\x7f-\x9f]/.test(v) ? JSON.stringify(v) : v;
  if (v && typeof v === "object" && "stack" in v)
    return JSON.stringify((v as { message?: string }).message);
  return JSON.stringify(v);
};

/**
 * One line for a person reading a terminal: local time, level, the event tag, the message, then
 * the fields as key=value. A stack trace, when there is one, follows on its own indented lines.
 */
export function formatPretty(record: LogRecord, colors: boolean): string {
  const c = paint(colors);
  const { time, level, msg, event, at: _at, ...rest } = record;
  const [label, color] = levelLook[level];
  const clock = new Date(time).toTimeString().slice(0, 8);
  const tag = typeof event === "string" ? `${c(eventColor(event), `[${event}]`)} ` : "";
  let text = level === "error" ? c("1", msg) : msg;
  // A request line already says method, path and status; show the status in color instead.
  if (event === "http.request") {
    const status = Number(rest.status);
    const tone = status >= 500 ? "31" : status >= 400 ? "33" : status >= 300 ? "36" : "32";
    text = `${rest.method} ${rest.path} ${c(tone, String(status))}${typeof rest.ms === "number" ? c("2", ` ${rest.ms}ms`) : ""}`;
    delete rest.method;
    delete rest.path;
    delete rest.status;
    delete rest.ms;
  }
  let stack = "";
  const fields = Object.entries(rest)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => {
      if (k === "stack" && typeof v === "string") {
        stack = v;
        return "";
      }
      if (v && typeof v === "object" && typeof (v as { stack?: unknown }).stack === "string")
        stack = (v as { stack: string }).stack;
      return `${c("2", `${k}=`)}${fieldText(v)}`;
    })
    .filter(Boolean)
    .join(" ");
  const line = `${c("2", clock)} ${c(color, label)} ${tag}${text}${fields ? `  ${fields}` : ""}`;
  return stack
    ? `${line}\n${c(
        "2",
        stack
          .split("\n")
          .slice(1)
          // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are the point.
          .map((l) => `    ${l.trim().replace(/[\x00-\x1f\x7f-\x9f]/g, "")}`)
          .join("\n"),
      )}`
    : line;
}

/**
 * The format and colors to use: JSON lines when output goes to a file or a host's log collector
 * (one object per line, easy to search and keep), readable lines in a terminal. Setting `variable`
 * to `json` or `pretty` chooses.
 */
export function logFormatFor(
  env: Record<string, string | undefined>,
  tty: boolean,
  variable = "LOG_FORMAT",
): { format: LogFormat; colors: boolean } {
  const chosen = env[variable];
  const format: LogFormat =
    chosen === "json" || chosen === "pretty" ? chosen : tty ? "pretty" : "json";
  return { format, colors: format === "pretty" && colorsWanted(env, tty) };
}

// Written to stderr, so stdout stays free for CLI output and the MCP stdio transport.
export function createLogger(
  options: {
    level?: LogLevel;
    sink?: LogSink;
    base?: Record<string, unknown>;
    format?: LogFormat;
    colors?: boolean;
  } = {},
): Logger {
  const level = options.level ?? "info";
  const sink = options.sink ?? ((line) => stderr.write(`${line}\n`));
  const base = options.base ?? {};
  const format = options.format ?? "json";
  const colors = options.colors ?? false;
  const write = (lvl: LogLevel, msg: string, fields?: Record<string, unknown>) => {
    if (order[lvl] < order[level]) return;
    const safe = redact({ ...base, ...fields }) as Record<string, unknown>;
    const record: LogRecord = {
      time: new Date().toISOString(),
      level: lvl,
      msg: redactText(msg),
      ...safe,
    };
    sink(format === "pretty" ? formatPretty(record, colors) : JSON.stringify(record));
  };
  return {
    debug: (m, f) => write("debug", m, f),
    info: (m, f) => write("info", m, f),
    warn: (m, f) => write("warn", m, f),
    error: (m, f) => write("error", m, f),
    child: (fields) => createLogger({ level, sink, base: { ...base, ...fields }, format, colors }),
  };
}
