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
    managedBy: "internal",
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
    managedBy: "internal",
    about,
    restore,
    index: ["personId"],
    fields: {
      personId: f.reference(people, { required: true }),
      publicKey: f.text({ required: true }),
      counter: f.int({ default: 0 }),
      transports: f.json<string[]>({ default: [] }),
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
    managedBy: "internal",
    about,
    restore: "never",
    fieldsAbout: { purpose: "nothing", tries: "nothing", expiresAt: "nothing" },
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

/**
 * Keys for outside tools. Each is an agent with its own way in: only the key's hash is kept, with who
 * made it, because it can never do more than they can.
 */
export const apiKeys = collection({
  one: "Key",
  label: "Keys",
  whose: "madeBy",
  managedBy: "internal",
  about: "apiKeys",
  restore: "never",
  index: ["madeBy"],
  fields: {
    principalId: f.text({ required: true, unique: true }),
    hint: f.text({ required: true }),
    madeBy: f.reference("people", { required: true }),
    createdAt: f.datetime({ required: true }),
    expiresAt: f.datetime({ required: true }),
    lastUsedAt: f.datetime(),
    /** Whether it may publish, where its roles allow. */
    publishes: f.boolean({ default: false }),
  },
});

/** AI apps that registered themselves, before and after someone lets them in (D-252). */
export const oauthClients = collection({
  one: "AI app",
  label: "AI apps",
  managedBy: "internal",
  about: "nothing",
  restore: "never",
  fields: {
    name: f.text({ required: true }),
    redirectUris: f.json<string[]>({ required: true }),
    createdAt: f.datetime({ required: true }),
    /** When someone first let it in. One nobody did goes after a day. */
    usedAt: f.datetime(),
  },
});

/** Someone let an AI app work for them (D-252). Only hashes of its tokens are kept. */
export const connections = collection({
  one: "Connection",
  label: "Connections",
  whose: "personId",
  managedBy: "internal",
  about: "apiKeys",
  restore: "never",
  index: ["personId", "refreshHash", "oldRefreshHash"],
  fields: {
    clientId: f.text({ required: true }),
    personId: f.reference("people", { required: true }),
    accessHash: f.text({ required: true, unique: true }),
    accessUntil: f.datetime({ required: true }),
    refreshHash: f.text({ required: true }),
    /** The refresh token before the last. Sent again, it was stolen, so the connection ends. */
    oldRefreshHash: f.text(),
    refreshUntil: f.datetime({ required: true }),
    createdAt: f.datetime({ required: true }),
    usedAt: f.datetime(),
  },
});
