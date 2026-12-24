import type { Conditions, Facts, Table, Who } from "./role.ts";
import { all, fitsAsker, matches } from "./role.ts";

/**
 * Something to do that isn't data, such as sending email or restoring a backup, opened like a table
 * and narrowed by limits. Every limit the ability takes is written out: `"any"` says there's no limit
 * on purpose.
 *
 *     {
 *       can: ["do"],
 *       abilities: ["mail.send"],
 *       limits: {
 *         to: { audience: ["subscribers"] },
 *         for: ["postNews"],
 *         most: [{ count: 1, per: "day", each: "site" }],
 *         confirm: "passkey",
 *       },
 *     }
 */
export interface AbilityPermission {
  can: readonly ["do"];
  abilities: readonly string[];
  limits: Limits;
  /** What has to be so about whoever asks, as for data (`Permission.asker`). */
  asker?: Conditions;
}

/** The eight kinds of limit. An ability says which it takes. */
export const limitKinds = [
  "to",
  "for",
  "carries",
  "most",
  "when",
  "if",
  "confirm",
  "tell",
] as const;
export type LimitKind = (typeof limitKinds)[number];

export interface Limits {
  /** Who or where it may reach. */
  to?: To;
  /** The purposes it may be used for, from the ability's list. */
  for?: "any" | readonly string[];
  /** The kinds of data it may carry, from the ability's list. */
  carries?: "any" | readonly string[];
  /** How much: every cap has to hold. */
  most?: "any" | readonly Cap[];
  /** When it works, in the app's time zone. */
  when?: When;
  /**
   * What has to be so about the record it's about, with the conditions data permissions use, such as
   * `{ "payment.status": "approved" }`. `true` is always.
   */
  if?: true | Conditions;
  /** What it needs first: nothing, a passkey used in the last few minutes, or a second person. */
  confirm?: Confirm;
  /** Who hears that it happened. */
  tell?: readonly Told[];
}

/**
 * `self` is whoever does it. A record is named by the field that says who it's about, such as
 * `order.customer`. An address is a web address it may send to, and every one below it.
 */
export type To =
  | "any"
  | "self"
  | { audience: readonly string[] }
  | { record: readonly string[] }
  | { addresses: readonly string[] };

export type Per = "each" | "hour" | "day" | "month";
/**
 * A count, or an amount of money. `per: "each"` is one request; the others are the last hour, 24
 * hours or 30 days, counted for each person or for the whole app.
 */
export type Cap = (
  | { count: number; amount?: never; currency?: never }
  | { amount: number; currency: string; count?: never }
) &
  ({ per: "each"; each?: never } | { per: Exclude<Per, "each">; each: "person" | "app" });

export const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof days)[number];
/** Days of the week, hours as `["08:00", "18:00"]`, and dates as `2027-03-31`, each inclusive. */
export type When =
  | "any"
  | { days?: readonly Day[]; hours?: readonly [string, string]; from?: string; until?: string };

export type Confirm =
  | "none"
  | "passkey"
  /** Someone else who may do it says yes. Above an amount only, when it says one. */
  | { secondPerson: true; above?: { amount: number; currency: string } };

export const told = ["owner", "subject", "managers"] as const;
export type Told = (typeof told)[number];

/** What the app says about an ability: what it lets someone do, and what it can be limited by. */
export interface Ability {
  /** Finishes “may …”: “send email”. */
  says: string;
  /** The kinds of limit it takes, and every permission for it writes out. */
  takes: readonly LimitKind[];
  /** For `to`: which ways of saying who it reaches make sense, with their names. */
  to?: {
    self?: true;
    audiences?: readonly string[];
    records?: readonly string[];
    addresses?: true;
  };
  /** For `for`: its purposes, by name, with what each means. */
  purposes?: Readonly<Record<string, string>>;
  /** For `carries`: the kinds of data it can carry. */
  data?: Readonly<Record<string, string>>;
  /** Only the app's owners can hold it, never a role someone saves. */
  reserved?: true;
  /** For `if`: the table whose record each use is about, such as `orders`. */
  about?: string;
}

export type Abilities = Readonly<Record<string, Ability>>;

/** What one use of an ability would be, said by the code about to do it. */
export interface Use {
  to?: { self: true } | { audience: string } | { record: string } | { address: string };
  for?: string;
  carries?: readonly string[];
  /** How many at once, such as emails in one sending. 1 unless said. */
  count?: number;
  amount?: { amount: number; currency: string };
  /** The record it's about, for `if`, as it is now. */
  record?: Pick<Facts, "data" | "linked">;
  at: Date;
}

export interface Deciding {
  /** The app's time zone, for `when`. */
  timeZone: string;
  /** How much of a cap was used already in its period. */
  used(ability: string, cap: Cap & { per: Exclude<Per, "each"> }): number;
  /** A table, for `if`. */
  table?(name: string): Table | undefined;
}

export type Decision =
  | {
      ok: true;
      confirm: "none" | "passkey" | "secondPerson";
      tell: readonly Told[];
      /** Whether a cap over time counts this use, so the app has to keep it. */
      counted: boolean;
    }
  | { ok: false; why: string };

export const isAbility = (p: { can: readonly string[] }): p is AbilityPermission =>
  p.can.length === 1 && p.can[0] === "do";

const rank = { none: 0, passkey: 1, secondPerson: 2 } as const;

/**
 * Whether they may use the ability like this, and what it needs first. Roles only add, so the
 * permission that asks least wins. `why` finishes “not allowed, because …”.
 */
