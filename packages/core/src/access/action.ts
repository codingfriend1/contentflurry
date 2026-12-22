import type { Origin } from "../data/broker/types.ts";
import type { Operation } from "./role.ts";

/**
 * What someone is about to do, in the words a role uses:
 *
 *     this.allow(p, { can: "write", table: "people", to: "delete teams", confirm: true });
 *
 * Every change in the broker starts with this and is made with `change`, whoever asks for it: the
 * admin, the web API, Claude or a plugin. So a check can't be missing in only one of them.
 */
export type Action = {
  /** What they want, for the message and the activity log: “not allowed to … delete teams”. */
  to: string;
  /** Only a person can, whatever an agent, a key or a plugin was allowed. */
  person?: boolean;
  /** Only once they've just shown it's them, with their passkey. Stopping trouble never asks. */
  confirm?: boolean;
} & (
  | {
      can: Operation;
      table: string;
      /** The record it's about, for a role that only opens some. */
      record?: Origin;
    }
  /** Anyone may, because it's about their own account. */
  | { can: "anyone" }
);
