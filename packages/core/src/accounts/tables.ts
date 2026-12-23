import { codeTable, passkeyTable, sessionTable } from "@contentflurry/authentication";
import type { Purpose } from "../data/personal-data.ts";
import { type Restore, siteTable } from "../query/table.ts";

// The authentication library's tables for one list of people, with what they keep and how they're restored.
export const sessionsOf = (about: Purpose) =>
  siteTable(sessionTable(), { about, restore: "never" });
export const passkeysOf = (about: Purpose, restore: Restore) =>
  siteTable(passkeyTable(), { about, restore });
export const codesOf = (about: Purpose) => siteTable(codeTable(), { about, restore: "never" });
