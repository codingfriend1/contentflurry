import type { Role } from "./permissions.ts";

/**
 * Keys for outside tools. A key is an agent with its own way in: it's limited to the roles chosen
 * for it and to whoever made it, proposes drafts unless it was allowed to publish, and can never
 * delete anything. So the broker checks it exactly as it checks Claude.
 */
export interface ApiKey {
  /** The agent it acts as. */
  id: string;
  name: string;
  roles: Role[];
  /** Whether it may publish, within its roles. */
  publish: boolean;
  madeBy: { id: string; name: string };
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  /** The last characters of the key, to tell which one a tool is using. */
  hint: string;
  /** Why it doesn't work now, if so: its last day passed, or its maker lost their access. */
  stopped: "ended" | "maker" | null;
}

export interface NewApiKey {
  name: string;
  roles: readonly Role[];
  publish?: boolean;
  /** How long it works, at most `maxKeyDays`. */
  days: number;
}

/** A key has to end, so a forgotten one can't stay open for good. */
export const maxKeyDays = 365;
/** How long an ended key stays listed, so whoever runs the tool can see why it stopped. */
export const endedKeyDays = 30;

export const keyIdPrefix = "agent:key-";
/** Starts every key, so one that leaks into code or a log is easy to recognize and hide. */
export const keyPrefix = "cfk_";
