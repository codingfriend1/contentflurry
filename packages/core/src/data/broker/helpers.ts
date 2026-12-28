import { createHash, randomBytes } from "node:crypto";
import { waitFor } from "@contentflurry/limits";
import type { FieldDef, RateLimit } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { all } from "../../access/role.ts";
import { fixedRoles } from "../../access/starting-roles.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { Data, Origin } from "./types.ts";

/** Publishes what someone with publish rights scheduled; it never decides what to publish itself. */
export const scheduler: Principal = {
  id: "system:scheduler",
  kind: "system",
  name: "Scheduled publishing",
  permissions: [
    { can: ["write"], tables: [all], fields: ["all", "published"], whose: "any", if: true },
  ],
};

/** How long something stays in the trash before it's deleted for good. */
export const trashDays = 30;

/** Who empties the trash, in the activity log. */
export const trashJob: Principal = {
  id: "system:trash",
  kind: "system",
  name: "Trash",
  permissions: [],
};

/** What was deleted before this has been in the trash long enough. */
export const trashCutoff = (now: string): string =>
  new Date(Date.parse(now) - trashDays * 86_400_000).toISOString();

/** Owner and manager first. */
export const fixedFirst = (roles: readonly string[]): string[] => {
  const fixed = Object.keys(fixedRoles);
  return [...fixed.filter((r) => roles.includes(r)), ...roles.filter((r) => !fixed.includes(r))];
};
export const hashToken = (token: string) =>
  createHash("sha256").update(`cf-session:${token}`).digest("hex");

/** What an item `p` makes looks like. One an agent makes for someone is theirs. */
export const originOf = (p: Principal): Origin => ({
  createdBy: p.for?.id ?? p.id,
  agentId: p.kind === "agent" ? p.id : null,
});
export const owns = (p: Principal, item: Origin): boolean =>
  item.createdBy === p.id || item.agentId === p.id;

/** The date a post shows and is sorted by. Filled in when it goes live, unless someone chose one. */
export const dateField = "publishedAt";

/**
 * What a list of any type is ordered by to follow the order the owner gave it on its page in the
 * admin (D-197), unless the type has a field of that name. Kept in the site's `orders`, by type.
 */
export const siteOrder = "order";

/** UUIDv7: ids that sort by when they were made. */
export function uuidv7(now = Date.now()): string {
  const b = randomBytes(16);
  b.writeUIntBE(now, 0, 6);
  b[6] = ((b[6] as number) & 0x0f) | 0x70;
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Whether two versions say the same thing, whatever order or form they were written in. Imports
 * and agents leave unset fields out, while the edit page sends every field, so "not there", null
 * and an unticked box are the same, and so are an empty rich text box and one empty paragraph.
 */
export function sameData(a: Data, b: Data, fields: Record<string, FieldDef>): boolean {
  const canon = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canon);
    if (!v || typeof v !== "object") return v;
    const entries = Object.entries(v)
      .filter(
        ([k, x]) =>
          x !== undefined && x !== null && !(k === "content" && Array.isArray(x) && !x.length),
      )
      .sort(([x], [y]) => (x < y ? -1 : 1))
      .map(([k, x]) => [k, canon(x)] as const);
    return Object.fromEntries(entries);
  };
  const emptyText = new Set(['{"type":"doc"}', '{"content":[{"type":"paragraph"}],"type":"doc"}']);
  const of = (data: Data) =>
    JSON.stringify(
      canon(
        Object.fromEntries(
          Object.entries(data).filter(([name, v]) => {
            const kind = fields[name]?.kind;
            if (kind === "boolean") return v !== false;
            if (kind === "richText") return !emptyText.has(JSON.stringify(canon(v)));
            return !(Array.isArray(v) && !v.length && (kind === "reference" || kind === "media"));
          }),
        ),
      ),
    );
  return of(a) === of(b);
}

/** A condition for SQL, with the values its `?` stand for, in order. */
export interface Where {
  sql: string;
  params: string[];
}

/** A wait as words, at least a minute: "1 minute", "3 minutes". */
export const minutes = (ms: number): string => {
  const n = Math.max(1, Math.ceil(ms / 60_000));
  return n === 1 ? "1 minute" : `${n} minutes`;
};

/**
 * Stops someone who made as many of a type as its `rateLimit` allows. `made` is when they made each,
 * since a while ago, and what they removed still counts.
 */
export function checkRate(
  limit: RateLimit,
  made: (since: string) => string[],
  now: string,
  called: { one: string; many: string },
): void {
  const since = new Date(Date.parse(now) - limit.minutes * 60_000).toISOString();
  const wait = waitFor(limit, made(since), now);
  if (wait === null) return;
  throw new ContentFlurryError("CF-DOC017", {
    most: limit.most,
    things: limit.most === 1 ? called.one : called.many,
    minutes: limit.minutes,
    wait: minutes(wait),
  });
}

/** How many a list gives, and how many it leaves out first: 50 unless asked, and at most 1000 for a person and 500 for code. */
export const partOf = (
  p: Principal,
  { limit = 50, skip = 0 }: { limit?: number; skip?: number },
): { limit: number; skip: number } => ({
  limit: Math.min(Math.max(Math.trunc(limit) || 1, 1), p.kind === "user" ? 1000 : 500),
  skip: Math.max(Math.trunc(skip) || 0, 0),
});

/** When something that went in the trash then is deleted for good. */
export const goesAt = (deletedAt: string): string =>
  new Date(Date.parse(deletedAt) + trashDays * 86_400_000).toISOString();
