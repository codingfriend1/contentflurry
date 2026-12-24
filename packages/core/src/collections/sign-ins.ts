import { f } from "@contentflurry/schema";
import type { Purpose } from "../data/personal-data.ts";
import type { Restore } from "../query/table.ts";
import { collection } from "./collection.ts";

// The same three collections for each list of people who sign in: the team and the members (D-087).

/** Where they're signed in. Only a hash of each token is kept. */
const sessionsOf = (people: string, about: Purpose) =>
  collection({
    one: "Sign-in",
    label: "Sign-ins",
    whose: "personId",
    admin: { hidden: true },
    about,
    restore: "never",
    index: ["personId"],
    fields: {
      personId: f.reference(people, { required: true }),
      device: f.text({ default: "" }),
      createdAt: f.datetime({ required: true }),
      lastSeenAt: f.datetime({ required: true }),
      /** When they last proved who they are, which sensitive changes need. */
      verifiedAt: f.datetime(),
      expiresAt: f.datetime({ required: true }),
    },
  });

/** Their passkeys. */
const passkeysOf = (people: string, about: Purpose, restore: Restore) =>
  collection({
    one: "Passkey",
    label: "Passkeys",
    whose: "personId",
    admin: { hidden: true },
    about,
    restore,
    index: ["personId"],
    fields: {
      personId: f.reference(people, { required: true }),
      publicKey: f.text({ required: true }),
      counter: f.int({ default: 0 }),
      transports: f.json({ default: [] as string[] }),
      name: f.text({ required: true }),
      createdAt: f.datetime({ required: true }),
      lastUsedAt: f.datetime(),
    },
  });

/** Codes and links sent by email, until they're used or run out. Both are kept as hashes. */
const codesOf = (people: string, about: Purpose) =>
  collection({
    one: "Code",
    label: "Codes",
    admin: { hidden: true },
    about,
    restore: "never",
    notAboutPeople: ["purpose", "tries", "expiresAt"],
    fields: {
      link: f.text({ required: true, unique: true }),
      purpose: f.text({ required: true }),
      email: f.text({ required: true }),
      personId: f.reference(people),
      code: f.text({ required: true }),
      tries: f.int({ required: true }),
      expiresAt: f.datetime({ required: true }),
    },
  });

export const passkeys = passkeysOf("people", "passkeys", "keep");
export const sessions = sessionsOf("people", "signIns");
export const signInCodes = codesOf("people", "signInCodes");
export const memberPasskeys = passkeysOf("members", "memberSignIns", "members");
export const memberSessions = sessionsOf("members", "memberSignIns");
export const memberCodes = codesOf("members", "memberMail");
