import { stdout } from "node:process";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import {
  ContentFlurryError,
  createLogger,
  isContentFlurryError,
  readEnv,
} from "@contentflurry/core";
import { importWordPress } from "@contentflurry/import-wordpress";
import { createSite } from "@contentflurry/server";
import { serve } from "@hono/node-server";
import { runDoctor } from "./doctor.ts";
import { t } from "./messages.ts";

export { compareVersions, runDoctor } from "./doctor.ts";

const label = { pass: "checkPassed", warn: "checkWarned", fail: "checkFailed" } as const;

export async function main(
  argv: string[],
  env: Record<string, string | undefined>,
  nodeVersion: string,
  out: (line: string) => void = (l) => stdout.write(`${l}\n`),
): Promise<number> {
  const [command = "help", siteDir = "."] = argv;
  try {
    switch (command) {
      case "help":
      case "--help":
      case "-h":
        out(t("help"));
        return 0;
      case "doctor": {
        const { checks } = await runDoctor(siteDir, env, nodeVersion);
        for (const c of checks) {
          out(`[${t(label[c.status])}] ${c.name}: ${c.detail}`);
          if (c.fix) out(`    ${t("fixLabel")}: ${c.fix}`);
        }
        const failed = checks.filter((c) => c.status === "fail").length;
        out(failed ? t("doctorProblems", { count: failed }) : t("doctorAllGood"));
        return failed ? 1 : 0;
      }
      case "dev": {
        const parsed = readEnv(env);
        const log = createLogger({ level: parsed.logLevel });
        const site = await createSite(siteDir, parsed, log);
        await new Promise<void>((ready) => {
          serve({ fetch: site.app.fetch, port: parsed.port, hostname: "127.0.0.1" }, () => ready());
        });
        const url = `http://localhost:${parsed.port}`;
        out(t("devRunning", { url }));
        // The terminal is the owner's own, so printing a one-time sign-in link here is fine.
        out(t("devAdmin", { link: createLoginLink(site.secret, url) }));
        const owner = site.broker.principal(ownerPrincipal);
        if (!site.broker.passkeys(owner).length) out(t("devSetup"));
        // Keep running until the process is stopped.
        await new Promise(() => {});
        return 0;
      }
      case "sign-in": {
        // The owner's way in without Claude, for example after losing every passkey with no email
        // set up. Anyone who can run this already controls the site's files.
        const parsed = readEnv(env);
        const log = createLogger({ level: parsed.logLevel });
        const site = await createSite(siteDir, parsed, log);
        out(
          t("signInLink", {
            link: createLoginLink(site.secret, `http://localhost:${parsed.port}`),
          }),
        );
        return 0;
      }
      case "import": {
        const [, url, folder = "."] = argv.filter((a) => !a.startsWith("--"));
        if (!url) {
          out(t("importNeedsUrl"));
          return 1;
        }
        const parsed = readEnv(env);
        const log = createLogger({ level: parsed.logLevel });
        const site = await createSite(folder, parsed, log);
        const report = await importWordPress(
          site.broker,
          site.broker.principal(ownerPrincipal),
          url,
          {
            publish: !argv.includes("--drafts"),
            log,
            progress: out,
          },
        );
        const n = (k: keyof typeof report.counts) => report.counts[k].created;
        out(
          t("importDone", {
            posts: n("posts"),
            pages: n("pages"),
            categories: n("categories"),
            tags: n("tags"),
            images: n("images"),
            published: report.published,
            redirects: report.redirects,
          }),
        );
        for (const note of report.notes) out(t("importNote", { note }));
        return 0;
      }
      default:
        throw new ContentFlurryError("CF-CLI001", { command });
    }
  } catch (err) {
    if (!isContentFlurryError(err)) throw err;
    out(`${err.code}: ${err.message}`);
    out(`    ${t("fixLabel")}: ${err.fix}`);
    return 1;
  }
}
