import { transform } from "sucrase";

/** TypeScript + JSX → plain ES module JavaScript. Pure JS, so it works inside the Claude desktop app. */
export function compileModule(source: string, filename: string): string {
  const isTs = /\.tsx?$/.test(filename);
  const isJsx = /\.[jt]sx$/.test(filename);
  return transform(source, {
    transforms: [...(isTs ? (["typescript"] as const) : []), ...(isJsx ? (["jsx"] as const) : [])],
    jsxRuntime: "automatic",
    jsxImportSource: "preact",
    production: true,
    // The sandbox and browsers know today's JavaScript, and what plugins do is read from this.
    disableESTransforms: true,
    filePath: filename,
  }).code;
}
