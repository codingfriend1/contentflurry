import { stdout } from "node:process";
import { ContentFlurryError, isContentFlurryError, loadConfig } from "@contentflurry/core";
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
      case "dev":
        await loadConfig(siteDir);
        out(t("devNotYet"));
        return 0;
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
