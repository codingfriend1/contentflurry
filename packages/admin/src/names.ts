import { slugify } from "@contentflurry/collections";

/** A name for code from what it's called: "Our Friends" is `our-friends`, or `our-friends-2` when that's taken. */
export function freeName(label: string, usual: string, taken: (name: string) => unknown): string {
  const base =
    slugify(label)
      .replace(/^[^a-z]+/, "")
      .slice(0, 36)
      .replace(/-+$/, "") || usual;
  let name = base;
  for (let n = 2; taken(name); n++) name = `${base}-${n}`;
  return name;
}

/** What a team is called in code and links (D-226). */
export const codeName = (team: { id: string }) => team.id.replace(/^team:/, "");
export const teamId = (name: string) => `team:${name}`;
