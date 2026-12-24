/*
 * Every way to describe something a person fills in: a field of content, a setting of a plugin, or a
 * setting of a theme. The fields are the collections library's (`@contentflurry/collections/schema`);
 * what's here is the site's own. Plugins load this file inside their sandbox.
 */
export * from "@contentflurry/collections/schema";

/**
 * Settings of the site that a field can point at. They aren't numbers: the site looks up what the owner
 * chose each time, so a change there reaches every plugin.
 */
export const settings = {
  /** As long as tax law needs the record, which the owner sets on the Privacy page (D-213). */
  taxRecordPreservationDays: "settings.taxRecordPreservationDays",
} as const;
export type TaxRecordDays = typeof settings.taxRecordPreservationDays;
