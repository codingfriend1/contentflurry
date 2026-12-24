import type { Records } from "@contentflurry/query";
import { type Abilities, type Cap, type Decision, decide, type Use } from "./abilities.ts";
import type { Permission, Table, Who } from "./role.ts";

/** A role the app keeps, by its id. */
export interface StoredRole {
  id: string;
  permissions: readonly Permission[];
}

/** One role given to a person, a helper or a team. */
export interface RoleHolder {
  holder: string;
  role: string;
}

/** Someone in a team, who holds the team's roles too. */
export interface TeamMember {
  teamId: string;
  principalId: string;
}

/** One use of an ability that a cap counts. An amount is kept in hundredths, so sums don't drift. */
export interface AbilityUse {
  id: string;
  ability: string;
  principalId: string;
  at: string;
  count: number;
  amount: number | null;
  currency: string | null;
}

export interface AuthorizationOptions {
  /** The roles that are saved, with what each opens. */
  roles: Records<StoredRole>;
  /** Who holds which role. */
  holders: Records<RoleHolder>;
  teamMembers: Records<TeamMember>;
  /** The uses of abilities a cap counts. */
  uses: Records<AbilityUse>;
  /** Roles written in code, which nobody can change. They come first wherever roles are listed. */
  fixed: Readonly<Record<string, { permissions: readonly Permission[] }>>;
  /** What a role always opens, whatever is saved for it. */
  always?: Readonly<Record<string, readonly Permission[]>>;
  abilities: Abilities;
  now(): Date;
}

/** What `able` needs from the app besides the person. */
export interface Asking {
  timeZone: string;
  /** A table, for a limit's `if`. */
  table?(name: string): Table | undefined;
  /**
   * Called before a use is kept, when the ability asks for a passkey or a second person. Throw to stop
   * it: nothing is counted then.
   */
  confirm(how: "passkey" | "secondPerson"): void;
}

/** A month is the longest a cap counts, so older uses are let go. */
const keptDays = 31;

/**
 * Who holds which roles, what those roles open, and whether someone may use an ability now. It keeps
 * all of it in the tables it's given, so there's one place that answers.
 */
export class Authorization {
  private readonly o: AuthorizationOptions;

  constructor(options: AuthorizationOptions) {
    this.o = options;
  }

  /** What a role opens. One that was deleted opens nothing, so nobody keeps access by accident. */
  permissionsOf(role: string): readonly Permission[] {
    const always =
      (this.o.always && Object.hasOwn(this.o.always, role) && this.o.always[role]) || [];
    const fixed = Object.hasOwn(this.o.fixed, role) ? this.o.fixed[role] : undefined;
    if (fixed) return [...fixed.permissions, ...always];
    return [...(this.o.roles.get({ id: role })?.permissions ?? []), ...always];
  }

  /** What holding these roles adds up to. */
  withRoles(roles: readonly string[]): { roles: readonly string[]; permissions: Permission[] } {
    return { roles, permissions: roles.flatMap((role) => this.permissionsOf(role)) };
  }

  /** The roles given to one person, helper or team itself. */
  heldBy(holder: string): string[] {
    return this.fixedFirst(this.o.holders.find({ query: { holder } }).map((r) => r.role));
  }

  /** Every role someone holds, themselves or through a team. */
  rolesOf(id: string): string[] {
    const teams = this.o.teamMembers.find({ query: { principalId: id } }).map((m) => m.teamId);
    const held = this.o.holders.find({ query: { holder: { $in: [id, ...teams] } } });
    return this.fixedFirst([...new Set(held.map((r) => r.role))]);
  }

  /** Give a person, a helper or a team exactly these roles. */
  give(holder: string, roles: readonly string[]): void {
    this.o.holders.remove({ holder });
    for (const role of new Set(roles)) this.o.holders.create({ holder, role });
  }

  /**
   * Whether `who` may use an ability now, within the limits of a role of theirs. A use a cap counts is
   * kept, after `asking.confirm` lets it through.
   */
  able(who: Who, ability: string, use: Omit<Use, "at"> = {}, asking: Asking): Decision {
    const at = this.o.now();
    const decided = decide(
      who,
      ability,
      { ...use, at },
      {
        timeZone: asking.timeZone,
        used: (name, cap) => this.used(who.id, name, cap, at),
        ...(asking.table ? { table: asking.table } : {}),
      },
      this.o.abilities,
    );
    if (!decided.ok) return decided;
    if (decided.confirm !== "none") asking.confirm(decided.confirm);
    if (decided.counted) this.keep(who.id, ability, use, at);
    return decided;
  }

  /** How much of a cap is used up: a count, or an amount in the cap's currency. */
  private used(id: string, ability: string, cap: Cap, at: Date): number {
    const hours = { hour: 1, day: 24, month: 24 * 30, each: 0 }[cap.per];
    const since = new Date(at.getTime() - hours * 3_600_000).toISOString();
    const uses = this.o.uses.find({
      query: {
        ability,
        at: { $gte: since },
        ...(cap.each === "person" ? { principalId: id } : {}),
      },
    });
    return cap.count !== undefined
      ? uses.reduce((sum, u) => sum + u.count, 0)
      : uses
          .filter((u) => u.currency === cap.currency)
          .reduce((sum, u) => sum + (u.amount ?? 0) / 100, 0);
  }

  private keep(id: string, ability: string, use: Omit<Use, "at">, at: Date): void {
    this.o.uses.create({
      id: crypto.randomUUID(),
      ability,
      principalId: id,
      at: at.toISOString(),
      count: use.count ?? 1,
      amount: use.amount ? Math.round(use.amount.amount * 100) : null,
      currency: use.amount?.currency ?? null,
    });
    const old = new Date(at.getTime() - keptDays * 86_400_000).toISOString();
    this.o.uses.remove({ at: { $lt: old } });
  }

  private fixedFirst(roles: readonly string[]): string[] {
    const fixed = Object.keys(this.o.fixed);
    return [...fixed.filter((r) => roles.includes(r)), ...roles.filter((r) => !fixed.includes(r))];
  }
}
