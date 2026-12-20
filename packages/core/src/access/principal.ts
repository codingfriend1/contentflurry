import type { Permission } from "./role.ts";

/** Whoever is asking: a person, an AI agent, a plugin or the site itself. */
export interface Principal {
  id: string;
  kind: "user" | "agent" | "plugin" | "system";
  name: string;
  /** The ids of every role they hold, directly or through a team, the fixed ones first. */
  roles?: readonly string[];
  /** What opens things for them. Left out, the broker takes the permissions of their roles. */
  permissions?: readonly Permission[];
  /** Stands for a signed-in member on the public site, so it also sees pages that only members can open. */
  member?: true;
  /** With `member`: the groups they are in, such as `donations:supporters`, which open pages kept for them (D-212). */
  groups?: readonly string[];
  /** For a plugin: what it may do with the site's own people, such as `read:members` (D-220). */
  people?: readonly string[];
  /** For an agent: the person it's working for. It can never do more than they can. */
  for?: { id: string };
  /**
   * Whose access it also has to stay within: for an agent the person it works for, filled in by the
   * broker, and for a plugin the role its owner chose. They're checked as if they asked themselves,
   * and one "no" is enough.
   */
  within?: readonly Principal[];
  /** For a key that may only propose: it can't publish, whatever its roles say. */
  draftsOnly?: boolean;
  /** Stopped for now, so it can't do anything. */
  paused?: boolean;
  /** False when signed in through a session that hasn't proved who it is in the last few minutes (`confirmMinutes`). */
  confirmed?: boolean;
}

export const isOwner = (p: Pick<Principal, "roles">): boolean =>
  Boolean(p.roles?.includes("owner"));

/**
 * How recently someone must have proved who they are before a sensitive change. Confirming is one
 * touch of a passkey, so the window can be short.
 */
export const confirmMinutes = 5;
