/**
 * The plain files in a tar archive, by path. Only reads: nothing is written to disk, and links,
 * devices and anything else that isn't a file are left out.
 */
export function readTar(tar: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const text = (from: number, length: number) => {
    const field = tar.subarray(from, from + length);
    const end = field.indexOf(0);
    return field.subarray(0, end < 0 ? length : end).toString("utf8");
  };
  // A path that doesn't fit its field comes in a block of its own before the file.
  let longPath: string | null = null;
  for (let at = 0; at + 512 <= tar.length; ) {
    if (tar[at] === 0) break;
    const size = Number.parseInt(text(at + 124, 12).trim() || "0", 8);
    if (!Number.isSafeInteger(size) || size < 0 || at + 512 + size > tar.length)
      throw new Error("The archive is damaged");
    const kind = String.fromCharCode(tar[at + 156] ?? 0);
    const body = tar.subarray(at + 512, at + 512 + size);
    const folder = text(at + 257, 5) === "ustar" ? text(at + 345, 155) : "";
    if (kind === "x")
      longPath = /(?:^|\n)\d+ path=([^\n]+)\n/.exec(body.toString("utf8"))?.[1] ?? null;
    else if (kind === "L") longPath = body.toString("utf8").replace(/\0.*$/s, "");
    else {
      const path = longPath ?? `${folder ? `${folder}/` : ""}${text(at, 100)}`;
      longPath = null;
      if (kind === "0" || kind === "\0") files.set(path, Buffer.from(body));
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}
