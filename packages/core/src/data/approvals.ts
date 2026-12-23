import { createHash, randomUUID } from "node:crypto";
import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";

type Input = Readonly<Record<string, unknown>>;

/** What the site knows that an action may need, such as the secret it locks keys with. */
export interface SiteFacts {
  secret: string;
  /** The site's address, without https://. */
  host: string;
}

/** One change an AI helper can ask a person to approve. Only what's in `approvableActions` can be. */
export interface Approvable {
  /** The part of the site it changes: one its role has to let it ask about. */
  table: "settings";
  /** Why the input can't be used, before anyone is asked, or null. */
  problem(input: Input): string | null;
  /** What will happen, in whole sentences the site makes from the input, never the helper's words. */
  says(input: Input): string[];
  /** What the person types while approving, such as a secret key. The helper never sends or sees it. */
  secrets?: readonly string[];
  make(p: Principal, input: Input, site: SiteFacts): void;
}

/** A change waiting for a person, as they're shown it. */
export interface Asked {
  id: string;
  action: string;
  /** Who asked, such as Claude. */
  by: string;
  says: string[];
  secrets: readonly string[];
  /** What their passkey signs for: this action with exactly these values. */
  fingerprint: string;
  until: string;
}

interface Kept {
  id: string;
  action: string;
  /** As text, so what was shown can't change afterwards. */
  input: string;
  helper: string;
  person: string;
  until: number;
}

/** How long one waits, and how many can wait for one person, so nobody gets used to saying yes. */
export const approvalMinutes = 60;
export const mostWaiting = 3;

export interface ApprovalHost {
  actions: Readonly<Record<string, Approvable>>;
  now(): number;
  mayAskFor(p: Principal, table: string): boolean;
  /** The helper as it is now, with its roles and person. */
  helper(id: string, person: string): Principal;
  withApproval<T>(p: Principal, table: string, make: (q: Principal) => T): T;
  audit(p: Principal, action: string, target: string, summary: string): void;
}

const refused = (reason: string) => new ContentFlurryError("CF-AUTH015", { reason });

/**
 * One change an AI helper asks for, a person approves with their passkey, and the site makes once (D-250).
 * The approval is one permission, for that change only, never saved in a role. What waits is kept in
 * memory: it ends after an hour anyway, and a restart only means asking again.
 */
export class Approvals {
  readonly #kept = new Map<string, Kept>();
  readonly #host: ApprovalHost;

  constructor(host: ApprovalHost) {
    this.#host = host;
  }

  /** Ask the person `p` works for to approve one change. */
  ask(p: Principal, action: string, input: Input): Asked {
    const one = this.#action(action);
    if (!p.for || !this.#host.mayAskFor(p, one.table))
      throw refused(
        `${p.name}'s role doesn't let it ask for that, or the person it works for can't do it`,
      );
    const typed = one.secrets?.find((name) => Object.hasOwn(input, name));
    if (typed)
      throw refused(`leave out ${typed}. The person types it on the site when they approve`);
    const why = one.problem(input);
    if (why) throw refused(why);
    if (this.#waiting(p.for.id).length >= mostWaiting)
      throw refused(`${mostWaiting} changes are waiting for approval already`);
    const kept: Kept = {
      id: randomUUID(),
      action,
      input: JSON.stringify(input),
      helper: p.id,
      person: p.for.id,
      until: this.#host.now() + approvalMinutes * 60_000,
    };
    this.#kept.set(kept.id, kept);
    return this.#shown(kept);
  }

  /** What's waiting for `p` to approve. */
  find(p: Principal): Asked[] {
    return this.#waiting(p.id).map((kept) => this.#shown(kept));
  }

  /**
   * Make the change their passkey just signed for. `signed` is the fingerprint the admin checked the
   * passkey against. It's used up here, whether or not the change works.
   */
  approve(
    p: Principal,
    signed: string,
    typed: Readonly<Record<string, string>>,
    site: SiteFacts,
  ): void {
    const kept =
      p.kind === "user"
        ? this.#waiting(p.id).find((one) => fingerprintOf(one) === signed)
        : undefined;
    if (!kept) throw refused("that isn't waiting for your approval. It may have ended");
    this.#kept.delete(kept.id);
    const one = this.#action(kept.action);
    // Its role, or the person, may have changed since it asked.
    const helper = this.#host.helper(kept.helper, kept.person);
    if (!this.#host.mayAskFor(helper, one.table))
      throw refused(`${helper.name}'s role doesn't let it ask for that any more`);
    const input = JSON.parse(kept.input) as Input;
    const secrets = Object.fromEntries(
      (one.secrets ?? []).map((name) => [name, typed[name] ?? ""]),
    );
    this.#host.withApproval(helper, one.table, (q) => one.make(q, { ...input, ...secrets }, site));
    this.#host.audit(
      p,
      "approval.approved",
      kept.action,
      `Approved what ${helper.name} asked for: ${one.says(input).join(" ")}`,
    );
  }

  /** Say no: it's gone. */
  refuse(p: Principal, id: string): void {
    if (this.#kept.get(id)?.person === p.id) this.#kept.delete(id);
  }

  #action(name: string): Approvable {
    const one = Object.hasOwn(this.#host.actions, name) ? this.#host.actions[name] : undefined;
    if (!one)
      throw refused(
        `“${name}” can't be asked for. These can: ${Object.keys(this.#host.actions).join(", ")}`,
      );
    return one;
  }

  #waiting(person: string): Kept[] {
    const now = this.#host.now();
    for (const [id, kept] of this.#kept) if (kept.until <= now) this.#kept.delete(id);
    return [...this.#kept.values()].filter((kept) => kept.person === person);
  }

  #shown(kept: Kept): Asked {
    const one = this.#action(kept.action);
    return {
      id: kept.id,
      action: kept.action,
      by: this.#host.helper(kept.helper, kept.person).name,
      says: one.says(JSON.parse(kept.input) as Input),
      secrets: one.secrets ?? [],
      fingerprint: fingerprintOf(kept),
      until: new Date(kept.until).toISOString(),
    };
  }
}

const fingerprintOf = ({ id, action, input }: Kept) =>
  createHash("sha256")
    .update(JSON.stringify([id, action, input]))
    .digest("base64url");
