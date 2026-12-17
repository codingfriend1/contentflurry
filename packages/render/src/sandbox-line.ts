import { type MessagePort, receiveMessageOnPort } from "node:worker_threads";

const ends = { site: 0, sandbox: 1 } as const;

/**
 * One end of a line between two threads, where each can stand still until the other says something.
 * That lets a theme ask the site for a post and have it at once, without anything async inside the sandbox.
 * Times are counted with `performance.now()`, which a change of the clock doesn't move.
 */
export class Line<Out, In> {
  readonly #port: MessagePort;
  readonly #signals: Int32Array;
  readonly #mine: number;

  constructor(port: MessagePort, signals: SharedArrayBuffer, end: keyof typeof ends) {
    this.#port = port;
    this.#signals = new Int32Array(signals);
    this.#mine = ends[end];
  }

  say(message: Out): void {
    this.#port.postMessage(message);
    const theirs = 1 - this.#mine;
    Atomics.add(this.#signals, theirs, 1);
    Atomics.notify(this.#signals, theirs);
  }

  /** Stand still until the other end says something. `undefined` when it took longer than `ms`. */
  hear(ms = Number.POSITIVE_INFINITY): In | undefined {
    const until = performance.now() + ms;
    for (;;) {
      const heard = Atomics.load(this.#signals, this.#mine);
      const got = receiveMessageOnPort(this.#port);
      if (got) return got.message as In;
      const left = until - performance.now();
      if (left <= 0) return undefined;
      Atomics.wait(this.#signals, this.#mine, heard, left);
    }
  }

  /** The same, while the rest of this thread goes on: the site answers other visitors meanwhile. */
  async heard(ms = Number.POSITIVE_INFINITY): Promise<In | undefined> {
    const until = performance.now() + ms;
    for (;;) {
      const heard = Atomics.load(this.#signals, this.#mine);
      const got = receiveMessageOnPort(this.#port);
      if (got) return got.message as In;
      const left = until - performance.now();
      if (left <= 0) return undefined;
      const wait = Atomics.waitAsync(this.#signals, this.#mine, heard, left);
      if (!wait.async) continue;
      // Waiting like this doesn't keep Node running by itself, so a command such as an export would end halfway.
      const running = setTimeout(() => {}, Math.min(left, 2 ** 31 - 1));
      await wait.value;
      clearTimeout(running);
    }
  }
}