export function decide(
  who: Who,
  ability: string,
  use: Use,
  deciding: Deciding,
  described: Abilities,
): Decision {
  const def = Object.hasOwn(described, ability) ? described[ability] : undefined;
  if (!def) return { ok: false, why: `there's no ability called ${ability}` };
  const grants = who.permissions.filter(
    (p): p is AbilityPermission =>
      isAbility(p) &&
      (p.abilities.includes(ability) || p.abilities.includes(all)) &&
      fitsAsker(p as never, who),
  );
  if (!grants.length) return { ok: false, why: `no role lets them ${def.says}` };
  let best: Decision | undefined;
  let firstWhy = "";
  for (const grant of grants) {
    const why = outside(grant.limits, ability, use, deciding, def);
    if (why) {
      firstWhy ||= why;
      continue;
    }
    const confirm = needs(grant.limits.confirm, use);
    if (!best || (best.ok && rank[confirm] < rank[best.confirm]))
      best = {
        ok: true,
        confirm,
        tell: grant.limits.tell ?? [],
        counted:
          Array.isArray(grant.limits.most) && grant.limits.most.some((cap) => cap.per !== "each"),
      };
  }
  return best ?? { ok: false, why: firstWhy };
}

function needs(confirm: Confirm | undefined, use: Use): "none" | "passkey" | "secondPerson" {
  if (confirm === undefined || confirm === "none") return "none";
  if (confirm === "passkey") return "passkey";
  const { above } = confirm;
  // An amount in another currency than the limit's can't be compared, so it asks.
  if (
    above &&
    use.amount &&
    use.amount.currency === above.currency &&
    use.amount.amount <= above.amount
  )
    return "none";
  return above && !use.amount ? "none" : "secondPerson";
}

/** Why this use is outside the limits, or null. */
function outside(
  limits: Limits,
  ability: string,
  use: Use,
  deciding: Deciding,
  described: Ability,
): string | null {
  const to = toProblem(limits.to, use.to);
  if (to) return to;
  if (limits.for && limits.for !== "any" && !(use.for && limits.for.includes(use.for)))
    return `it's only for ${limits.for.join(", ")}`;
  if (limits.carries && limits.carries !== "any") {
    const allowed = limits.carries;
    const extra = (use.carries ?? []).find((kind) => !allowed.includes(kind));
    if (extra) return `it can't carry ${extra}`;
  }
  const when = whenProblem(limits.when, use.at, deciding.timeZone);
  if (when) return when;
  if (limits.if !== undefined && limits.if !== true) {
    const about = described.about;
    const data = use.record?.data;
    // What isn't known about the record never fits.
    if (!about || !data || !matches(limits.if, data, deciding.table?.(about), use.record?.linked))
      return "the record isn't as its role requires";
  }
  for (const cap of limits.most === "any" ? [] : (limits.most ?? [])) {
    const asked = cap.count !== undefined ? (use.count ?? 1) : use.amount;
    if (asked === undefined) continue;
    if (typeof asked !== "number" && asked.currency !== cap.currency)
      return `its limit is in ${cap.currency}`;
    const now = typeof asked === "number" ? asked : asked.amount;
    const most = cap.count ?? cap.amount;
    const before = cap.per === "each" ? 0 : deciding.used(ability, cap);
    if (before + now > most) return `it's limited to ${capWords(cap)}`;
  }
  return null;
}

function toProblem(to: To | undefined, asked: Use["to"]): string | null {
  if (to === undefined || to === "any") return null;
  if (!asked) return "it doesn't say who it reaches";
  if (to === "self") return "self" in asked ? null : "it can only reach themselves";
  if ("audience" in to)
    return "audience" in asked && to.audience.includes(asked.audience)
      ? null
      : `it can only reach ${to.audience.join(", ")}`;
  if ("record" in to)
    return "record" in asked && to.record.includes(asked.record)
      ? null
      : `it can only reach ${to.record.join(", ")}`;
  return "address" in asked && to.addresses.some((a) => under(asked.address, a))
    ? null
    : "it can only reach the addresses it lists";
}

/** Whether an address is the listed one, or below it on the same site. */
function under(address: string, listed: string): boolean {
  const url = URL.parse(address);
  const base = URL.parse(listed);
  if (!url || !base || url.origin !== base.origin || url.username || url.password) return false;
  const path = base.pathname.endsWith("/") ? base.pathname : `${base.pathname}/`;
  return url.pathname === base.pathname || url.pathname.startsWith(path);
}

function whenProblem(when: When | undefined, at: Date, timeZone: string): string | null {
  if (when === undefined || when === "any") return null;
  const local = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  const date = `${local.year}-${local.month}-${local.day}`;
  const time = `${local.hour}:${local.minute}`;
  const day = String(local.weekday).slice(0, 3).toLowerCase() as Day;
  if (when.from && date < when.from) return `it starts on ${when.from}`;
  if (when.until && date > when.until) return `it ended on ${when.until}`;
  if (when.days && !when.days.includes(day)) return `it only works on ${when.days.join(", ")}`;
  if (when.hours && (time < when.hours[0] || time > when.hours[1]))
    return `it only works from ${when.hours[0]} to ${when.hours[1]}`;
  return null;
}

/** A cap in words: “20 a day for each person”, “100 USD at a time”. */
export function capWords(cap: Cap): string {
  const how = cap.count !== undefined ? String(cap.count) : `${cap.amount} ${cap.currency}`;
  if (cap.per === "each") return `${how} at a time`;
  const per = { hour: "an hour", day: "a day", month: "a month" }[cap.per];
  return `${how} ${per}${cap.each === "person" ? " for each person" : " in all"}`;
}
