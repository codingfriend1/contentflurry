import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLoginLink } from "@contentflurry/admin";
import { markdownToDoc, openDatabase } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import { migrations } from "../../core/src/data/migrations.ts";
import { testSite } from "../test-site.ts";

// Sites made with each released version, opened by this one. `keep-version.ts` makes the files.

type Cell = string | number | null | { base64: string };
interface Kept {
  version: string;
  steps: string[];
  rows: Record<string, Record<string, Cell>[]>;
}
const folder = new URL("../fixtures/versions/", import.meta.url);
const kept = readdirSync(folder).map(
  (name) => JSON.parse(readFileSync(new URL(name, folder), "utf8")) as Kept,
);

/** A site's folder as that version left it. */
function leftBy({ steps, rows }: Kept): string {
  const dir = mkdtempSync(join(tmpdir(), "cf-older-"));
  mkdirSync(join(dir, "data"));
  // The same database class, without `openDatabase` bringing the file up to date.
  const now = openDatabase(":memory:");
  const Database = now.constructor as new (file: string) => typeof now;
  const db = new Database(join(dir, "data", "site.db"));
  db.exec("PRAGMA foreign_keys = OFF");
  for (const sql of migrations.slice(0, steps.length)) db.exec(sql);
  db.exec(`PRAGMA user_version = ${steps.length}`);
  for (const [table, list] of Object.entries(rows)) {
    db.exec(`DELETE FROM "${table}"`);
    for (const row of list) {
      const names = Object.keys(row);
      db.prepare(
        `INSERT INTO "${table}" (${names.map((n) => `"${n}"`).join()}) VALUES (${names.map(() => "?").join()})`,
      ).run(
        ...Object.values(row).map((v) =>
          v && typeof v === "object" ? new Uint8Array(Buffer.from(v.base64, "base64")) : v,
        ),
      );
    }
  }
  db.close();
  return dir;
}

describe.each(kept)("a site from version $version", (old) => {
  it("went through the same steps this version has", () => {
    const steps = migrations.map((m) => createHash("sha256").update(m).digest("hex").slice(0, 12));
    // A step that's been released can't change: sites that took it won't take it again.
    expect(steps.slice(0, old.steps.length)).toEqual(old.steps);
  });

  it("opens with everything in it, and can be worked on", async () => {
    const { site, owner, close } = await testSite({ from: leftBy(old) });
    const { broker } = site;
    const { db } = broker as unknown as { db: ReturnType<typeof openDatabase> };
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
    const shape = (d: typeof db) =>
      d.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY type, name").all();
    expect(shape(db)).toEqual(shape(openDatabase(":memory:")));

    const read = async (path: string, cookie = "") => {
      const res = await site.app.request(path, { headers: { cookie } });
      return { status: res.status, text: await res.text(), headers: res.headers };
    };
    expect((await read("/")).text).toContain("Planting garlic");
    const post = broker.query(owner, "post", { where: { slug: "planting-garlic" } })[0];
    if (!post) throw new Error("The post is gone.");
    const address = old.rows.routes?.find((r) => r.document_id === post.id)?.path as string;
    const live = await read(address);
    expect(live).toMatchObject({ status: 200 });
    expect(live.text).toContain("Garlic is easy.");
    expect(live.text).not.toContain("in the fall");
    expect((await read("/about")).text).toContain("Fieldnotes");

    const draft = broker.get(owner, post.id, { draft: true });
    expect(draft.data.title).toBe("Planting garlic in the fall");
    expect(broker.history(owner, post.id).length).toBe(
      old.rows.versions?.filter((v) => v.document_id === post.id).length,
    );
    expect(broker.trashed(owner)).toHaveLength(1);
    expect(broker.upcoming(owner, 10)).toHaveLength(old.rows.schedules?.length ?? 0);
    expect(broker.people(owner).map((p) => [p.name, p.roles])).toContainEqual([
      "Sam Reed",
      ["editor"],
    ]);
    expect(broker.groups(owner).map((g) => g.name)).toEqual(["News"]);
    expect(broker.search(owner, "garlic")).not.toEqual([]);

    const next = broker.updateDraft(
      owner,
      post.id,
      { body: markdownToDoc("Plant it deep.") },
      { baseVersionId: draft.versionId },
    );
    broker.publish(owner, next.id);
    expect((await read(address)).text).toContain("Plant it deep.");

    const link = new URL(createLoginLink(site.secret, "http://localhost"));
    const cookie = (await read(link.pathname + link.search)).headers.get("set-cookie") ?? "";
    for (const page of [
      "",
      "/people",
      "/roles",
      "/groups",
      "/media",
      "/keys",
      "/backups",
      "/theme",
    ])
      expect((await read(`/admin${page}`, cookie)).status, page).toBe(200);
    close();
  });
});
