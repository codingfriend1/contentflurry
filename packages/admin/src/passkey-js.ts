import { readFileSync } from "node:fs";

/** The browser's side of passkeys. The checks are in the authentication library. */
export const passkeyJs = readFileSync(new URL("../assets/passkey.js", import.meta.url), "utf8");
