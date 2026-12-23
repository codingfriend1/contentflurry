import { readFileSync } from "node:fs";

const versionIn = (path: string): string | undefined => {
  try {
    const { version } = JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as {
      version?: string;
    };
    return version && version !== "0.0.0" ? version : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The ContentFlurry version this code is. On npm every package inside carries it; in this repository
 * only the command's package does.
 */
export const ownVersion = versionIn("../package.json") ?? versionIn("../../cli/package.json") ?? "";
