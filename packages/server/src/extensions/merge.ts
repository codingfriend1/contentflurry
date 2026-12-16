/** Source by path. */
export type Files = Record<string, string>;

/**
 * Combine two sets of changes to the same text: `mine` and `theirs`, both made from `base`. Returns
 * null when both changed the same lines (or lines next to each other) in different ways. Nothing is
 * guessed, because a wrong guess in a theme is hard to notice.
 */
export function mergeText(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const [b, m, t] = [lines(base), lines(mine), lines(theirs)];
  const inMine = matches(b, m);
  const inTheirs = matches(b, t);
  if (!inMine || !inTheirs) return null;
  const out: string[] = [];
  let [bi, mi, ti] = [0, 0, 0];
  while (true) {
    // The next line all three still share. What comes before it changed on one side, or on both.
    let next = bi;
    while (next < b.length && (inMine[next] === -1 || inTheirs[next] === -1)) next++;
    const end = next === b.length;
    const was = b.slice(bi, next).join("");
    const ours = m.slice(mi, end ? m.length : inMine[next]).join("");
    const other = t.slice(ti, end ? t.length : inTheirs[next]).join("");
    if (ours === was || ours === other) out.push(other);
    else if (other === was) out.push(ours);
    else return null;
    if (end) return out.join("");
    out.push(b[next] as string);
    bi = next + 1;
    mi = (inMine[next] as number) + 1;
    ti = (inTheirs[next] as number) + 1;
  }
}

/** Each line keeps its line break, so joining them gives the same text back. */
const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** For each line of `a`, where the same line is in `b`, or -1. Null when the texts are too long. */
function matches(a: string[], b: string[]): number[] | null {
  const found = new Array<number>(a.length).fill(-1);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) found[start] = start++;
  let [endA, endB] = [a.length, b.length];
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) found[--endA] = --endB;
  const [n, w] = [endA - start, endB - start];
  if (n * w > 4_000_000) return null;
  const row = w + 1;
  const longest = new Uint32Array((n + 1) * row);
  const at = (i: number, j: number) => longest[i * row + j] as number;
  for (let i = n - 1; i >= 0; i--)
    for (let j = w - 1; j >= 0; j--)
      longest[i * row + j] =
        a[start + i] === b[start + j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  for (let i = 0, j = 0; i < n && j < w; ) {
    if (a[start + i] === b[start + j]) found[start + i++] = start + j++;
    else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return found;
}

export const sameFiles = (a: Files, b: Files) =>
  JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

/** A new version (`theirs`) with the changes made here (`mine`) since `old`. */
export function combine(
  old: Files,
  mine: Files,
  theirs: Files,
): { merged: Files; clashes: string[] } {
  const merged: Files = {};
  const clashes: string[] = [];
  for (const path of [...new Set([...Object.keys(mine), ...Object.keys(theirs)])].sort()) {
    const [was, ours, next] = [old[path], mine[path], theirs[path]];
    let text: string | null | undefined;
    if (ours === next) text = ours;
    else if (next === was) text = ours;
    else if (ours === was) text = next;
    else if (was === undefined || ours === undefined || next === undefined) text = null;
    else text = mergeText(was, ours, next);
    if (text && path.endsWith(".json") && !isJson(text)) text = null;
    if (text === null) clashes.push(path);
    else if (text !== undefined) merged[path] = text;
  }
  return { merged, clashes };
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

const sortKeys = (o: Record<string, string>) =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
