/**
 * Whose code runs: `name` is the word in messages ("theme"), its own files are named `name:path`, and
 * `allowed` lists, for people, the packages it may import.
 */
export interface Space {
  name: string;
  allowed: string;
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** Resolve `spec` imported from module `base` to a module name the loader knows. */
export function resolveModule(
  base: string,
  spec: string,
  modules: ReadonlySet<string>,
  space: Space,
): string {
  const ns = `${space.name}:`;
  if (!spec.startsWith(".") && !spec.startsWith("/")) {
    if (modules.has(spec)) return spec;
    throw new Error(
      `Import of "${spec}" is not allowed in ${space.name}s. Allowed packages: ${space.allowed}`,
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
  throw new Error(`${capital(space.name)} module "${spec}" (imported from ${base}) was not found`);
}
