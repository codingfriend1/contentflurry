import type { AbilityName } from "../access/abilities.ts";
import type { Action } from "../access/action.ts";
import type { CheckName } from "../access/checks.ts";
import type { Principal } from "../access/principal.ts";
import type { Told, Use } from "../access/role.ts";
import type { Content, SiteRole } from "../collections/asking.ts";
import type { Database } from "./database.ts";

/** What the broker lends: its database, clock, permission checks and activity log. */
export interface BrokerHost {
  db: Database;
  now(): string;
  /** One of the site's checks by its words, or content's own (`siteChecks`). */
  allow(p: Principal, action: Action | CheckName): void;
  /** Whether a role of theirs opens this ability, within its limits (D-254). */
  able(p: Principal, ability: AbilityName, use?: Omit<Use, "at">): { tell: readonly Told[] };
  change<T>(run: () => T): T;
  tx<T>(fn: () => T): T;
  /** `logged` is what the server log says when the summary names a person (see `Store.audit`). */
  audit(p: Principal, action: string, target: string, summary: string, logged?: string): void;
  /** The site's collections, asked as this person, checked by their roles (D-253). */
  asPerson(p: Principal): { content: Content };
  /** The site's collections, asked as one of its own jobs. */
  asRole(role: SiteRole): { content: Content };
}
