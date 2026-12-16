import type { Origin } from "../data/broker/types.ts";
import type { Verb } from "./role.ts";

/**
 * What someone is about to do, in the words a role uses:
 *
 *     this.allow(p, { can: "manage", on: "people", to: "delete groups", confirm: true });
 *
 * Every change in the broker starts with this and is made with `change`, whoever asks for it: the
 * admin, the web API, Claude or a plugin. So a check can't be missing in only one of them.
 */
export type Action = {
  /** What they want, for the message and the activity log: “not allowed to … delete groups”. */
  to: string;
  /** Only a person can, whatever an agent, a key or a plugin was allowed. */
  person?: boolean;
  /** Only once they've just shown it's them, with their passkey. Stopping trouble never asks. */
  confirm?: boolean;
} & (
  | {
      can: Verb;
      on: string;
      /** The item it's about, for a role that only opens some. */
      item?: Origin;
    }
  /** Anyone may, because it's about their own account. */
  | { can: "anyone" }
);
