/** Case and the way an accent is typed don't matter. */
export const plain = (text: string): string => text.normalize("NFC").toLowerCase().trim();

/**
 * Whether a text looks like a pattern: `#` is a digit, `@` a letter and `*` anything. The rest is
 * itself. It only ever goes back to the last `*`, so no pattern can make it slow the way a regular
 * expression can.
 */
export function looksLike(pattern: string, text: string): boolean {
  const p = [...plain(pattern)];
  const t = [...plain(text)];
  const fits = (want: string | undefined, letter: string) =>
    want === "#" ? /\d/.test(letter) : want === "@" ? /\p{L}/u.test(letter) : want === letter;
  let i = 0;
  let star = -1;
  let from = 0;
  let j = 0;
  while (j < t.length) {
    if (p[i] === "*") {
      star = i++;
      from = j;
    } else if (i < p.length && fits(p[i], t[j] as string)) {
      i++;
      j++;
    } else if (star >= 0) {
      i = star + 1;
      j = ++from;
    } else return false;
  }
  return p.slice(i).every((x) => x === "*");
}
