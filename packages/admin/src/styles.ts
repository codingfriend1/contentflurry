import { readFileSync } from "node:fs";

/** The admin's styles, in `assets/admin.css`. Served as a file so its CSP can forbid inline styles and scripts. */
export const adminCss: string = readFileSync(
  new URL("../assets/admin.css", import.meta.url),
  "utf8",
);
