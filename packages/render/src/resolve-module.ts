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
