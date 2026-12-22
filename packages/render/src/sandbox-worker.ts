import { type MessagePort, workerData } from "node:worker_threads";
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSDeferredPromise,
} from "quickjs-emscripten-core";
import { resolveModule } from "./resolve-module.ts";
import type { End, Failure, FromSandbox, Job } from "./sandbox.ts";
import { Line } from "./sandbox-line.ts";

// The thread that themes' and plugins' code runs in, one piece at a time. It has nothing of the site:
// what the code asks for goes to the site's own thread, which can end this one at any moment.

const { port, signals, vendor } = workerData as {
  port: MessagePort;
  signals: SharedArrayBuffer;
  vendor: Record<string, string>;
};
const site = new Line<FromSandbox, Job | string | [number, string][]>(port, signals, "sandbox");
const engine = await newQuickJSWASMModuleFromVariant(import("@jitl/quickjs-wasmfile-release-sync"));
const mostKept = 32 * 1024 * 1024;
site.say({ kind: "ready" });
for (;;) site.say(run(site.hear() as Job));

/** How long this thread has worked, in ms. It stands still while other programs have the CPU. */
function worked(): number {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
}

function run(job: Job): End {
  const { kind, limits } = job;
  const all: Record<string, string> = { ...(kind === "theme" ? vendor : {}), ...job.modules };
  const names = new Set(Object.keys(all));
  const denied = new Map<string, string>();

  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(limits.memoryBytes);
  runtime.setMaxStackSize(1024 * 1024);
  const enough = worked() + limits.timeoutMs;
  let deadline = performance.now() + limits.clockMs;
  const late = () => worked() > enough || performance.now() > deadline;
  runtime.setInterruptHandler(late);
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
  const open = new Map<number, QuickJSDeferredPromise>();
  let asked = 0;
  const failed = (dumped: unknown) => failure(dumped, late(), kind);

  const evaluate = (): End => {
    const call = vm.newFunction("__cf_call", (nameH, argsH) => {
      const from = performance.now();
      site.say({ kind: "call", name: vm.getString(nameH), args: vm.getString(argsH) });
      const answer = site.hear() as string;
      // The site's time answering isn't the code's: the site counts that, up to a limit of its own.
      deadline += performance.now() - from;
      return vm.newString(answer);
    });
    vm.setProp(vm.global, "__cf_call", call);
    call.dispose();
    if (job.later) {
      const ask = vm.newFunction("__cf_ask", (nameH, argsH) => {
        const id = ++asked;
        site.say({ kind: "ask", id, name: vm.getString(nameH), args: vm.getString(argsH) });
        const promise = vm.newPromise();
        open.set(id, promise);
        return promise.handle;
      });
      vm.setProp(vm.global, "__cf_ask", ask);
      ask.dispose();
    }
    const input = vm.newString(job.input);
    vm.setProp(vm.global, "__cf_input", input);
    input.dispose();

    const result = vm.evalCode(job.entry, "entry.js", { type: "module" });
    if (result.error) {
      const err = vm.dump(result.error);
      result.error.dispose();
      return failed(err);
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
          return failed(err);
        }
        if (!state.notAPromise) state.value.dispose();
        break;
      }
      const jobs = runtime.executePendingJobs();
      if (jobs.error) {
        const err = vm.dump(jobs.error);
        jobs.error.dispose();
        promise.dispose();
        return failed(err);
      }
      if (jobs.value > 0 || vm.getPromiseState(promise).type !== "pending") continue;
      if (!open.size) {
        promise.dispose();
        return failed(`The ${kind} is waiting on something that never finishes.`);
      }
      const from = performance.now();
      site.say({ kind: "wait" });
      const answers = site.hear() as [number, string][];
      deadline += performance.now() - from;
      for (const [id, answer] of answers) {
        const waiting = open.get(id);
        if (!waiting) continue;
        const text = vm.newString(answer);
        waiting.resolve(text);
        text.dispose();
        waiting.dispose();
        open.delete(id);
      }
    }
    promise.dispose();
    const out = vm.getProp(vm.global, "__cf_result");
    const html = vm.typeof(out) === "string" ? vm.getString(out) : undefined;
    out.dispose();
    return html === undefined
      ? { kind: "failed", why: "error", message: `The ${kind} did not return a result.` }
      : { kind: "done", result: html };
  };

  let answer: End;
  let broken = false;
  try {
    answer = evaluate();
  } catch (err) {
    answer = failed(err);
    broken = true;
  }
  // Code stopped by a limit, or in the middle of the engine's own work (such as out of stack), was
  // stopped wherever it was. That can leave the engine holding things it can't free, and cleaning up
  // would then abort. So this thread isn't used again, and its memory goes with it.
  if (answer.kind === "failed" && answer.why !== "error") broken = true;
  if (!broken)
    try {
      for (const waiting of open.values()) waiting.dispose();
      vm.dispose();
      runtime.dispose();
    } catch {
      broken = true;
    }
  // The engine's memory grows and never shrinks, so after an unusually large run a new thread is smaller.
  if (engine.getWasmMemory().buffer.byteLength > mostKept) broken = true;
  return broken ? { ...answer, broken } : answer;
}

function failure(dumped: unknown, late: boolean, kind: Job["kind"]): Failure {
  const { message: said, stack } = (
    typeof dumped === "object" && dumped !== null ? dumped : {}
  ) as { message?: unknown; stack?: unknown };
  const message = String(said ?? dumped);
  // Memory first: on a busy machine a script can run out of memory after its deadline has passed.
  if (/out of memory/i.test(message))
    return { kind: "failed", why: "memory", message: `The ${kind} used too much memory.` };
  if (/interrupted/i.test(message) || late)
    return { kind: "failed", why: "timeout", message: `The ${kind} took too long.` };
  // Where it happened in the theme or plugin's own files, which is what its author needs.
  const where = typeof stack === "string" && stack ? { where: stack.trimEnd() } : {};
  return { kind: "failed", why: "error", message, ...where };
}
