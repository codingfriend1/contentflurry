import { f } from "@contentflurry/schema";
import { collection } from "./collection.ts";

/** The passkeys of the people who run the site. */
export const passkeys = collection({
  one: "Passkey",
  label: "Passkeys",
  whose: "personId",
  admin: { hidden: true },
  about: "passkeys",
  restore: "keep",
  index: ["personId"],
  fields: {
    personId: f.reference("people", { required: true }),
    publicKey: f.text({ required: true }),
    counter: f.int({ default: 0 }),
    transports: f.json({ default: [] }),
    name: f.text({ required: true }),
    createdAt: f.datetime({ required: true }),
    lastUsedAt: f.datetime(),
  },
});
