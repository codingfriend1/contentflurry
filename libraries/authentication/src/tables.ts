import { json, number, table, text, time } from "@contentflurry/query";

/** Where people of one list are signed in. Only a hash of each token is kept. */
export const sessionTable = () =>
  table({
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
export const passkeyTable = () =>
  table({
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
export const codeTable = () =>
  table({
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
