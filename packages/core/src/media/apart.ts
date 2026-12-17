import { Worker } from "node:worker_threads";
import type { makeSizes } from "./sizes.ts";

type Made = Awaited<ReturnType<typeof makeSizes>>;

/** How long a thread with nothing to do is kept, in case more images come. */
const idleMs = 30_000;

let worker: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let next = 0;
const waiting = new Map<number, { resolve: (made: Made) => void; reject: (err: Error) => void }>();

function thread(): Worker {
  if (worker) return worker;
  const file = `./sizes-worker${import.meta.url.endsWith(".ts") ? ".ts" : ".js"}`;
  const made = new Worker(new URL(file, import.meta.url), { env: {}, execArgv: [] });
  made.on("message", ({ id, made: result, error }: { id: number; made?: Made; error?: string }) => {
    const job = waiting.get(id);
    waiting.delete(id);
    if (result) job?.resolve(result);
    else job?.reject(new Error(error ?? "The image couldn't be read."));
    rest();
  });
  const gone = (err: unknown) => {
    if (worker === made) worker = undefined;
    for (const job of waiting.values())
      job.reject(err instanceof Error ? err : new Error("The thread for images stopped."));
    waiting.clear();
  };
  made.on("error", gone);
  made.on("exit", gone);
  worker = made;
  return made;
}

/** With nothing left to do, it doesn't keep Node running, and goes after a while. */
function rest(): void {
  if (waiting.size || !worker) return;
  worker.unref();
  const going = worker;
  idle = setTimeout(() => {
    if (worker === going && !waiting.size) {
      worker = undefined;
      void going.terminate();
    }
  }, idleMs);
  idle.unref();
}

/** `makeSizes`, in a thread of its own, so the site goes on answering visitors meanwhile. */
export function makeSizesApart(bytes: Uint8Array, mime: string): Promise<Made> {
  if (idle) clearTimeout(idle);
  const to = thread();
  to.ref();
  const id = next++;
  return new Promise<Made>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    to.postMessage({ id, bytes, mime });
  });
}
