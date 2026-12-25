import { all, type Operation, type Permission, published } from "@contentflurry/authorization";
import type { ContentType } from "@contentflurry/schema";
import { itemWords } from "@contentflurry/schema/content";
import { siteAbilities } from "./abilities.ts";
import { problem as problemIn, type World } from "./permission-format.ts";

export * from "@contentflurry/authorization";

/** The parts of a site that aren't kinds of content, with what a role can open on each, as a whole. */
export const areas = {
  // Publishing an image lets anyone open it, also before a live page shows it.
  // Deleting can also be about only the ones someone added.
  images: ["see", "create", "write", "publish", "delete"],
  // Approving, answering and removing them.
  comments: ["write"],
  members: ["see", "create", "write", "delete"],
  // The groups themselves. Who's in one is about members, so that's opened with them.
  groups: ["see", "create", "write", "delete"],
  redirects: ["see", "create", "write"],
  // Creating one is suggesting it. Publishing is choosing which one the site uses.
  themes: ["see", "create", "publish", "delete"],
  plugins: ["see", "create"],
} as const satisfies Record<string, readonly Operation[]>;

/**
 * What only the Owner and Manager have: no saved role can hold it, so no role can give itself more.
 * `branding` is what visitors see about the site, and `html` is raw HTML, which can do what it likes to a page.
 * `readers` is how often pages are read, which a plugin can be allowed to see too.
 */
export const reserved = [
  "people",
  "passkeys",
  "sessions",
  "signInCodes",
  "memberPasskeys",
  "memberSessions",
  "memberCodes",
  "apiKeys",
  "oauthClients",
  "connections",
  "teams",
  "roles",
  "invites",
  "settings",
  "branding",
  "readers",
  "backups",
  "activity",
  "html",
] as const;
/**
 * Why a kind of content can't be called this, or null. Permissions name kinds of content and parts of
 * the site in the same place, so a kind named like a part would open that part as well.
 */
export function kindNameProblem(name: string): string | null {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) return "type names are lower_snake_case";
  const parts = [...Object.keys(areas), ...reserved, all, "email"];
  // What visitors see about the site is content, and is called `branding`.
  return name !== "branding" && parts.includes(name)
    ? `“${name}” is already the name of a part of the site, so use another, such as “${name}_item”`
    : null;
}

/**
 * Why a field can't be called this, or null: it has to be a name code and the database can use,
 * permissions use these words for something else, or every item has it already, such as `post.url`.
 */
export const fieldNameProblem = (name: string): string | null =>
  !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name)
    ? `a field's name is letters, digits and _, starting with a letter, such as “opening_hours”, not “${name.slice(0, 40)}”`
    : name === all || name === published || itemWords.includes(name)
      ? `“${name}” means something else ${itemWords.includes(name) ? "on every item" : "in a role"}, so use another name, such as “${name}_value”`
      : null;

/**
 * Why a field can't be kept apart from the others as sensitive, or null. A title and an address are how
 * anyone tells items apart, so nobody can be kept from seeing those.
 */
export function sensitiveProblem(def: Pick<ContentType, "fields" | "titleField">): string | null {
  const name = Object.keys(def.fields).find(
    (f) =>
      def.fields[f]?.sensitive &&
      (f === (def.titleField ?? "title") || f === "slug" || def.fields[f]?.kind === "slug"),
  );
  return name === undefined
    ? null
    : `“${name}” can't be sensitive, because an item's title and address are always shown`;
}

/** Why a permission can't be saved on this site, or null. */
/** What an AI helper's role can let it ask a person for, one change at a time (D-250). */
export const approvable = ["settings"] as const;

export const problem = (p: Permission, world: Omit<World, "areas" | "reserved">): string | null =>
  problemIn(p, { abilities: siteAbilities, ...world, areas, reserved, approvable });
