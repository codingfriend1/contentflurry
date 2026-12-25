import { accessSync, constants, mkdirSync, statfsSync } from "node:fs";
import { resolve } from "node:path";
import {
  type ContentFlurryConfig,
  ContentFlurryError,
  checkEnv,
  isContentFlurryError,
  loadConfig,
  readEnv,
} from "@contentflurry/core";

type CheckStatus = "pass" | "warn" | "fail";
export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
  fix?: string;
}

export const minNode = "24.11.0";

export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(".").map(Number);
  const pb = b.replace(/^v/, "").split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function fromError(name: string, err: unknown): Check {
  if (isContentFlurryError(err)) {
    return { name, status: "fail", detail: `${err.code}: ${err.message}`, fix: err.fix };
  }
  return { name, status: "fail", detail: String(err) };
}

export async function runDoctor(
  siteDir: string,
  env: Record<string, string | undefined>,
  nodeVersion: string,
  { production = false }: { production?: boolean } = {},
): Promise<{ checks: Check[]; config?: ContentFlurryConfig }> {
  const checks: Check[] = [];

  if (compareVersions(nodeVersion, minNode) >= 0) {
    checks.push({ name: "Node.js", status: "pass", detail: nodeVersion });
  } else {
    checks.push(
      fromError(
        "Node.js",
        new ContentFlurryError("CF-SYS001", { found: nodeVersion, required: minNode }),
      ),
    );
  }

  let config: ContentFlurryConfig | undefined;
  try {
    config = await loadConfig(siteDir);
    const types = Object.keys(config.content);
    checks.push({
      name: "Config",
      status: "pass",
      detail: `theme ${config.theme}; ${types.length} type(s); ${config.plugins.length} plugin(s)`,
    });
  } catch (err) {
    checks.push(fromError("Config", err));
  }

  try {
    const parsed = readEnv(env);
    checks.push({ name: "Environment", status: "pass", detail: `port ${parsed.port}` });
    for (const p of checkEnv(env, { production })) {
      checks.push({
        name: p.name,
        status: p.level === "error" ? "fail" : "warn",
        detail: `${p.name} ${p.problem}`,
        fix: p.fix,
      });
    }
    if (!parsed.secret && !production) {
      checks.push({
        name: "Secret",
        status: "warn",
        detail: "CONTENTFLURRY_SECRET is not set. A random one is fine for local testing.",
        fix: "Set CONTENTFLURRY_SECRET to a long random value before going live.",
      });
    }
    // No program can tell from inside whether a host encrypts its disks, so the operator answers once.
    const disk = env.CONTENTFLURRY_DISK_ENCRYPTED?.trim().toLowerCase();
    if (production && disk !== "yes" && disk !== "no") {
      checks.push({
        name: "Disk encryption",
        status: "warn",
        detail: "Nobody has confirmed whether the disk holding the data folder is encrypted.",
        fix: 'Check with your host (see "Encrypting the disk" in the hosting guide), then set CONTENTFLURRY_DISK_ENCRYPTED to yes or no.',
      });
    }
    const dataDir = resolve(siteDir, parsed.dataDir);
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    accessSync(dataDir, constants.W_OK);
    const fs = statfsSync(dataDir);
    const freeGb = (fs.bavail * fs.bsize) / 1024 ** 3;
    checks.push({
      name: "Data folder",
      status: freeGb < 1 ? "warn" : "pass",
      detail: `${dataDir} is writable; ${freeGb.toFixed(1)} GB free`,
      ...(freeGb < 1 ? { fix: "Free up disk space; backups and media need room." } : {}),
    });
  } catch (err) {
    checks.push(fromError("Environment", err));
  }

  return config ? { checks, config } : { checks };
}
