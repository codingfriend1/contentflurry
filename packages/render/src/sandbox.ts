import { MessageChannel, type MessagePort, Worker } from "node:worker_threads";
import { isContentFlurryError } from "@contentflurry/core";
import { withHint } from "./hints.ts";
import type { SandboxKind } from "./resolve-module.ts";
import { Line } from "./sandbox-line.ts";
import { vendorModules } from "./vendor.ts";

/**
 * Themes and plugins run in QuickJS compiled to WebAssembly (D-020), in a thread of its own (D-170).
 * Inside there is no filesystem, network, process or environment: only what the host functions
 * return. QuickJS stops code at its limits by itself, except in the middle of something built in, such
 * as looking through a list that says it has a billion items. Then the site ends the whole thread.
 */

export interface SandboxLimits {
  /** How long the code itself may work. Time it isn't given the CPU doesn't count (D-205). Default 2 s. */
  timeoutMs: number;
  /**
   * The most time on the clock, however busy the computer is. Default 5 s more than `timeoutMs`, or
   * half a second more for a run that everyone waits for.
   */
  clockMs: number;
  /** Heap limit. Default 64 MB. */
  memoryBytes: number;
}

export type HostCall = (name: string, args: unknown) => unknown;

export class SandboxError extends Error {
  readonly kind: "timeout" | "memory" | "error";
  constructor(kind: "timeout" | "memory" | "error", message: string) {
    super(message);
    this.name = "SandboxError";
    this.kind = kind;
  }
}

export interface SandboxRun {
  entry: string;
  modules: Record<string, string>;
  host: HostCall;
  /** Calls the code inside can wait for. Time spent waiting doesn't count towards its limit. */
  later?: (name: string, args: unknown) => Promise<unknown>;
  input: unknown;
  limits?: Partial<SandboxLimits>;
  /** Default "theme". Plugins get no vendor packages (no preact), only the modules they're given. */
  kind?: SandboxKind;
}

/** What the thread gets to run. */
export interface Job {
  entry: string;
  modules: Record<string, string>;
  input: string;
  limits: SandboxLimits;
  kind: SandboxKind;
  later: boolean;
}
export interface Failure {
  kind: "failed";
  why: SandboxError["kind"];
  message: string;
  where?: string;
}
/** How a run ended. After `broken`, the thread isn't used again. */
export type End = (Failure | { kind: "done"; result: string }) & { broken?: boolean };
/** What the thread says. */
export type FromSandbox =
  | { kind: "ready" }
  | { kind: "call"; name: string; args: string }
  | { kind: "ask"; id: number; name: string; args: string }
  | { kind: "wait" }
  | End;

/**
 * How much longer than its own time code may take on the clock: when the computer is busy, and while
 * the site answers it. Just after starting, on a small shared server, that can be longer than a
 * theme's whole time, which isn't the theme's doing.
 */
const busyMs = 5000;
/** The same for `runInSandboxNow`, which keeps the whole site waiting. The site's answers come on top. */
const busyNowMs = 500;
/** How long QuickJS gets to stop code itself before the thread is ended. */
const graceMs = 500;
/** The most time the site's own answers may add to a run that the site waits for. */
const answeringMs = 5000;
/** A thread starts in about 10 ms, but the computer may be busy. */
const startMs = 30_000;
/** How many threads wait for the next run. A plugin that waits for an answer, or a check that runs while a page is drawn, needs another. */
const maxIdle = 2;
/**
 * How many runs that can wait for another service go at once. Each keeps a thread, so a slow service
 * and many visitors could fill the memory. The others wait their turn, and pages never do.
 */
const maxWaiting = 16;
let waiting = 0;
const queue: (() => void)[] = [];

interface Thread {
  line: Line<Job | string | [number, string][], FromSandbox>;
  end(): void;
}
const idle: Thread[] = [];
/** One thread is always ready. A second one, about 20 MB, goes after a while without work. */
const spareMs = 60_000;
let spare: ReturnType<typeof setTimeout> | undefined;

function rest(thread: Thread): void {
  idle.push(thread);
  if (idle.length < 2) return;
  clearTimeout(spare);
  spare = setTimeout(() => {
    while (idle.length > 1) idle.shift()?.end();
  }, spareMs);
  spare.unref();
}

function newThread(): Thread {
  const { port1, port2 } = new MessageChannel();
  const signals = new SharedArrayBuffer(8);
  const file = `./sandbox-worker${import.meta.url.endsWith(".ts") ? ".ts" : ".js"}`;
  const worker = new Worker(new URL(file, import.meta.url), {
    workerData: { port: port2 satisfies MessagePort, signals, vendor: vendorModules() },
    transferList: [port2],
    // It needs none of the site's settings, so it doesn't get them.
    env: {},
    execArgv: [],
  });
  const thread: Thread = {
    line: new Line(port1, signals, "site"),
    end: () => {
      port1.close();
      void worker.terminate();
    },
  };
  // Neither keeps a site that's closing from ending.
  worker.unref();
  port1.unref();
  const gone = () => {
    const at = idle.indexOf(thread);
    if (at >= 0) idle.splice(at, 1);
  };
  worker.on("error", gone);
  worker.on("exit", gone);
  if (thread.line.hear(startMs)?.kind !== "ready") {
    thread.end();
    throw new Error("The thread for themes and plugins didn't start.");
  }
  return thread;
}

