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

/** Whether another item has this slug, as a draft or at its address. */
export function slugTaken(
  db: Database,
  at: { type: string; locale: string; route?: string | undefined; id?: string | undefined },
  slug: string,
): boolean {
  const { type, locale, route } = at;
  const other = (id: string | null | undefined) => id !== undefined && id !== at.id;
  return (
    other(db.documents.find({ type, locale, slug, deletedAt: { $exists: false } }).first()?.id) ||
    (route !== undefined &&
      other(db.routes.find({ path: buildPath(route, { slug }), locale }).first()?.documentId))
  );
}
