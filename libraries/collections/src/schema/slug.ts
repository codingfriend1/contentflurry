/** Words as the last part of an address: “My first post” is `my-first-post`. */
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}

/** What's wanted, or the first of `soup-2`, `soup-3`… that isn't taken. */
export function freeSlug(wanted: string, taken: (slug: string) => boolean): string {
  let slug = wanted;
  for (let n = 2; taken(slug); n++) slug = `${wanted}-${n}`;
  return slug;
}

type Values = Record<string, unknown>;

/** An empty slug is none, so the record gets one from its title. */
export const emptySlugOut = ({ slug, ...rest }: Values): Values =>
  slug ? { ...rest, slug } : rest;

/**
 * A record with a `slug` nothing else has: the one it says, or one made from its title. `called` is
 * for a title whose letters don't go in a slug, such as a Japanese one. A record without either stays
 * without. It doesn't check a slug the record says itself.
 */
export function withSlug(
  data: Values,
  { title, called, taken }: { title: unknown; called: string; taken(slug: string): boolean },
): Values {
  const words = String(title ?? "").trim();
  if (data.slug || !words) return data;
  return { ...data, slug: freeSlug(slugify(words) || slugify(called) || "item", taken) };
}
