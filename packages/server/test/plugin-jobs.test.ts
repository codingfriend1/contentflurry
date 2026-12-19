import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { expect, it } from "vitest";
import { createSite } from "../src/index.ts";

it("a site tells its plugins what happened, and runs nothing as a static copy", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cf-jobs-"));
  mkdirSync(join(dir, "plugins/herald"), { recursive: true });
  writeFileSync(
    join(dir, "plugins/herald/plugin.ts"),
    `import { definePlugin, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "herald", version: "1.0.0", description: "Notes what went live.",
  permissions: ["content:read:posts"],
  types: { herald_note: type.collection({ fields: { text: f.text() } }) },
  on: { "content.published:posts": "note" },
  handlers: { note: async ({ doc, content }) => { await content.herald_note.create({ text: String(doc.title) }); } },
});`,
  );
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default { theme: "@contentflurry/theme-starter", plugins: ["./plugins/herald"] };\n`,
  );
  const env = readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") });
  const open = (staticSite = false) =>
    createSite(dir, env, createLogger({ sink: () => {} }), { staticSite });
  const s = await open();
  const owner = s.broker.principal(ownerPrincipal);
  s.broker.approvePlugin(owner, "herald", ["content:read:posts", "event:content.published:posts"]);
  const publish = (slug: string) =>
    s.broker.publish(owner, s.broker.createDraft(owner, "posts", { title: slug, slug }).id);
  publish("one");
  publish("two");
  await s.runPluginJobs?.();
  const notes = s.broker.query(owner, "herald_note", { drafts: true });
  expect(notes.map((n) => n.data.text).sort()).toEqual(["one", "two"]);
  s.close();
  const copy = await open(true);
  expect(copy.runPluginJobs).toBeUndefined();
  copy.close();
});
