/** A value as PHP writes it: text, a number, yes or no, nothing, or a list with keys. */
export type PhpValue = string | number | boolean | null | Map<string, PhpValue>;

/**
 * Read what PHP's `serialize` wrote, which is how WordPress stores a list in one field. Anything else,
 * such as an object, gives `undefined`. It only reads: nothing in it can run.
 */
export function readPhp(source: string): PhpValue | undefined {
  // Lengths count bytes, not letters.
  const bytes = new TextEncoder().encode(source);
  const text = (from: number, to: number) => new TextDecoder().decode(bytes.subarray(from, to));
  let at = 0;
  const until = (end: string) => {
    const to = bytes.indexOf(end.charCodeAt(0), at);
    if (to < 0) throw new Error("It stops too early");
    const found = text(at, to);
    at = to + 1;
    return found;
  };
  /** Only digits, so reading always moves forward and ends with the text. */
  const count = () => {
    const found = until(":");
    if (!/^\d+$/.test(found)) throw new Error("Not a length");
    return Number(found);
  };
  const expect = (char: string) => {
    if (bytes[at++] !== char.charCodeAt(0)) throw new Error(`Expected ${char}`);
  };
  const read = (depth: number): PhpValue => {
    const kind = text(at, at + 1);
    at++;
    if (kind === "N") {
      expect(";");
      return null;
    }
    expect(":");
    if (kind === "b") return until(";") === "1";
    if (kind === "i" || kind === "d") return Number(until(";"));
    if (kind === "s") {
      const length = count();
      expect('"');
      const value = text(at, at + length);
      at += length;
      expect('"');
      expect(";");
      return value;
    }
    if (kind !== "a" || depth > 20) throw new Error("Not a plain value");
    const list = new Map<string, PhpValue>();
    let left = count();
    expect("{");
    for (; left > 0; left--) {
      const key = String(read(depth + 1));
      list.set(key, read(depth + 1));
    }
    expect("}");
    return list;
  };
  if (!/^(a:\d+:\{|[sidb]:|N;)/.test(source)) return undefined;
  try {
    const value = read(0);
    return at === bytes.length ? value : undefined;
  } catch {
    return undefined;
  }
}

/** A list of words as PHP writes it. */
export const writePhpList = (words: readonly string[]): string =>
  `a:${words.length}:{${words.map((w, i) => `i:${i};s:${new TextEncoder().encode(w).length}:"${w}";`).join("")}}`;
