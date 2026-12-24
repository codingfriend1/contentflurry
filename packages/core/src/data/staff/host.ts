import type { SignIns } from "@contentflurry/authentication";
import type { Authorization } from "@contentflurry/authorization";
import type { Principal } from "../../access/principal.ts";
import type { BrokerHost } from "../members.ts";
import type { RoleAssignments } from "./role-assignments.ts";
import type { Roles } from "./roles.ts";

/** What everything about the people who run the site needs from the broker. */
export interface StaffHost extends BrokerHost {
  roles: Roles;
  /** Who holds which roles, and who is in which team. */
  roleAssignments: RoleAssignments;
  /** Every role someone holds, and what roles open. */
  authorization: Authorization;
  /** Their sessions and passkeys. */
  signIns: SignIns;
  /** Someone with what they may do now, looked up each time. */
  principal(who: Principal): Principal;
  clock(): Date;
  /** A line in the activity log about signing in. */
  record(event: {
    action: string;
    summary: string;
    principalId?: string;
    target?: string;
    ip?: string;
  }): void;
  /** Leave the owner a message about who can get in, if they want those. */
  tellOwner(message: { subject: string; text: string; path: string }): void;
  /** What changed, so pages that show it are drawn again. */
  changed(tags: string[]): void;
}
