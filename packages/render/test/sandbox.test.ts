import { spawn } from "node:child_process";
import { Worker } from "node:worker_threads";
import { describe, expect, it, vi } from "vitest";
import { compileModule, runInSandbox, runInSandboxNow } from "../src/index.ts";

const run = (code: string, limits = {}) =>
  runInSandbox({
    entry: `globalThis.__cf_result = String(await (async () => { ${code} })());`,
    modules: {},
    host: () => null,
    input: {},
    limits,
  });

describe("theme sandbox escape suite", () => {
  it.each([
    ["process", "return typeof process"],
    ["require", "return typeof require"],
    ["fetch", "return typeof fetch"],
    ["XMLHttpRequest", "return typeof XMLHttpRequest"],
    ["WebSocket", "return typeof WebSocket"],
    ["setTimeout", "return typeof setTimeout"],
    [
      "Function constructor reaches no host globals",
      "return typeof Function('return this')().process",
    ],
    [
      "constructor chain",
      "return typeof ({}).constructor.constructor('return globalThis')().require",
    ],
  ])("has no %s", async (_name, code) => {
    expect(await run(code)).toBe("undefined");
  });

  it.each(["node:fs", "fs", "node:child_process", "node:net", "http"])(
    "cannot import %s",
    async (mod) => {
      await expect(
        runInSandbox({
          entry: `import x from "${mod}"; globalThis.__cf_result = "x";`,
          modules: {},
          host: () => null,
          input: {},
        }),
      ).rejects.toThrow(/not allowed/);
    },
  );

  it("never hears about the server's own errors, which are kept for the log", async () => {
    const boom = new Error("SQLITE_BOOM at /srv/private/site.db");
    const ask = (code: string) =>
      runInSandbox({
        entry: `const r = JSON.parse(__cf_call("get", "{}")); ${code}`,
        modules: {},
        host: () => {
          throw boom;
        },
        input: {},
      });
    expect(await ask("globalThis.__cf_result = r.error;")).toBe(
      "The site couldn't do that because of a server error.",
    );
    const err = await ask("throw new Error(r.error);").catch((e: Error) => e);
    expect(err).toMatchObject({ name: "SandboxError", cause: boom });
    expect((err as Error).message).not.toContain("SQLITE");
  });

  it("cannot read files through relative imports outside the theme", async () => {
    await expect(
      runInSandbox({
        entry: `import x from "../../../etc/passwd"; globalThis.__cf_result = "x";`,
        modules: {},
        host: () => null,
        input: {},
      }),
    ).rejects.toThrow(/not found/);
  });

  it("doesn't count the site's own slow answers against the theme, but stops a theme that keeps asking", async () => {
    const busy = (ms: number) => {
      for (const until = performance.now() + ms; performance.now() < until; );
      return 1;
    };
    // Each answer takes longer than the theme's whole time, as on a busy server just after starting.
    const slow = {
      entry: `let n = 0; for (let i = 0; i < 3; i++) { n += JSON.parse(__cf_call("get", "{}")).value; for (let j = 0; j < 2e5; j++); } globalThis.__cf_result = String(n);`,
      modules: {},
      host: () => busy(300),
      input: {},
      limits: { timeoutMs: 100 },
    };
    expect(await runInSandbox(slow)).toBe("3");
    expect(runInSandboxNow(slow)).toBe("3");
    const endless = {
      ...slow,
      entry: `for (;;) JSON.parse(__cf_call("get", "{}"));`,
      host: () => busy(50),
    };
    await expect(runInSandbox(endless)).rejects.toMatchObject({ kind: "timeout" });
  }, 20_000);

  it("doesn't count time when other programs have the CPU, up to a limit", async () => {
    // Holding a whole program still is what a busy server does to it, only all at once.
    const held = async (stillMs: number) => {
      const code = `
        import { runInSandbox } from ${JSON.stringify(new URL("../src/sandbox.ts", import.meta.url).href)};
        const out = await runInSandbox({
          entry: 'globalThis.__cf_call("now", "{}"); for (let i = 0; i < 3e6; i++); globalThis.__cf_result = "done";',
          modules: {},
          // Answers a second later, so the code is sure to be under way when it's held.
          host: () => {
            console.log("working");
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
          },
          input: {},
          limits: { timeoutMs: 1000, clockMs: 5000 },
        }).catch((err) => err.kind);
        console.log(out);
      `;
      const child = spawn(process.execPath, ["--input-type=module", "-e", code]);
      let said = "";
      child.stdout.on("data", (text) => {
        if (!said) {
          child.kill("SIGSTOP");
          setTimeout(() => child.kill("SIGCONT"), stillMs);
        }
        said += text;
      });
      await new Promise((ended) => child.on("close", ended));
      return said.trim().split("\n").at(-1);
    };
    expect(await Promise.all([held(2000), held(6000)])).toEqual(["done", "timeout"]);
  }, 20_000);

  it("stops an endless loop", async () => {
    await expect(run("for (;;) {}", { timeoutMs: 200 })).rejects.toMatchObject({ kind: "timeout" });
  });

  // The engine can't stop in the middle of these by itself, so the thread has to go.
  it.each([
    ["looking through a list with no end", "[].indexOf.call({ length: 2 ** 53 - 1 }, 1)"],
    ["turning one around", "[].reverse.call({ length: 2 ** 53 - 1 })"],
    ["joining one", "[].join.call({ length: 2 ** 32 - 2 }, '')"],
    ["sorting again and again", "for (const a = Array(3e5).fill('x');;) a.sort()"],
    ["a slow pattern", "/^(a+)+$/.test('a'.repeat(60) + 'b')"],
    [
      "promises that keep making more",
      "const f = () => Promise.resolve().then(f); f(); await new Promise(() => {})",
    ],
    ["a trap in its answer", "Object.prototype.then = () => { for (;;); }; return {}"],
    [
      "a trap in its error",
      "throw new Proxy({}, { get() { for (;;); }, ownKeys() { for (;;); } })",
    ],
  ])("stops %s, and goes on with the next", async (_what, code) => {
    await expect(run(code, { timeoutMs: 100, clockMs: 300 })).rejects.toMatchObject({
      kind: "timeout",
    });
    expect(await run("return 1 + 1")).toBe("2");
  });

  it("stops them in what can't wait too", () => {
    const entry = "[].indexOf.call({ length: 2 ** 53 - 1 }, 1);";
    const job = { modules: {}, host: () => null, input: {}, limits: { timeoutMs: 100 } };
    expect(() => runInSandboxNow({ ...job, entry })).toThrow("took too long");
    expect(runInSandboxNow({ ...job, entry: "globalThis.__cf_result = 'fine'" })).toBe("fine");
  });

  it.each([
    ["itself without end", "const f = () => f(); f()"],
    ["into a very deep list", "JSON.parse('['.repeat(1e6))"],
    ["a very deep list as text", "let a = []; for (let i = 0; i < 1e5; i++) a = [a]; String(a)"],
  ])("survives code that calls %s", async (_what, code) => {
    await expect(run(code)).rejects.toMatchObject({ name: "SandboxError", kind: "error" });
    expect(await run("return 1 + 1")).toBe("2");
  });

  it.each(["not json", "", "undefined"])("refuses a call with %j for its JSON", async (args) => {
    let called = false;
    const out = await runInSandbox({
      entry: `globalThis.__cf_result = __cf_call("get", ${JSON.stringify(args)});`,
      modules: {},
      host: () => {
        called = true;
      },
      input: {},
    });
    expect(out).toContain("isn't written as the SDK does it");
    expect(called).toBe(false);
  });

  it("runs one while another waits, and one inside another", async () => {
    let answer = (_: unknown) => {};
    const waiting = runInSandbox({
      entry: `globalThis.__cf_result = await __cf_ask("slow", "{}");`,
      modules: {},
      host: () => null,
      later: () => new Promise((resolve) => (answer = resolve)),
      input: {},
    });
    const outer = runInSandbox({
      entry: `globalThis.__cf_result = __cf_call("inner", "{}");`,
      modules: {},
      host: () =>
        runInSandboxNow({
          entry: "globalThis.__cf_result = 'inside'",
          modules: {},
          host: () => null,
          input: {},
        }),
      input: {},
    });
    expect(JSON.parse(await outer)).toEqual({ value: "inside" });
    answer("at last");
    expect(JSON.parse(await waiting)).toEqual({ value: "at last" });
  });

  it("lets only so many wait for a service at once, and pages go on", async () => {
    const asked: ((v: unknown) => void)[] = [];
    const all = Array.from({ length: 20 }, () =>
      runInSandbox({
        entry: `globalThis.__cf_result = await __cf_ask("slow", "{}");`,
        modules: {},
        host: () => null,
        later: () => new Promise((resolve) => asked.push(resolve)),
        input: {},
      }),
    );
    expect(await run("return 'a page'")).toBe("a page");
    // The others go on in their own threads meanwhile, and stop at the limit.
    await vi.waitFor(() => expect(asked).toHaveLength(16));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(asked).toHaveLength(16);
    let answered = 0;
    while (answered < 20) {
      for (const answer of asked.splice(0)) {
        answer("done");
        answered++;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(await Promise.all(all)).toHaveLength(20);
  });

  it("stops runaway memory use", async () => {
    await expect(
      run("const a = []; for (;;) a.push(new Uint8Array(1e6));", {
        memoryBytes: 16e6,
        timeoutMs: 20000,
      }),
    ).rejects.toMatchObject({ kind: "memory" });
  }, 30000);

  it("keeps no state between renders", async () => {
    await run("globalThis.leak = 1; return 1");
    expect(await run("return typeof globalThis.leak")).toBe("undefined");
  });

  it("compiles TSX with escaping", async () => {
    const html = await runInSandbox({
      entry: `import { h } from "preact"; import { renderToString } from "preact-render-to-string"; import { P } from "theme:p.tsx";
        globalThis.__cf_result = renderToString(h(P, { t: JSON.parse(globalThis.__cf_input).t }));`,
      modules: {
        "theme:p.tsx": compileModule(
          "export const P = ({ t }: { t: string }) => <p>{t}</p>;",
          "p.tsx",
        ),
      },
      host: () => null,
      input: { t: "<script>alert(1)</script>" },
    });
    expect(html).toBe("<p>&lt;script>alert(1)&lt;/script></p>");
  });
});

describe("memory", () => {
  it("goes on in a new thread after a run that used a lot", async () => {
    const threads = vi.spyOn(Worker.prototype, "terminate");
    try {
      expect(await run("return 'small'")).toBe("small");
      expect(threads).not.toHaveBeenCalled();
      // The engine doesn't give memory back, so the thread that did this is ended.
      expect(await run("return 'x'.repeat(40 * 1024 * 1024).length")).toBe("41943040");
      expect(threads).toHaveBeenCalledTimes(1);
      expect(await run("return 'after'")).toBe("after");
    } finally {
      threads.mockRestore();
    }
  });
});
