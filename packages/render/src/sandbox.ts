import { isContentFlurryError } from "@contentflurry/core";
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSDeferredPromise,
  type QuickJSWASMModule,
} from "quickjs-emscripten-core";
import { vendorModules } from "./vendor.ts";

/**
 * Theme code runs in QuickJS compiled to WebAssembly (D-020). Inside the sandbox there is no
 * filesystem, network, process, environment or clock: only what the host functions return.
 */

export interface SandboxLimits {
  /** Wall-clock budget per render. Default 2 s. */
  timeoutMs: number;
  /** Heap limit. Default 64 MB. */
  memoryBytes: number;
}

export type HostCall = (name: string, args: unknown) => unknown;

let wasm: Promise<QuickJSWASMModule> | undefined;
export function loadEngine(): Promise<QuickJSWASMModule> {
  wasm ??= newQuickJSWASMModuleFromVariant(import("@jitl/quickjs-wasmfile-release-sync")).then(
    (engine) => {
      loaded = engine;
      return engine;
    },
  );
  return wasm;
}
let loaded: QuickJSWASMModule | undefined;

export class SandboxError extends Error {
  readonly kind: "timeout" | "memory" | "error";
  constructor(kind: "timeout" | "memory" | "error", message: string) {
    super(message);
    this.name = "SandboxError";
    this.kind = kind;
  }
}

/** Who runs in a sandbox: decides the module namespace and the words in error messages. */
export type SandboxKind = "theme" | "plugin";

const allowedPackages: Record<SandboxKind, string> = {
  theme: "preact, preact/hooks, @contentflurry/theme-sdk",
  plugin: "@contentflurry/plugin-sdk",
};

