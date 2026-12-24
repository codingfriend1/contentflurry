import { type ContentType, isCollection } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import type { Operation } from "../../access/role.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { BrokerHost } from "../members.ts";

interface SensitiveHost extends BrokerHost {
  types(): Record<string, ContentType>;
  /** Whether a type is kept as a collection of the site's own, not content. */
  isCollected(type: string): boolean;
  /** Refuse someone who hasn't used their passkey lately, for this action. */
  confirmed(p: Principal, action: string): void;
}

/**
 * The actions someone who runs the site chose to ask for a passkey before, such as `publish posts`:
 * publishing and trashing each kind of content, changing the design or site settings, and switching
 * the theme. Changes to people, roles, plugins, Claude and backups always ask, and aren't here, so
 * nobody can turn that off.
 */
export class SensitiveActions {
  private readonly host: SensitiveHost;

  constructor(host: SensitiveHost) {
    this.host = host;
  }

  /** Whether this one asks for a passkey. */
  asks(op: Operation, on: string): boolean {
    if (op !== "publish" && op !== "delete") return false;
    // Removing a theme is as big a step as choosing one.
    const action = on === "themes" ? "publish themes" : `${op} ${on}`;
    return this.host.db.sensitiveActions.find({ action }).any();
  }

  /** Every action that can be made to ask, and whether it does. */
  list(p: Principal): { verb: Operation; on: string; asks: boolean }[] {
    this.host.allow(p, { can: "see", table: "people", to: "see which actions ask for a passkey" });
    const one = (op: Operation, on: string) => ({ verb: op, on, asks: this.asks(op, on) });
    return [
      ...Object.entries(this.host.types()).flatMap(([type, def]) =>
        this.host.isCollected(type)
          ? []
          : [one("publish", type), ...(isCollection(def) ? [one("delete", type)] : [])],
      ),
      one("publish", "themes"),
    ];
  }

  /**
   * Choose which of those ask for a passkey. An action that does is for people only: Claude and
   * plugins can't confirm, so they leave it to someone who can.
   */
  set(p: Principal, actions: readonly string[]): void {
    this.host.allow(p, {
      can: "write",
      table: "people",
      to: "choose which actions ask for a passkey",
      confirm: true,
    });
    const now = this.list(p).map((a) => ({ ...a, action: `${a.verb} ${a.on}` }));
    const unknown = actions.find((a) => !now.some((n) => n.action === a));
    if (unknown) throw new ContentFlurryError("CF-DOC001", { what: "action", id: unknown });
    const on = now.filter((n) => !n.asks && actions.includes(n.action)).map((n) => n.action);
    const off = now.filter((n) => n.asks && !actions.includes(n.action)).map((n) => n.action);
    if (!on.length && !off.length) return;
    this.host.change(() => {
      for (const a of on)
        this.host.db.sensitiveActions.add({ action: a, decidedAt: this.host.now() });
      for (const a of off) this.host.db.sensitiveActions.find({ action: a }).remove();
      this.host.audit(
        p,
        "roles.sensitive",
        "sensitive-actions",
        [
          on.length && `Ask for a passkey before ${on.join(", ")}`,
          off.length && `No longer ask before ${off.join(", ")}`,
        ]
          .filter(Boolean)
          .join(". "),
      );
    });
  }

  /**
   * Stop now if any of these would ask for a passkey partway through, for work done in several
   * steps. Without it, the first steps would be saved and the last one refused.
   */
  before(p: Principal, steps: readonly (readonly [Operation, string])[], action: string): void {
    if (steps.some(([verb, on]) => this.asks(verb, on))) this.host.confirmed(p, action);
  }
}
