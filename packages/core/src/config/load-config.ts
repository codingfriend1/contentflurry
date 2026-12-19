import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { type ContentFlurryConfig, configSchema } from "./config-schema.ts";

export const configFileName = "contentflurry.config.ts";

let hooked = false;
/**
 * A site folder made by the desktop extension has no node_modules, so point its
 * `@contentflurry/*` imports at the copies ContentFlurry itself runs from.
 */
function resolveOwnPackages(): void {
  if (hooked) return;
  hooked = true;
  const own: Record<string, string> = {
    "@contentflurry/core": new URL("../index.ts", import.meta.url).href,
    "@contentflurry/schema": import.meta.resolve("@contentflurry/schema"),
  };
  // In a built bundle the sources are .js; keep the extension the running file has.
  if (import.meta.url.endsWith(".js"))
    own["@contentflurry/core"] = new URL("../index.js", import.meta.url).href;
  registerHooks({
    resolve(specifier, context, next) {
      const url = own[specifier];
      return url ? { url, shortCircuit: true } : next(specifier, context);
    },
  });
}

export async function loadConfig(siteDir: string): Promise<ContentFlurryConfig> {
  const dir = resolve(siteDir);
  const file = join(dir, configFileName);
  if (!existsSync(file)) throw new ContentFlurryError("CF-CFG001", { dir });

  resolveOwnPackages();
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
  const result = configSchema.safeParse(withoutOldTypes(raw));
  if (result.success) return result.data;
  const issues = result.error.issues
    // For a name that can't be used, what's wrong with it is one level down.
    .map((i) => ({
      path: i.path,
      why: (i.code === "invalid_key" && i.issues[0]?.message) || i.message,
    }))
    .map(({ path, why }) => `${path.length ? path.join(".") : "(root)"}: ${why}`)
    .join("; ");
  throw new ContentFlurryError("CF-CFG003", { issues });
}

/** Sites made before 0.15.0 have an empty `types`, which is nothing to stop a site for. */
function withoutOldTypes(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null || !("types" in raw)) return raw;
  const { types, ...rest } = raw;
  if (typeof types === "object" && types !== null && !Object.keys(types).length) return rest;
  throw new ContentFlurryError("CF-CFG003", {
    issues:
      "types: it's called `content` now. Keep each name, and write it as { url, titleField, fields } instead of type.collection({ route, title, fields })",
  });
}