/** Resolve `spec` imported from module `base` to a module name the loader knows. */
export function resolveModule(
  base: string,
  spec: string,
  modules: ReadonlySet<string>,
  kind: SandboxKind = "theme",
): string {
  const ns = `${kind}:`;
  if (!spec.startsWith(".") && !spec.startsWith("/")) {
    if (modules.has(spec)) return spec;
    throw new Error(
      `Import of "${spec}" is not allowed in ${kind}s. Allowed packages: ${allowedPackages[kind]}`,
    );
  }
  const baseParts = base.startsWith(ns) ? base.slice(ns.length).split("/").slice(0, -1) : [];
  const parts = spec.startsWith("/") ? [] : baseParts;
  for (const seg of spec.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  const path = parts.join("/");
  for (const candidate of [
    path,
    `${path}.tsx`,
    `${path}.ts`,
    `${path}.jsx`,
    `${path}.js`,
    `${path}/index.tsx`,
    `${path}/index.ts`,
  ]) {
    if (modules.has(`${ns}${candidate}`)) return `${ns}${candidate}`;
  }
  throw new Error(
    `${kind === "theme" ? "Theme" : "Plugin"} module "${spec}" (imported from ${base}) was not found`,
  );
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

/**
 * Evaluate `entry` (an ES module source) with the given modules available, and return the string
 * the entry assigns to `globalThis.__cf_result`. A fresh runtime per call: no state survives between renders.
 */
export async function runInSandbox(options: SandboxRun): Promise<string> {
  await loadEngine();
  const run = steps(options);
  for (;;) {
    const step = run.next();
    if (step.done) return step.value;
    await step.value;
  }
}

/** `runInSandbox` without waiting, once anything has run in a sandbox before. */
export function runInSandboxNow(options: Omit<SandboxRun, "later">): string {
  const step = steps(options).next();
  if (!step.done) throw new Error("Nothing in here can wait.");
  return step.value;
}

/** Runs until it's done, giving back a promise each time there's something to wait for. */
function* steps(options: SandboxRun): Generator<Promise<void>, string> {
  const engine = loaded;
  if (!engine) throw new Error("The sandbox hasn't been loaded yet.");
  const kind = options.kind ?? "theme";
  const limits: SandboxLimits = {
    timeoutMs: 2000,
    memoryBytes: 64 * 1024 * 1024,
    ...options.limits,
  };
  const all: Record<string, string> = {
    ...(kind === "theme" ? vendorModules() : {}),
    ...options.modules,
  };
  const names = new Set(Object.keys(all));
  const denied = new Map<string, string>();

  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(limits.memoryBytes);
  runtime.setMaxStackSize(1024 * 1024);
  let deadline = Date.now() + limits.timeoutMs;
  runtime.setInterruptHandler(() => Date.now() > deadline);
  runtime.setModuleLoader(
    (name) => {
      const reason = denied.get(name);
      if (reason) return { error: new Error(reason) };
      const src = all[name];
      return src === undefined ? { error: new Error(`Module ${name} not found`) } : src;
    },
    (base, spec) => {
      try {
        return resolveModule(base, spec, names, kind);
      } catch (err) {
        // QuickJS drops normalizer error messages, so carry the reason to the loader in the name.
        const reason = (err as Error).message;
        denied.set(`denied:${spec}`, reason);
        return `denied:${spec}`;
      }
    },
  );
  const vm = runtime.newContext();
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
  const open = new Set<QuickJSDeferredPromise>();
  // Answers wait here until it's this run's turn: by then the sandbox may be gone.
  const answers: [QuickJSDeferredPromise, string][] = [];
  let wake = () => {};
  try {
    const call = vm.newFunction("__cf_call", (nameH, argsH) => {
      const name = vm.getString(nameH);
      const args = JSON.parse(vm.getString(argsH)) as unknown;
      try {
        return vm.newString(JSON.stringify({ value: options.host(name, args) ?? null }));
      } catch (err) {
        return vm.newString(refusal(err));
      }
    });
    vm.setProp(vm.global, "__cf_call", call);
    call.dispose();
    const { later } = options;
    if (later) {
      const ask = vm.newFunction("__cf_ask", (nameH, argsH) => {
        const name = vm.getString(nameH);
        const args = JSON.parse(vm.getString(argsH)) as unknown;
        const promise = vm.newPromise();
        open.add(promise);
        void later(name, args)
          .then((value) => JSON.stringify({ value: value ?? null }), refusal)
          .then((answer) => {
            answers.push([promise, answer]);
            wake();
          });
        return promise.handle;
      });
      vm.setProp(vm.global, "__cf_ask", ask);
      ask.dispose();
    }
    const input = vm.newString(JSON.stringify(options.input));
    vm.setProp(vm.global, "__cf_input", input);
    input.dispose();

    const result = vm.evalCode(options.entry, "entry.js", { type: "module" });
    if (result.error) {
      const err = vm.dump(result.error);
      result.error.dispose();
      throw toSandboxError(err, deadline, kind);
    }
    const promise = result.value;
    // Drive async layouts to completion; every job runs under the same deadline.
    for (;;) {
      const state = vm.getPromiseState(promise);
      if (state.type !== "pending") {
        if (state.type === "rejected") {
          const err = vm.dump(state.error);
          state.error.dispose();
          promise.dispose();
          throw toSandboxError(err, deadline, kind);
        }
        if (!state.notAPromise) state.value.dispose();
        break;
      }
      const jobs = runtime.executePendingJobs();
      if (jobs.error) {
        const err = vm.dump(jobs.error);
        jobs.error.dispose();
        promise.dispose();
        throw toSandboxError(err, deadline, kind);
      }
      if (jobs.value === 0 && open.size && vm.getPromiseState(promise).type === "pending") {
        const from = Date.now();
        if (!answers.length)
          yield new Promise<void>((resolve) => {
            wake = resolve;
          });
        deadline += Date.now() - from;
        for (const [asked, answer] of answers.splice(0)) {
          const text = vm.newString(answer);
          asked.resolve(text);
          text.dispose();
          asked.dispose();
          open.delete(asked);
        }
        continue;
      }
      if (jobs.value === 0 && vm.getPromiseState(promise).type === "pending") {
        promise.dispose();
        throw new SandboxError("error", `The ${kind} is waiting on something that never finishes.`);
      }
    }
    promise.dispose();
    const out = vm.getProp(vm.global, "__cf_result");
    const html = vm.typeof(out) === "string" ? vm.getString(out) : undefined;
    out.dispose();
    if (html === undefined) throw new SandboxError("error", `The ${kind} did not return a result.`);
    return html;
  } catch (err) {
    if (hostError !== undefined && err instanceof SandboxError) err.cause = hostError;
    throw err;
  } finally {
    for (const asked of open) asked.dispose();
    vm.dispose();
    runtime.dispose();
  }
}

function toSandboxError(dumped: unknown, deadline: number, kind: SandboxKind): SandboxError {
  const message =
    typeof dumped === "object" && dumped !== null && "message" in dumped
      ? String((dumped as { message: unknown }).message)
      : String(dumped);
  // Memory first: on a busy machine a script can run out of memory after its deadline has passed.
  if (/out of memory/i.test(message))
    return new SandboxError("memory", `The ${kind} used too much memory.`);
  if (/interrupted/i.test(message) || Date.now() >= deadline) {
    return new SandboxError("timeout", `The ${kind} took too long.`);
  }
  const err = new SandboxError("error", message);
  // Where it happened in the theme or plugin's own files, which is what its author needs.
  const where =
    typeof dumped === "object" && dumped !== null && (dumped as { stack?: unknown }).stack;
  if (typeof where === "string" && where) err.stack = `${err.name}: ${message}\n${where.trimEnd()}`;
  return err;
}
