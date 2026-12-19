import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const configName = "contentflurry.config.ts";

/** The same file a new site gets from create-contentflurry. */
const siteTsconfig = `{
  "extends": "contentflurry/tsconfig.json",
  "include": ["contentflurry.config.ts", "contentflurry-types.d.ts", "plugins", "theme"]
}
`;

/** Lets a code editor suggest and check as someone types. One that's there is theirs to change. */
export function editorSettings(siteDir: string): void {
  const file = join(siteDir, "tsconfig.json");
  if (!existsSync(file)) writeFileSync(file, siteTsconfig);
}
