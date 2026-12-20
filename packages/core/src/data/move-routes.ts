import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { Database } from "./database.ts";

/** Move live pages, with a redirect from each old address. */
export function moveRoutes(
  db: Database,
  moves: readonly { id: string; locale: string; from: string; to: string }[],
): void {
  // All leave before any arrives, so two kinds can swap places.
  for (const m of moves) db.routes.find({ documentId: m.id }).remove();
  for (const { to: path, locale, id } of moves) {
    if (db.routes.find({ path, locale }).any()) throw new ContentFlurryError("CF-RED003", { path });
    db.routes.add({ path, locale, documentId: id });
  }
  // Redirects stay one hop long, and none leads away from a live page.
  const key = (path: string, locale: string) => `${locale} ${path}`;
  const moved = new Map(moves.map((m) => [key(m.from, m.locale), m.to]));
  for (const { fromPath, locale, toPath } of db.redirects.all()) {
    const to = moved.get(key(toPath, locale));
    if (to) db.redirects.find({ fromPath, locale }).set({ toPath: to });
  }
  for (const { from, locale, to } of moves)
    db.redirects.put({ fromPath: from, locale, toPath: to, status: 301 });
  db.exec(
    "DELETE FROM redirects WHERE EXISTS (SELECT 1 FROM routes r WHERE r.path = redirects.from_path AND r.locale = redirects.locale)",
  );
}
