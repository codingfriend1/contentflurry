import { readdirSync, readFileSync } from "node:fs";

const folder = new URL("../assets/css/", import.meta.url);

/**
 * The admin's styles, one file in `assets/css` for each part of the admin, joined in the order of
 * their numbers: a later file may build on an earlier one. Served as one file, so its CSP can forbid
 * inline styles and scripts.
 */
export const adminCss: string = readdirSync(folder)
  .filter((name) => name.endsWith(".css"))
  .sort()
  .map((name) => readFileSync(new URL(name, folder), "utf8"))
  .join("");
