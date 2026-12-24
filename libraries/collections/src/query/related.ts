import { type FieldDef, linksTo } from "../schema/define.ts";

/*
 * How records of different collections relate, read from their definitions alone: a link field such
 * as a post's `categories` names the collections it points to, so the records it holds can be found,
 * and so can the other way around, the posts that link to a category. Lists of records bring what
 * they relate to with one request for all of them, never one for each.
 */

/** The fields of each collection, as far as relating them needs to know. */
export type Definitions = Readonly<Record<string, { fields: Readonly<Record<string, FieldDef>> }>>;

/** A record, as related records are found and put in place by its `id`. */
export type Related = Record<string, unknown> & { id?: unknown };

/**
 * Records of a collection that hold what `query` says, as the app finds them: checked, in its order.
 * Each has the field `needs` names, whatever fields were asked for, so they can be put in place.
 */
export type FindRelated<R extends Related> = (
  collection: string,
  query: Record<string, unknown>,
  needs?: string,
) => R[];

/** How one collection reaches another. */
export type Relation =
  /** By a field of its own: `post.categories`. */
  | { by: "field"; field: string; to: readonly string[]; many: boolean }
  /** By a field of the other's: the posts whose `categories` hold a category. */
  | { by: "linked"; collection: string; field: string }
  /** Not at all, such as a page asked for categories: a layout can be for several collections. */
  | { by: "none" };

/**
 * How records of `from` reach `to`: a link field of theirs called `to`, or a collection called `to`
 * whose one link field points back. Throws a sentence saying what to ask instead when it can't tell.
 */
export function relation(definitions: Definitions, from: string, to: string): Relation {
  const field = definitions[from]?.fields[to];
  if (field?.kind === "reference")
    return { by: "field", field: to, to: linksTo(field), many: Boolean(field.many) };
  const other = definitions[to];
  if (!other)
    throw new Error(
      `\`${to}\` isn't a field that links to other records, or a collection that links to ${from}`,
    );
  const back = Object.entries(other.fields).filter(
    ([, f]) => f.kind === "reference" && linksTo(f).includes(from),
  );
  const [first, ...more] = back;
  if (!first) return { by: "none" };
  if (more.length)
    throw new Error(
      `${to} link to ${from} in more than one field, so ask ${to} with a query instead`,
    );
  return { by: "linked", collection: to, field: first[0] };
}

/** The ids a link field holds, one or several. */
const idsIn = (value: unknown): string[] => [value ?? []].flat().map(String);

/** What to bring of the related records. */
export interface RelatedOptions {
  /** What they have to hold besides relating, such as `{ status: "published" }`. */
  query?: Record<string, unknown>;
  /** At most this many for each record. */
  each?: number;
  /**
   * The most one request to `find` gives. When the records that link back reach it, some may be
   * missing, so each record is asked on its own instead.
   */
  most?: number;
  /** In the order `find` gives them, not the order a link field holds them. */
  findOrder?: boolean;
}

/**
 * For each of `records` of `from`, the records of `to` it relates to: in the order its link field
 * holds them, or in the order `find` gives the ones that link to it. One request for all of them.
 */
export function relatedTo<R extends Related>(
  definitions: Definitions,
  find: FindRelated<R>,
  from: string,
  records: readonly Related[],
  to: string,
  options: RelatedOptions = {},
): Map<string, R[]> {
  const { query = {}, each, most, findOrder = false } = options;
  const found = new Map<string, R[]>(records.map((record) => [String(record.id), []]));
  const how = relation(definitions, from, to);
  if (how.by === "none" || !records.length) return found;
  const atMost = (list: R[]) => (each === undefined ? list : list.slice(0, each));
  if (how.by === "field") {
    const ids = [...new Set(records.flatMap((record) => idsIn(record[how.field])))];
    if (!ids.length) return found;
    const all = how.to.flatMap((collection) => find(collection, { ...query, id: { $in: ids } }));
    const byId = new Map(all.map((one) => [String(one.id), one]));
    for (const record of records) {
      const held = idsIn(record[how.field]);
      const list = findOrder
        ? all.filter((one) => held.includes(String(one.id)))
        : held.flatMap((id): R[] => {
            const one = byId.get(id);
            return one ? [one] : [];
          });
      found.set(String(record.id), atMost(list));
    }
    return found;
  }
  const ids = [...found.keys()];
  const all = find(how.collection, { ...query, [how.field]: { $in: ids } }, how.field);
  if (most !== undefined && all.length >= most && ids.length > 1) {
    for (const id of ids)
      found.set(id, atMost(find(how.collection, { ...query, [how.field]: id })));
    return found;
  }
  for (const one of all) for (const id of idsIn(one[how.field])) found.get(id)?.push(one);
  for (const [id, list] of found) found.set(id, atMost(list));
  return found;
}
