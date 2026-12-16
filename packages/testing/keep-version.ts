// Run when a version is released: `node packages/testing/keep-version.ts 0.5.0`. It keeps what a full
// site's database looks like in that version, so every later one is tested on bringing it up to date.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { migrations } from "../core/src/data/migrations.ts";
import { fill, testSite } from "./test-site.ts";

const version = process.argv[2];
if (!version) throw new Error("Say which version: node packages/testing/keep-version.ts 0.5.0");
const test = await testSite();
await fill(test);
const { db } = test.site.broker as unknown as {
  db: { prepare(sql: string): { all(): Record<string, unknown>[] } };
};
// Search keeps its own tables, which a site fills again from its content.
const tables = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'search%'")
  .all()
  .map((t) => String(t.name))
  .sort();
const rows = Object.fromEntries(
  tables
    .map((t) => [t, db.prepare(`SELECT * FROM "${t}"`).all()] as const)
    .filter(([, r]) => r.length),
);
const steps = migrations.map((m) => createHash("sha256").update(m).digest("hex").slice(0, 12));
const folder = new URL("./fixtures/versions/", import.meta.url);
mkdirSync(folder, { recursive: true });
// Files are kept as base64, which JSON can hold.
const text = JSON.stringify(
  { version, steps, rows },
  (_, v) => (v instanceof Uint8Array ? { base64: Buffer.from(v).toString("base64") } : v),
  1,
);
writeFileSync(new URL(`${version}.json`, folder), `${text}\n`);
test.close();
process.exit(0);
