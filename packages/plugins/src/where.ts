import * as nodeModule from "node:module";

/** The first place in a plugin's own files that an error's stack names. */
function placeOf(err: unknown): { file: string; line: number } | null {
  const stack = err instanceof Error ? (err.stack ?? "") : "";
  const frame = /plugin:([\w./-]+):(\d+)/.exec(stack);
  if (frame) return { file: frame[1] as string, line: Number(frame[2]) };
  return null;
}

/**
 * "plugin.ts, line 12: return title.trim();". Compiling a plugin keeps every line where it was, so
 * this is the line its author wrote.
 */
function placeText(file: string, line: number, sources: Record<string, string>): string {
  const code = sources[file]?.split("\n")[line - 1]?.trim() ?? "";
  return `${file}, line ${line}${code ? `: ${code.length > 100 ? `${code.slice(0, 99)}…` : code}` : ""}`;
}

/** What went wrong in a plugin's code and where, for its author and the site's owner. */
export function explain(err: unknown, sources: Record<string, string>): string {
  const message = (err instanceof Error ? err.message : String(err)).replaceAll("plugin:", "");
  if (/export 'default' in module 'plugin\.tsx?'/.test(message))
    return "plugin.ts (or plugin.tsx) has to contain `export default definePlugin({ ... })`";
  const missing = /^Could not find export '(\w+)' in module '([^']+)'/.exec(message);
  if (missing) return `${missing[2]} has nothing called "${missing[1]}" to import`;
  const place = placeOf(err);
  return place ? `${message} (${placeText(place.file, place.line, sources)})` : message;
}

/** The same for code that can't be read at all. The compiler says where in words of its own. */
export function explainSyntax(err: unknown, file: string, sources: Record<string, string>): string {
  // Node.js can read TypeScript too, and names the place more exactly than the compiler does.
  try {
    nodeModule.stripTypeScriptTypes(sources[file] ?? "");
  } catch (better) {
    const at = better instanceof Error ? /^\S*:(\d+)\n/.exec(better.stack ?? "") : null;
    if (at) return `${(better as Error).message} (${placeText(file, Number(at[1]), sources)})`;
  }
  const message = err instanceof Error ? err.message : String(err);
  const plain = message.replace(/^Error transforming [^:]+: /, "").replace(/ \(\d+:\d+\)$/, "");
  const line = Number(/\((\d+):\d+\)$/.exec(message)?.[1]);
  return line ? `${plain} (${placeText(file, line, sources)})` : `${file}: ${plain}`;
}
