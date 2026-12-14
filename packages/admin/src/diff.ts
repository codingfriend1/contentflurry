// A small text diff for comparing versions: paragraphs are matched first, then the words inside
// paragraphs that changed, so a one-word edit shows as one word, not a whole rewritten paragraph.

export type Piece = { kind: "same" | "added" | "removed"; text: string };

/** Longest-common-subsequence diff of two token lists. */
function lcs(a: string[], b: string[]): Piece[] {
  const n = a.length;
  const m = b.length;
  // Big inputs fall back to "all removed, all added" rather than using a lot of memory.
  if (n * m > 4_000_000) {
    return [
      ...(n ? [{ kind: "removed" as const, text: a.join("") }] : []),
      ...(m ? [{ kind: "added" as const, text: b.join("") }] : []),
    ];
  }
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      (table[i] as Uint32Array)[j] =
        a[i] === b[j]
          ? ((table[i + 1] as Uint32Array)[j + 1] as number) + 1
          : Math.max(
              (table[i + 1] as Uint32Array)[j] as number,
              (table[i] as Uint32Array)[j + 1] as number,
            );
  const out: Piece[] = [];
  const push = (kind: Piece["kind"], text: string) => {
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push("same", a[i] as string);
      i++;
      j++;
    } else if (
      ((table[i + 1] as Uint32Array)[j] as number) >= ((table[i] as Uint32Array)[j + 1] as number)
    ) {
      push("removed", a[i++] as string);
    } else {
      push("added", b[j++] as string);
    }
  }
  while (i < n) push("removed", a[i++] as string);
  while (j < m) push("added", b[j++] as string);
  return out;
}

const words = (text: string) => text.match(/\s+|[^\s]+/g) ?? [];

/** Diff two texts: by paragraph, then by word inside changed paragraphs. */
export function diffText(before: string, after: string): Piece[] {
  const paras = (t: string) => t.split(/(\n+)/).filter((x) => x !== "");
  const blocks = lcs(paras(before), paras(after));
  const out: Piece[] = [];
  for (let k = 0; k < blocks.length; k++) {
    const cur = blocks[k] as Piece;
    const next = blocks[k + 1];
    // A removed paragraph followed by an added one is usually an edit: show it word by word.
    if (cur.kind === "removed" && next?.kind === "added") {
      out.push(...lcs(words(cur.text), words(next.text)));
      k++;
    } else {
      out.push(cur);
    }
  }
  return out;
}
