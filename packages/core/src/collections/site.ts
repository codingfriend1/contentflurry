import { f } from "@contentflurry/schema";
import { collection } from "./collection.ts";

/** Old addresses, and where they lead now, such as those of an old site. */
export const redirects = collection({
  one: "Redirect",
  label: "Redirects",
  managedBy: "internal",
  about: "nothing",
  restore: true,
  key: ["fromPath", "locale"],
  fields: {
    fromPath: f.text({ required: true }),
    locale: f.text({ required: true }),
    toPath: f.text({ required: true }),
    status: f.number({ default: 301 }),
  },
});
