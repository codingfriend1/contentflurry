import { routeParams } from "@contentflurry/schema";
import type { Data } from "./broker/types.ts";
import type { Database } from "./database.ts";

/** Where an item's page is, such as `/blog/soup` from `/blog/:slug`. */
export function buildPath(pattern: string, data: Data): string {
  let path = pattern;
  for (const param of routeParams(pattern)) {
    path = path.replace(`:${param}`, encodeURIComponent(String(data[param] ?? "")));
  }
  return path;
}

/** The slug, or the next one with a number, that no other item has as a draft or at its address. */
export function freeSlug(
  db: Database,
  at: { type: string; locale: string; route?: string | undefined; id?: string | undefined },
  wanted: string,
): string {
  const { type, locale, route } = at;
  const other = (id: string | null | undefined) => id !== undefined && id !== at.id;
  const taken = (slug: string) =>
    other(db.documents.find({ type, locale, slug, deletedAt: { $exists: false } }).first()?.id) ||
    (route !== undefined &&
      other(db.routes.find({ path: buildPath(route, { slug }), locale }).first()?.documentId));
  let slug = wanted;
  for (let n = 2; taken(slug); n++) slug = `${wanted}-${n}`;
  return slug;
}
