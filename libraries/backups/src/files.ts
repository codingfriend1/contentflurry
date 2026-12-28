import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { join, relative } from "node:path";

/** Copy every file under `from` into `to`, hard-linking when possible. Returns the number of files. */
export function copyFiles(from: string, to: string, overwrite = true): number {
  const all = filesIn(from);
  for (const source of all) {
    const target = join(to, relative(from, source));
    if (existsSync(target)) {
      if (!overwrite) continue;
      rmSync(target);
    }
    mkdirSync(join(target, ".."), { recursive: true });
    try {
      linkSync(source, target);
    } catch {
      copyFileSync(source, target);
    }
  }
  return all.length;
}

/** Every file under a folder, or none when there's no such folder. */
function filesIn(dir: string | undefined): string[] {
  if (!dir || !existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

/**
 * How much space the files under a folder add to those under `besides`. One that's linked in several
 * places is one file on the disk, so it's counted once or not at all.
 */
export function spaceUsed(folder: string, besides?: string): number {
  const counted = new Set(filesIn(besides).map((file) => statSync(file, { bigint: true }).ino));
  let total = 0n;
  for (const file of filesIn(folder)) {
    const { ino, size } = statSync(file, { bigint: true });
    if (!counted.has(ino)) total += size;
    counted.add(ino);
  }
  return Number(total);
}
