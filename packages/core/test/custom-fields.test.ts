import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { f } from "@contentflurry/schema";
import { describe, expect, it } from "vitest";
import { builtInTypes } from "../src/content/built-in-types.ts";
import { Broker, openDatabase, type Principal, toProblem } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const editor: Principal = { id: "user:e", kind: "user", name: "E", roles: ["editor"] };
const visitor: Principal = { id: "system:public", kind: "system", name: "Visitor", roles: [] };
const claude: Principal = { id: "agent:c", kind: "agent", name: "Claude", roles: ["owner"] };

function site() {
  const dir = mkdtempSync(join(tmpdir(), "cf-fields-"));
  const db = openDatabase(":memory:");
  const open = () =>
    new Broker({
      db,
      mediaDir: join(dir, "media"),
      backupDir: join(dir, "backups"),
      confirmChanges: false,
    });
  return { broker: open(), open };
}
const post = (broker: Broker, data: Record<string, unknown> = {}) =>
  broker.createDraft(owner, "posts", { title: "Garlic", slug: "garlic", ...data });
const fix = (run: () => unknown) => {
  try {
    run();
  } catch (err) {
    return toProblem(err).detail;
  }
  return "nothing went wrong";
};

describe("fields of your own", () => {
  it("is a field like any other, also after the site starts again", () => {
    const { broker, open } = site();
    const name = broker.fields.create(
      owner,
      "posts",
      f.text({ label: "In short", multiline: true }),
    );
    expect(name).toBe("in_short");
    const { id } = post(broker, { in_short: "Plant it in autumn." });
    broker.publish(owner, id);
    expect(open().get(visitor, id).data.in_short).toBe("Plant it in autumn.");
    expect(broker.search.find(visitor, "autumn")).toHaveLength(1);
    expect(fix(() => post(broker, { in_short: 5, slug: "x" }))).toContain("in_short");
    // Only this site has it.
    expect(builtInTypes.posts?.fields).not.toHaveProperty("in_short");
    expect(broker.types.pages?.fields).not.toHaveProperty("in_short");
    expect(site().broker.types.posts?.fields).not.toHaveProperty("in_short");
  });

  it("is kept for the owner and managers", () => {
    const { broker } = site();
    for (const p of [editor, claude, visitor])
      expect(() => broker.fields.create(p, "posts", f.text({ label: "Mood" }))).toThrow();
    expect(() => broker.fields.create(owner, "menus", f.text({ label: "Mood" }))).toThrow();
  });

  it("goes on categories and tags too", () => {
    const { broker, open } = site();
    broker.fields.create(owner, "categories", f.text({ label: "Subtitle" }));
    const data = { name: "Soups", slug: "soups", subtitle: "For cold days" };
    const { id } = broker.createDraft(owner, "categories", data);
    broker.publish(owner, id);
    expect(open().get(visitor, id).data).toEqual(data);
    expect(broker.types.tags?.fields).not.toHaveProperty("subtitle");
  });

  it("gets a name that nothing else uses", () => {
    const { broker } = site();
    const add = (label: string, wanted?: string) =>
      broker.fields.create(owner, "posts", f.text({ label }), wanted);
    expect(add("Author")).toBe("author_2");
    expect(add("Constructor")).toBe("constructor_2");
    expect(add("Published")).toBe("published_2");
    expect(add("日本")).toBe("field");
    expect(add("Été 2026!")).toBe("ete_2026");
    expect(add("Old name", "_old-site_key")).toBe("old_site_key");
    expect(fix(() => add("Excerpt"))).toContain("already a field called “Excerpt”");
    expect(fix(() => add("  "))).toContain("it needs a name");
  });

  it("hides what's in a removed field everywhere, and brings it back", () => {
    const { broker } = site();
    broker.fields.create(owner, "posts", f.text({ label: "Mood" }));
    const { id, versionId } = post(broker, { mood: "sunny" });
    broker.publish(owner, id);
    broker.fields.remove(owner, "posts", "mood");
    expect(broker.get(visitor, id).data).not.toHaveProperty("mood");
    expect(broker.get(owner, id, { drafts: true }).data).not.toHaveProperty("mood");
    expect(broker.search.find(visitor, "sunny")).toHaveLength(0);
    // Editing and publishing go on as usual, and don't lose it.
    broker.updateDraft(owner, id, { title: "More garlic" }, { baseVersionId: versionId });
    broker.publish(owner, id);
    broker.fields.restore(owner, "posts", "mood");
    expect(broker.get(visitor, id).data).toMatchObject({ title: "More garlic", mood: "sunny" });
    // A new one with the same name doesn't get the old one's values.
    broker.fields.remove(owner, "posts", "mood");
    expect(broker.fields.create(owner, "posts", f.number({ label: "Mood" }))).toBe("mood_2");
  });

  it("keeps a choice that's in use", () => {
    const { broker } = site();
    broker.fields.create(
      owner,
      "posts",
      f.choice({ easy: "Easy", hard: "Hard" }, { label: "Level" }),
    );
    post(broker, { level: "hard" });
    const change = (choices: Record<string, string>) =>
      broker.fields.update(owner, "posts", "level", { choices });
    expect(fix(() => change({ easy: "Easy" }))).toContain("1 item has “Hard” chosen");
    change({ hard: "Difficult" });
    expect(broker.fields.find(owner)[0]?.field).toMatchObject({ choices: { hard: "Difficult" } });
    expect(fix(() => change({}))).toContain("at least one thing");
  });

  it("moves them, and tells pages to draw again", () => {
    const { broker } = site();
    for (const label of ["One", "Two", "Three"])
      broker.fields.create(owner, "posts", f.text({ label }));
    const told: string[][] = [];
    broker.onPublicChange((tags) => told.push(tags));
    broker.fields.move(owner, "posts", "three", "up");
    broker.fields.move(owner, "posts", "one", "up");
    const all = Object.keys(broker.types.posts?.fields ?? {});
    // Right before the ones about search engines.
    expect(all.slice(all.indexOf("one"))).toEqual([
      "one",
      "three",
      "two",
      "searchTitle",
      "searchDescription",
      "hideFromSearch",
    ]);
    expect(told).toEqual([["*"]]);
  });

  it("comes back with a backup", async () => {
    const { broker } = site();
    broker.fields.create(owner, "pages", f.text({ label: "Mood" }));
    const backup = broker.backups.create(owner);
    broker.fields.remove(owner, "pages", "mood");
    broker.fields.create(owner, "pages", f.text({ label: "Color" }));
    await broker.backups.restore(owner, backup.name);
    expect(broker.types.pages?.fields).toHaveProperty("mood");
    expect(broker.types.pages?.fields).not.toHaveProperty("color");
  });
});
