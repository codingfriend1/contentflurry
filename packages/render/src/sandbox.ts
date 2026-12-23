import { isContentFlurryError } from "@contentflurry/core";
import {
  runInSandbox as run,
  runInSandboxNow as runNow,
  type SandboxRun,
  type Space,
  sandboxThreads,
} from "@contentflurry/sandbox";
import { withHint } from "./hints.ts";
import { vendorModules } from "./vendor.ts";

export { type HostCall, SandboxError, type SandboxLimits } from "@contentflurry/sandbox";

/** Who runs in a sandbox: decides the module namespace and the words in error messages. */
export type SandboxKind = "theme" | "plugin";

export const spaces: Record<SandboxKind, Space> = {
  theme: { name: "theme", allowed: "preact, preact/hooks, @contentflurry/theme-sdk" },
  plugin: { name: "plugin", allowed: "@contentflurry/plugin-sdk" },
};

// Themes and plugins run in the sandbox library (D-020, D-170, D-205). Every thread gets Preact once,
// and the code inside reads only the errors written for it.
sandboxThreads({ shared: vendorModules, shown: isContentFlurryError });

export type ThemeRun = Omit<SandboxRun, "space" | "shared" | "hint"> & {
  /** Default "theme". Plugins get no vendor packages (no preact), only the modules they're given. */
  kind?: SandboxKind;
};

const options = ({ kind = "theme", ...rest }: ThemeRun): SandboxRun => ({
  ...rest,
  space: spaces[kind],
  shared: kind === "theme",
  hint: (message) => withHint(message, kind),
});

export const runInSandbox = (job: ThemeRun) => run(options(job));
export const runInSandboxNow = (job: Omit<ThemeRun, "later">) => runNow(options(job));
