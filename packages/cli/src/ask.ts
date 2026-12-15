import { stdout } from "node:process";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { ContentFlurryError } from "@contentflurry/core";
import type { Ask } from "./deploy.ts";

/** Run something that asks questions. A question that starts with a lock isn't echoed as it's typed. */
export const hidden = "\u{1F512} ";

export async function withAnswers<T>(
  given: Ask | undefined,
  run: (ask: Ask) => Promise<T>,
): Promise<T> {
  if (given) return run(given);
  const tty = process.stdin.isTTY === true;
  let quiet = false;
  const echo = new Writable({
    write(text, _, next) {
      if (!quiet) stdout.write(text);
      next();
    },
  });
  // Answers are read line by line as they arrive, so typed and piped answers both work.
  const rl = createInterface({ input: process.stdin, output: echo, terminal: tty });
  const lines: string[] = [];
  const waiting: ((line: string | null) => void)[] = [];
  let ended = false;
  rl.on("line", (l) => {
    const next = waiting.shift();
    if (next) next(l);
    else lines.push(l);
  });
  rl.on("close", () => {
    ended = true;
    for (const w of waiting.splice(0)) w(null);
  });
  const read: Ask = async (q) => {
    const secret = q.startsWith(hidden);
    // As the prompt, so editing the line redraws it. Without a terminal, readline doesn't print it.
    if (tty && !secret) {
      rl.setPrompt(q);
      rl.prompt();
    } else stdout.write(q);
    quiet = secret && tty;
    const line =
      lines.shift() ?? (ended ? null : await new Promise<string | null>((r) => waiting.push(r)));
    quiet = false;
    if (line === null) throw new ContentFlurryError("CF-CLI003");
    if (secret) stdout.write("\n");
    else if (!tty) stdout.write(`${line}\n`);
    return line;
  };
  try {
    return await run(read);
  } finally {
    rl.close();
  }
}
