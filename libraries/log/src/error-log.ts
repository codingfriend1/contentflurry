import { randomBytes } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { errorFields } from "./errors.ts";
import { type Logger, redactText } from "./logger.ts";

/** One problem, however often it happened. */
export interface ErrorEntry {
  /** What the site was doing, e.g. "Automatic backup failed". */
  what: string;
  error: string;
  stack: string;
  first: string;
  last: string;
  count: number;
  /** The references people were given for it, newest first. */
  references: string[];
  /** Where it last happened, for an error during a request: method and path, never the query. */
  where?: string;
  /** Which add-on it came from, when the app has them. */
  plugin?: string;
}

const maxEntries = 100;
const maxReferences = 20;
/** How long an error is kept after it last happened. */
export const keepErrorDays = 30;

// The same problem with another id or line of data in its message is still the same problem.
const keyOf = (e: ErrorEntry) =>
  [e.what, e.plugin ?? "", e.error.replace(/[0-9a-f]{8}-[0-9a-f-]{27}|\d+/gi, "#")].join("\n");

// The home folder is usually somebody's name.
const clean = (text: string, max: number) =>
  redactText(text).replaceAll(homedir(), "~").slice(0, max);

const merge = (older: ErrorEntry | undefined, newer: ErrorEntry): ErrorEntry =>
  older
    ? {
        ...older,
        ...newer,
        first: older.first,
        count: older.count + newer.count,
        references: [...newer.references, ...older.references].slice(0, maxReferences),
      }
    : newer;

/**
 * Recent errors, for the owner's Errors page. Kept in a small file beside the database rather than
 * in it, so a failing database can still be reported, and backups don't carry stack traces. It
 * holds no address and no person; secrets and email addresses are hidden as they are in the log.
 */
export class ErrorLog {
  private readonly file: string;
  private readonly clock: () => Date;
  private pending = new Map<string, ErrorEntry>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(file: string, clock: () => Date = () => new Date()) {
    this.file = file;
    this.clock = clock;
  }

  add(what: string, fields: Record<string, unknown> = {}): void {
    const text = (name: string) =>
      typeof fields[name] === "string" ? (fields[name] as string) : "";
    const at = this.clock().toISOString();
    const entry: ErrorEntry = {
      what: clean(what, 300),
      error: clean(text("error"), 1000),
      stack: clean(text("stack"), 8000),
      first: at,
      last: at,
      count: 1,
      references: text("reference") ? [text("reference")] : [],
      ...(text("path") ? { where: clean(`${text("method")} ${text("path")}`.trim(), 300) } : {}),
      ...(text("plugin") ? { plugin: clean(text("plugin"), 100) } : {}),
    };
    const key = keyOf(entry);
    // Never more than a file's worth waiting, however fast errors come.
    if (!this.pending.has(key) && this.pending.size >= maxEntries) return;
    this.pending.set(key, merge(this.pending.get(key), entry));
    // At most one write a second, so a page that fails for every visitor doesn't wear out the disk.
    this.timer ??= setTimeout(() => this.flush(), 1000).unref();
  }

  /** Newest first. */
  list(): ErrorEntry[] {
    this.flush();
    // What couldn't be written, as when the disk is full, is still shown.
    return this.combined();
  }

  clear(): void {
    this.pending.clear();
    this.write([]);
  }

  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.pending.size) return;
    try {
      this.write(this.combined());
      this.pending.clear();
    } catch {
      // Keeping errors must never cause one. They stay in memory, and the server log has them.
    }
  }

  // Read again each time: another process, such as Claude's connection, may share the file.
  private combined(): ErrorEntry[] {
    const all = new Map(this.read().map((e) => [keyOf(e), e]));
    for (const [key, e] of this.pending) all.set(key, merge(all.get(key), e));
    const oldest = new Date(this.clock().getTime() - keepErrorDays * 86_400_000).toISOString();
    return [...all.values()]
      .filter((e) => e.last >= oldest)
      .sort((a, b) => b.last.localeCompare(a.last))
      .slice(0, maxEntries);
  }

  private read(): ErrorEntry[] {
    try {
      const data: unknown = JSON.parse(readFileSync(this.file, "utf8"));
      return Array.isArray(data) ? (data as ErrorEntry[]) : [];
    } catch {
      return [];
    }
  }

  private write(entries: ErrorEntry[]): void {
    const partial = `${this.file}.${randomBytes(4).toString("hex")}.partial`;
    writeFileSync(partial, JSON.stringify(entries), { mode: 0o600 });
    renameSync(partial, this.file);
  }
}

/** The same logger, which also keeps its errors for the Errors page. */
export function keepErrors(
  log: Logger,
  errors: ErrorLog,
  base: Record<string, unknown> = {},
): Logger {
  return {
    debug: (m, f) => log.debug(m, f),
    info: (m, f) => log.info(m, f),
    warn: (m, f) => log.warn(m, f),
    error: (m, f) => {
      log.error(m, f);
      // A request's own line only repeats the error logged just before it.
      if (f?.event !== "http.request") errors.add(m, { ...base, ...f });
    },
    child: (f) => keepErrors(log.child(f), errors, { ...base, ...f }),
  };
}

// One listener for the whole process, however many apps in it keep their errors.
const watching = new Map<ErrorLog, string>();
const onCrash = (err: unknown) => {
  for (const [errors, what] of watching) {
    errors.add(what, { ...errorFields(err) });
    errors.flush();
  }
};

/** Also keep the error that stops the process. Node still stops; this only writes it down first. */
export function keepCrashes(
  errors: ErrorLog,
  what = "The app stopped because of an unexpected error",
): () => void {
  if (!watching.size) process.on("uncaughtExceptionMonitor", onCrash);
  watching.set(errors, what);
  return () => {
    watching.delete(errors);
    if (!watching.size) process.off("uncaughtExceptionMonitor", onCrash);
  };
}
