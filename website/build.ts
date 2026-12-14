// Builds ContentFlurry's own website: loads the Markdown guides in content/guides into a fresh
// site and exports it as plain files. Run with `pnpm website:build`; output goes to website/dist.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ownerPrincipal } from "@contentflurry/admin";
import { exportSite } from "@contentflurry/cli";
import { createLogger, markdownToDoc, readEnv } from "@contentflurry/core";
import { createSite } from "@contentflurry/server";

const here = fileURLToPath(new URL(".", import.meta.url));
const publicUrl = process.env.CONTENTFLURRY_PUBLIC_URL ?? "http://localhost:4322";
const dataDir = mkdtempSync(join(tmpdir(), "cf-website-"));
const env = readEnv({ ...process.env, CONTENTFLURRY_DATA_DIR: dataDir });
const log = createLogger({ level: "warn" });

const site = await createSite(here, env, log);
const owner = site.broker.principal(ownerPrincipal);
const publish = (type: string, data: Record<string, unknown>) =>
  site.broker.publish(owner, site.broker.createDraft(owner, type, data).id);

publish("site", {
  title: "ContentFlurry",
  tagline: "open-source publishing for the AI age",
  timezone: "UTC",
});

const dir = join(here, "content", "guides");
for (const file of readdirSync(dir)
  .filter((f) => f.endsWith(".md"))
  .sort()) {
  const text = readFileSync(join(dir, file), "utf8");
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!match) throw new Error(`${file} needs a front matter block`);
  const meta = Object.fromEntries(
    (match[1] as string).split("\n").map((line) => {
      const at = line.indexOf(":");
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }),
  );
  publish("guide", {
    title: meta.title,
    slug: file.replace(/^\d+[a-z]?-/, "").replace(/\.md$/, ""),
    summary: meta.summary,
    section: meta.section,
    order: Number(meta.order),
    body: markdownToDoc(match[2] as string),
  });
}

const report = await exportSite(here, join(here, "dist"), publicUrl, env, log);
rmSync(dataDir, { recursive: true, force: true });
process.stdout.write(`Built ${report.pages} pages and ${report.files} files in ${report.outDir}\n`);
