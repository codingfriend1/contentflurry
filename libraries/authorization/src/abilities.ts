import type { Conditions, Facts, Table, Who, World } from "./role.ts";
import { all, conditionsProblem, fitsAsker, matches } from "./role.ts";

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

const parts = ["can", "abilities", "limits", "asker"];
const isDate = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v: unknown) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isMoney = (v: unknown): v is { amount: number; currency: string } =>
  typeof v === "object" &&
  v !== null &&
  Object.keys(v).length === 2 &&
  typeof (v as { amount: unknown }).amount === "number" &&
  (v as { amount: number }).amount > 0 &&
  /^[A-Z]{3}$/.test(String((v as { currency: unknown }).currency));

/**
 * Why a permission for abilities can't be saved, in words that finish “it can't be saved, because”, or
 * null. Abilities that take different limits go in permissions of their own.
 */
export function abilityProblem(
  p: AbilityPermission,
  described: Abilities,
  types: World["types"] = {},
): string | null {
  const extra = Object.keys(p).find((key) => !parts.includes(key));
  if (extra) return `a permission for abilities has no part called ${extra}`;
  if (!Array.isArray(p.abilities) || !p.abilities.length) return "it has to say which abilities";
  const defs: Ability[] = [];
  for (const name of p.abilities) {
    if (name === all) return "only the Owner and Manager can do everything";
    const def = Object.hasOwn(described, name) ? described[name] : undefined;
    if (!def) return `there's no ability called ${name}`;
    if (def.reserved) return `only the Owner and Manager can ${def.says}`;
    defs.push(def);
  }
  const [first] = defs;
  if (!first) return "it has to say which abilities";
  const takes = [...first.takes].sort().join();
  if (defs.some((def) => [...def.takes].sort().join() !== takes))
    return "abilities that take different limits go in permissions of their own";
  const limits = p.limits;
  if (typeof limits !== "object" || limits === null) return "it has to say its limits";
  const unknown = Object.keys(limits).find((key) => !first.takes.includes(key as LimitKind));
  if (unknown) return `${p.abilities.join(", ")} can't be limited by ${unknown}`;
  const missing = first.takes.find((kind) => limits[kind] === undefined);
  if (missing) return `it has to say ${missing}, even when that's any`;
  for (const def of defs) {
    const why = limitsProblem(limits, def);
    if (why) return why;
    if (limits.if !== undefined && limits.if !== true) {
      if (!def.about) return `${def.says} isn't about a record, so it can't have conditions`;
      if (typeof limits.if !== "object" || limits.if === null || !Object.keys(limits.if).length)
        return "`if` is true, or conditions";
      const on = conditionsProblem(limits.if, def.about, types);
      if (on) return on;
    }
  }
  return null;
}

function limitsProblem(limits: Limits, def: Ability): string | null {
  const { to } = limits;
  if (to !== undefined && to !== "any") {
    if (to === "self") {
      if (!def.to?.self) return `${def.says} can't be limited to themselves`;
    } else if (typeof to !== "object" || to === null || Object.keys(to).length !== 1) {
      return "`to` is any, self, or one list";
    } else {
      const [kind, list] = Object.entries(to)[0] as [string, unknown];
      if (!Array.isArray(list) || !list.length) return `it has to say which ${kind}`;
      const known =
        kind === "audience"
          ? def.to?.audiences
          : kind === "record"
            ? def.to?.records
            : kind === "addresses" && def.to?.addresses
              ? null
              : undefined;
      if (known === undefined) return `${def.says} can't be limited by ${kind}`;
      if (known) {
        const wrong = list.find((name) => !known.includes(name));
        if (wrong !== undefined) return `there's no ${kind} called ${wrong}`;
      } else {
        const wrong = list.find((a) => URL.parse(String(a))?.protocol !== "https:");
        if (wrong !== undefined) return `${wrong} isn't an https address`;
      }
    }
  }
  for (const [kind, names] of [
    ["for", def.purposes],
    ["carries", def.data],
  ] as const) {
    const value = limits[kind];
    if (value === undefined || value === "any") continue;
    if (!Array.isArray(value) || !value.length) return `\`${kind}\` is any, or a list`;
    const wrong = value.find((name) => !Object.hasOwn(names ?? {}, name));
    if (wrong !== undefined)
      return kind === "for"
        ? `there's no purpose called ${wrong}`
        : `there's no data called ${wrong}`;
  }
  const { most } = limits;
  if (most !== undefined && most !== "any") {
    if (!Array.isArray(most) || !most.length) return "`most` is any, or a list of caps";
    for (const cap of most) {
      const counted = typeof cap.count === "number";
      if (counted === isMoney({ amount: cap.amount, currency: cap.currency }))
        return "a cap is a count, or an amount with a currency";
      if (counted && (!Number.isInteger(cap.count) || cap.count < 1))
        return "a count is a whole number above 0";
      if (!["each", "hour", "day", "month"].includes(cap.per))
        return "a cap is per each, hour, day or month";
      if ((cap.per === "each") !== (cap.each === undefined))
        return "a cap over time says whether it counts each person or the whole app";
      if (cap.each !== undefined && cap.each !== "person" && cap.each !== "app")
        return "a cap counts each person or the whole app";
    }
  }
  const { when } = limits;
  if (when !== undefined && when !== "any") {
    if (typeof when !== "object" || when === null || !Object.keys(when).length)
      return "`when` is any, or days, hours, from and until";
    if (when.days && (!when.days.length || when.days.some((d) => !days.includes(d))))
      return `days are ${days.join(", ")}`;
    if (
      when.hours &&
      !(when.hours.length === 2 && when.hours.every(isTime) && when.hours[0] < when.hours[1])
    )
      return "hours are a start and an end, such as 08:00 and 18:00";
    if ((when.from && !isDate(when.from)) || (when.until && !isDate(when.until)))
      return "dates are written like 2027-03-31";
    if (when.from && when.until && when.from > when.until) return "it ends before it starts";
  }
  const { confirm } = limits;
  if (
    confirm !== undefined &&
    confirm !== "none" &&
    confirm !== "passkey" &&
    !(
      typeof confirm === "object" &&
      confirm?.secondPerson === true &&
      (confirm.above === undefined || isMoney(confirm.above))
    )
  )
    return "`confirm` is none, passkey, or a second person";
  if (
    limits.tell !== undefined &&
    (!Array.isArray(limits.tell) || limits.tell.some((t) => !told.includes(t)))
  )
    return `\`tell\` is a list of ${told.join(", ")}`;
  return null;
}
