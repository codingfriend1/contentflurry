import {
  closeSync,
  createReadStream,
  createWriteStream,
  fsyncSync,
  openSync,
  readSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { pipeline } from "node:stream/promises";
import { constants, createZstdDecompress, zstdCompressSync } from "node:zlib";

/** A packed file that was cut short or changed. */
export class DamagedCopy extends Error {}

/**
 * Compress a file in pieces, so a large database never has to fit in memory. Each piece is a whole
 * Zstandard frame with a checksum, and frames after each other are one valid file.
 */
export function compress(from: string, to: string): void {
  const source = openSync(from, "r");
  const target = openSync(to, "wx", 0o600);
  try {
    const piece = Buffer.allocUnsafe(16 * 1024 * 1024);
    for (let n = readSync(source, piece); n > 0; n = readSync(source, piece)) {
      const packed = zstdCompressSync(piece.subarray(0, n), {
        params: { [constants.ZSTD_c_checksumFlag]: 1 },
      });
      for (let at = 0; at < packed.length; ) at += writeSync(target, packed, at);
    }
    fsyncSync(target);
  } finally {
    closeSync(source);
    closeSync(target);
  }
}

/**
 * Unpack an SQLite database into a file of its own, ready to read. One that was cut short or changed
 * is refused, and leaves nothing behind.
 */
export async function decompress(from: string, to: string): Promise<void> {
  try {
    await pipeline(
      createReadStream(from),
      createZstdDecompress(),
      createWriteStream(to, { mode: 0o600, flush: true }),
    );
    if (!isWhole(to)) throw new DamagedCopy("It isn't as long as it says");
  } catch (err) {
    rmSync(to, { force: true });
    // What the unpacking itself says, unlike a full disk or a file that can't be read.
    const damaged = /^Z(_|STD)/.test(String((err as NodeJS.ErrnoException).code));
    throw damaged ? new DamagedCopy("It can't be unpacked", { cause: err }) : err;
  }
}

/**
 * Whether a database file is as long as its own header says. The checksums notice a changed or cut
 * piece, but not a whole piece missing from the end.
 */
function isWhole(file: string): boolean {
  const header = Buffer.alloc(100);
  const fd = openSync(file, "r");
  try {
    readSync(fd, header);
  } finally {
    closeSync(fd);
  }
  // SQLite writes its largest page size, 65536, as 1.
  const pageSize = header.readUInt16BE(16) === 1 ? 65_536 : header.readUInt16BE(16);
  return pageSize > 0 && statSync(file).size === pageSize * header.readUInt32BE(28);
}
