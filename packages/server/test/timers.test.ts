import { createLogger } from "@contentflurry/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startTimers, type Timers } from "../src/timers.ts";

let logged: string[];
let timers: Timers;
beforeEach(() => {
  vi.useFakeTimers();
  logged = [];
  timers = startTimers(createLogger({ sink: (line) => logged.push(String(line)) }));
});
afterEach(() => {
  timers.stop();
  vi.useRealTimers();
});

it("does something every so often, first after one wait, at once, or when you say", async () => {
  const did: string[] = [];
  timers.every(100, "Usual", () => void did.push("usual"));
  timers.every(100, "At once", () => void did.push("at once"), { after: 0 });
  timers.every(100, "Soon", () => void did.push("soon"), { after: 10 });
  expect(did).toEqual(["at once"]);
  await vi.advanceTimersByTimeAsync(99);
  expect(did).toEqual(["at once", "soon"]);
  await vi.advanceTimersByTimeAsync(101);
  expect(did.filter((d) => d === "usual")).toHaveLength(2);
});

it("never does it twice at once, and asking for it joins what's under way", async () => {
  let times = 0;
  let finish = () => {};
  const now = timers.every(10, "Slow", () => {
    times++;
    return new Promise<void>((done) => {
      finish = done;
    });
  });
  const first = now();
  await vi.advanceTimersByTimeAsync(50);
  expect(times).toBe(1);
  expect(now()).toBe(first);
  finish();
  await first;
  await vi.advanceTimersByTimeAsync(10);
  expect(times).toBe(2);
});

it("logs a failure and goes on", async () => {
  let times = 0;
  timers.every(10, "Counting", () => {
    times++;
    throw new Error("no luck");
  });
  await vi.advanceTimersByTimeAsync(30);
  expect(times).toBe(3);
  expect(logged.join()).toContain("Counting failed");
});

it("finishes what's under way and starts nothing more, for so long at most", async () => {
  let finish = () => {};
  let [times, over] = [0, false];
  const slow = () => {
    times++;
    return new Promise<void>((done) => {
      finish = done;
    });
  };
  const now = timers.every(10, "Slow", slow);
  timers.every(10, "Other", () => void times++, { after: 30 });
  await vi.advanceTimersByTimeAsync(10);
  const waiting = timers.finish(1000).then(() => {
    over = true;
  });
  await now();
  await vi.advanceTimersByTimeAsync(500);
  expect([times, over, timers.closing.aborted]).toEqual([1, false, false]);
  finish();
  await waiting;

  void timers.track(new Promise(() => {}));
  const endless = timers.finish(1000);
  await vi.advanceTimersByTimeAsync(1000);
  await endless;
});

it("stops everything when the site closes", async () => {
  let times = 0;
  const now = timers.every(10, "Counting", () => void times++);
  timers.every(10, "Later", () => void times++, { after: 100 });
  timers.stop();
  expect(timers.closing.aborted).toBe(true);
  await now();
  await vi.advanceTimersByTimeAsync(500);
  expect(times).toBe(0);
});
