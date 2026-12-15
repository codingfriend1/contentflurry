import { ContentFlurryError, type NpmPlugin } from "@contentflurry/core";
import { isPluginSource } from "@contentflurry/plugins";
import { fetchPackage, pluginPackage } from "./npm.ts";

/** Fetches the newest version of a plugin from npm. Only its source is kept. */
export async function fetchPlugin(name: string, ask: typeof fetch): Promise<NpmPlugin> {
  const found = await fetchPackage(name, ask, pluginPackage);
  const files: Record<string, string> = {};
  for (const [path, bytes] of found.files)
    if (isPluginSource(path) && !path.includes("node_modules/"))
      files[path] = bytes.toString("utf8");
  if (!files["plugin.ts"])
    throw new ContentFlurryError("CF-PLG012", {
      name,
      reason: "it isn't a ContentFlurry plugin, because it has no plugin.ts",
    });
  return { package: name, version: found.version, files, about: found.about };
}
