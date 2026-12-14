import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

function read(pkg: string, file: string): string {
  return readFileSync(join(dirname(require.resolve(`${pkg}/package.json`)), file), "utf8");
}

let cache: Record<string, string> | undefined;

/** For hosts with no filesystem (Cloudflare Workers): the same files, read ahead of time. */
export function provideVendorModules(modules: Record<string, string>): void {
  cache = modules;
}

/** The only bare imports theme code may use. Read by trusted core code, then handed to the sandbox. */
export function vendorModules(): Record<string, string> {
  cache ??= {
    preact: read("preact", "dist/preact.mjs"),
    "preact/hooks": read("preact", "hooks/dist/hooks.mjs"),
    "preact/jsx-runtime": read("preact", "jsx-runtime/dist/jsxRuntime.mjs"),
    "preact-render-to-string": read("preact-render-to-string", "dist/index.mjs"),
  };
  return cache;
}
