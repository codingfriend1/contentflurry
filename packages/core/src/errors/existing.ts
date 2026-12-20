import { ContentFlurryError } from "./content-flurry-error.ts";

/**
 * What a `get` found, or the error that says it isn't there, for code that can't go on without it:
 *
 *     const image = existing(broker.images.get(me, id), "image", id);
 */
export function existing<T>(found: T | null, what: string, id: string): T {
  if (found === null) throw new ContentFlurryError("CF-DOC001", { what, id });
  return found;
}
