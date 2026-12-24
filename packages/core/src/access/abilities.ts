import type { Ability } from "@contentflurry/authorization";

/**
 * An ability of the site's. `person` is only for a person, never Claude, a key or a plugin, and
 * `passkey` always asks for a passkey used in the last few minutes, whatever the role says.
 */
export type SiteAbility = Ability & { person?: true; passkey?: true };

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
    passkey: true,
  },
  "updates.install": {
    says: "update ContentFlurry",
    takes: ["confirm", "tell"],
    reserved: true,
    person: true,
    passkey: true,
  },
  "activity.accept": {
    says: "accept a changed activity log",
    takes: ["confirm", "tell"],
    reserved: true,
    person: true,
    passkey: true,
  },
  "content.import": {
    says: "import content and comments",
    takes: ["confirm", "tell"],
    person: true,
  },
  "content.export": {
    says: "take the site's content elsewhere",
    takes: ["confirm", "tell"],
    reserved: true,
    person: true,
  },
  "people.forget": {
    says: "erase what's kept about someone",
    takes: ["confirm", "tell"],
    reserved: true,
    person: true,
  },
  "trash.purge": {
    says: "delete something in the trash forever",
    takes: ["most", "confirm", "tell"],
    person: true,
    passkey: true,
  },
  "npm.search": {
    says: "look for themes and plugins on npm",
    takes: ["most"],
    person: true,
  },
  "themes.install": {
    says: "use a theme from npm that nobody chose before",
    takes: ["confirm", "tell"],
    reserved: true,
    person: true,
    passkey: true,
  },
} as const satisfies Readonly<Record<string, SiteAbility>>;

export type AbilityName = keyof typeof siteAbilities;
