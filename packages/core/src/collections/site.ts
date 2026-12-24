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

/** The views of a list in the admin that someone keeps: what it's filtered and sorted by. */
export const savedViews = collection({
  one: "Saved view",
  label: "Saved views",
  whose: "principalId",
  managedBy: "internal",
  about: "nothing",
  restore: "keep",
  fieldsAbout: { principalId: "savedViews", name: "savedViews", query: "savedViews" },
  fields: {
    principalId: f.text({ required: true }),
    type: f.text({ required: true }),
    name: f.text({ required: true }),
    query: f.text({ required: true }),
    shared: f.boolean({ required: true }),
  },
});
