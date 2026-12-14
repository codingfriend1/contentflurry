import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { type ContentFlurryConfig, configSchema } from "./config-schema.ts";

export const configFileName = "contentflurry.config.ts";

export async function loadConfig(siteDir: string): Promise<ContentFlurryConfig> {
  const dir = resolve(siteDir);
  const file = join(dir, configFileName);
  if (!existsSync(file)) throw new ContentFlurryError("CF-CFG001", { dir });

  let raw: unknown;
  try {
    // Node 24 strips TypeScript types natively, so site configs need no build step.
    const mod: { default?: unknown } = await import(pathToFileURL(file).href);
    raw = mod.default;
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new ContentFlurryError("CF-CFG002", { reason }, { cause });
  }
  return parseConfig(raw);
}

export function parseConfig(raw: unknown): ContentFlurryConfig {
  const result = configSchema.safeParse(raw);
  if (result.success) return result.data;
  const issues = result.error.issues
    .map((i) => `${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`)
    .join("; ");
  throw new ContentFlurryError("CF-CFG003", { issues });
}
