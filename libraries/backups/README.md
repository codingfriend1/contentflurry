# Backups

The parts of keeping copies that every app needs: a database packed small and checked when it's opened, files that take no space twice, and which old copies may go.

```ts
import { compress, copyFiles, decompress, outdated } from "@contentflurry/backups";

compress("site.db", "backup/site.db.zst"); // `zstd -d` opens it too
await decompress("backup/site.db.zst", "restored.db"); // DamagedCopy when it was cut short or changed

copyFiles("media", "backup/media"); // linked where the disk allows, so they take no extra space

// Seven days, then one a week for four weeks. By hand: never.
outdated(backups, { daily: { newest: 7, weeks: 4 }, "before-update": { newest: 5 } }); // names
```

- **However large.** Files are packed and opened in pieces, so a big database never has to fit in memory.
- **Never half a copy.** Each piece has a checksum, and `decompress` also compares an SQLite file's size with what its own header says. When something's wrong, nothing is left behind.
- **`spaceUsed(folder, besides)`** says how much space copies add. A file that several of them hold, or that `besides` still has, is one file on the disk.
