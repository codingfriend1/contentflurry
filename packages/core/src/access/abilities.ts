import type { Ability } from "@contentflurry/authorization";

/** An ability of the site's. `person` is only for a person, never Claude, a key or a plugin. */
export type SiteAbility = Ability & { person?: true };

/**
 * Everything the site can do that isn't data (D-254), each described once. A role opens one with
 * `{ can: ["do"], abilities: [...], limits: {...} }`, and the broker checks it with `able`. The
 * Owner and Managers can do all of them, without limits.
 *
 * `reserved` ones stay with the Owner and Managers, since they change the whole site at once.
 */
export const siteAbilities = {
  "backups.make": {
    says: "back up the site",
    takes: ["most", "confirm", "tell"],
  },
  "backups.restore": {
    says: "restore a backup",
    takes: ["confirm", "tell"],
    reserved: true,
    person: true,
  },
  "updates.install": {
    says: "update ContentFlurry",
    takes: ["confirm", "tell"],
    reserved: true,
    person: true,
  },
  "activity.accept": {
    says: "accept a changed activity log",
    takes: ["confirm", "tell"],
    reserved: true,
    person: true,
  },
} as const satisfies Readonly<Record<string, SiteAbility>>;

export type AbilityName = keyof typeof siteAbilities;