/**
 * Evaluate `entry` (an ES module source) with the given modules available, and return the string
 * the entry assigns to `globalThis.__cf_result`. A fresh runtime per call: no state survives between renders.
 */
export async function runInSandbox(options: SandboxRun): Promise<string> {
  if (options.later) {
    if (waiting >= maxWaiting) await new Promise<void>((resolve) => queue.push(resolve));
    else waiting++;
  }
  try {
    const run = steps(options, true);
    for (;;) {
      const step = run.next();
      if (step.done) return step.value;
      await step.value;
    }
  } finally {
    // The next one takes over this one's place.
    if (options.later) {
      const next = queue.shift();
      if (next) next();
      else waiting--;
    }
  }
}

/** `runInSandbox` without waiting. */
export function runInSandboxNow(options: Omit<SandboxRun, "later">): string {
  const step = steps(options).next();
  if (!step.done) throw new Error("Nothing in here can wait.");
  return step.value;
}

/**
 * Runs until it's done, giving back a promise each time there's something to wait for. With `meanwhile`,
 * that's also while the code inside works, so the site can answer others (D-170).
 */
function* steps(options: SandboxRun, meanwhile = false): Generator<Promise<void>, string> {
  const { kind = "theme", later } = options;
  const { timeoutMs = 2000, memoryBytes = 64 * 1024 * 1024 } = options.limits ?? {};
  const { clockMs = timeoutMs + (meanwhile ? busyMs : busyNowMs) } = options.limits ?? {};
  const limits: SandboxLimits = { timeoutMs, clockMs, memoryBytes };
  // An unexpected server error during a call, kept for the log.
  let hostError: unknown;
  // The code inside isn't trusted: it gets errors written for it, never the server's own.
  const refusal = (err: unknown) => {
    const meant = isContentFlurryError(err) || err instanceof SandboxError;
    if (!meant) hostError = err;
    return JSON.stringify({
      error: meant ? err.message : "The site couldn't do that because of a server error.",
    });
  };
  const answer = (value: unknown) => JSON.stringify({ value: value ?? null });
  // Answers wait here until the code inside waits for them.
  const answers: [number, string][] = [];
  let wake = () => {};

  const thread = idle.pop() ?? newThread();
  let usable = false;
  try {
    const { entry, modules, input } = options;
    thread.line.say({
      ...{ entry, modules, limits, kind },
      input: JSON.stringify(input) ?? "null",
      later: Boolean(later),
    });
    let deadline = performance.now() + clockMs + graceMs;
    let mayAdd = meanwhile ? 0 : answeringMs;
    for (;;) {
      const ms = Math.max(0, deadline - performance.now());
      let said = meanwhile ? undefined : thread.line.hear(ms);
      if (meanwhile)
        yield thread.line.heard(ms).then((got) => {
          said = got;
        });
      if (!said) throw new SandboxError("timeout", `The ${kind} took too long.`);
      if (said.kind === "ready") {
        // A new thread's own start isn't the code's time either.
        deadline = performance.now() + clockMs + graceMs;
      } else if (said.kind === "call") {
        const from = performance.now();
        let reply: string;
        try {
          reply = answer(options.host(said.name, argsIn(said.args)));
        } catch (err) {
          reply = refusal(err);
        }
        const took = Math.min(performance.now() - from, mayAdd);
        mayAdd -= took;
        deadline += took;
        thread.line.say(reply);
      } else if (said.kind === "ask") {
        const { id, name, args } = said;
        void (async () => later?.(name, argsIn(args)))()
          .then(answer)
          .catch(refusal)
          .then((reply) => {
            answers.push([id, reply]);
            wake();
          });
      } else if (said.kind === "wait") {
        const from = performance.now();
        if (!answers.length)
          yield new Promise<void>((resolve) => {
            wake = resolve;
          });
        deadline += performance.now() - from;
        thread.line.say(answers.splice(0));
      } else {
        usable = !said.broken;
        if (said.kind === "done") return said.result;
        const message = said.why === "error" ? withHint(said.message, options.kind) : said.message;
        const err = new SandboxError(said.why, message);
        if (said.where) err.stack = `${err.name}: ${message}\n${said.where}`;
        if (hostError !== undefined) err.cause = hostError;
        throw err;
      }
    }
  } finally {
    if (usable && idle.length < maxIdle) rest(thread);
    else thread.end();
  }
}

/** What the code inside gave with a call. It should be JSON, since the SDK makes it. */
function argsIn(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new SandboxError("error", "That call to the site isn't written as the SDK does it.");
  }
}
