import { mkdtempSync, readFileSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it } from "vitest";
import { compress, copyFiles, DamagedCopy, decompress, outdated, spaceUsed } from "../src/index.ts";

let dir: string;
const at = (name: string) => join(dir, name);
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "backups-"));
});

it("packs a database and opens it as it was, and refuses one that was cut or changed", async () => {
  // What an SQLite file says about itself: pages of 4096 bytes, and three of them.
  const database = Buffer.alloc(3 * 4096, "words ");
  database.writeUInt16BE(4096, 16);
  database.writeUInt32BE(3, 28);
  writeFileSync(at("site.db"), database);
  compress(at("site.db"), at("site.db.zst"));
  await decompress(at("site.db.zst"), at("again.db"));
  expect(readFileSync(at("again.db")).equals(readFileSync(at("site.db")))).toBe(true);

  const packed = readFileSync(at("site.db.zst"));
  packed[packed.length - 1] = (packed.at(-1) ?? 0) ^ 1;
  writeFileSync(at("changed.zst"), packed);
  await expect(decompress(at("changed.zst"), at("bad.db"))).rejects.toThrow(DamagedCopy);
  expect(statSync(at("bad.db"), { throwIfNoEntry: false })).toBeUndefined();

  // Whole pieces, but not all of them: only the database's own header shows it.
  truncateSync(at("site.db"), 4096);
  compress(at("site.db"), at("short.zst"));
  await expect(decompress(at("short.zst"), at("bad.db"))).rejects.toThrow(DamagedCopy);
});

it("copies files without using their space twice", () => {
  const media = mkdtempSync(at("media-"));
  writeFileSync(join(media, "a.jpg"), "12345");
  expect(copyFiles(media, at("copy"))).toBe(1);
  expect(spaceUsed(at("copy"))).toBe(5);
  expect(spaceUsed(at("copy"), media)).toBe(0);
  writeFileSync(join(at("copy"), "b.jpg"), "123");
  expect(spaceUsed(at("copy"), media)).toBe(3);
  expect(spaceUsed(at("nowhere"))).toBe(0);
});

it("keeps the newest, then one a week, and what has no rule for good", () => {
  const day = (n: number) => new Date(Date.UTC(2026, 5, 30 - n)).toISOString();
  const all = Array.from({ length: 30 }, (_, n) => ({
    name: `daily ${n}`,
    createdAt: day(n),
    reason: "daily",
  }));
  const gone = outdated([...all, { name: "mine", createdAt: day(300), reason: "manual" }], {
    daily: { newest: 7, weeks: 2 },
  });
  const kept = all.map((b) => b.name).filter((name) => !gone.includes(name));
  // 30 June 2026 is a Tuesday, so a new week starts at 23 (Tuesday) and at 21 (Sunday).
  expect(kept.slice(0, 7)).toEqual(all.slice(0, 7).map((b) => b.name));
  expect(kept).toHaveLength(9);
  expect(gone).not.toContain("mine");
});
