import type { Purpose } from "../data/personal-data.ts";
import { json, number, type Restore, table, text, time } from "../query/table.ts";

/** Where people of one list are signed in. Only a hash of each token is kept. */
export const sessionTable = (about: Purpose) =>
  table({
    about,
    restore: "never",
    index: ["personId"],
    columns: {
      id: text().key(),
      personId: text(),
      device: text().default(""),
      createdAt: time(),
      lastSeenAt: time(),
      /** When they last proved who they are, which sensitive changes need. */
      verifiedAt: time().optional(),
      expiresAt: time(),
    },
  });

/** The passkeys of one list of people. */
export const passkeyTable = (about: Purpose, restore: Restore) =>
  table({
    about,
    restore,
    index: ["personId"],
    columns: {
      id: text().key(),
      personId: text(),
      publicKey: text(),
      counter: number().default(0),
      transports: json<string[]>().default([]),
      name: text(),
      createdAt: time(),
      lastUsedAt: time().optional(),
    },
  });

/** Codes and links sent by email, until they're used or run out. Both are kept as hashes. */
export const codeTable = (about: Purpose) =>
  table({
    about,
    restore: "never",
    columns: {
      id: text().key(),
      link: text().unique(),
      purpose: text().about("nothing"),
      email: text(),
      personId: text().optional(),
      code: text(),
      tries: number().about("nothing"),
      expiresAt: time().about("nothing"),
    },
  });
