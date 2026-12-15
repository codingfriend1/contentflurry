// Permission strings follow docs/design/06-plugins.md#permission-vocabulary: area:action[:target].
export type Permission = string;

export type BuiltInRole = "owner" | "admin" | "editor" | "author" | "contributor" | "viewer";
/** A built-in role, or one the owner made (`custom:<id>`) from the permissions below. */
export type Role = BuiltInRole | `custom:${string}`;

export const builtInRoles: readonly BuiltInRole[] = ["owner", "admin", "editor", "author", "contributor", "viewer"];
export const isBuiltInRole = (role: string): role is BuiltInRole =>
  (builtInRoles as readonly string[]).includes(role);

export interface Principal {
  id: string;
  kind: "user" | "agent" | "plugin" | "system";
  name: string;
  role?: Role;
  /** Extra permissions granted explicitly, e.g. `content:publish:post` for an agent. */
  grants?: readonly Permission[];
  /** For a custom role: its permissions, filled in by the broker from the saved role. */
  rolePermissions?: readonly Permission[];
}

/**
 * What a custom role may contain: per content type, reading drafts, writing, publishing and
 * deleting (their own, also those shared with them, or everyone's) of each named type, plus images, redirects and raw HTML. Managing people,
 * plugins, themes, Claude, settings, backups and the activity log stay with the owner and admins,
 * so a custom role can never grant its way to more power.
 */
export function isCustomRolePermission(perm: Permission, types: readonly string[]): boolean {
  if (["media:read", "media:write", "redirects:write", "content:rawHtml"].includes(perm)) return true;
  const [area, verb, target, ...rest] = perm.split(":");
  if (area !== "content" || rest.length || !verb || !target) return false;
  if (!["read", "readDrafts", "write", "publish", "delete"].includes(verb)) return false;
  // Named types only: `*` would reach the site's settings and design too.
  const type = target.replace(/\.(own|shared)$/, "");
  return types.includes(type);
}

const everyContent = [
  "content:read:*",
  "content:readDrafts:*",
  "content:write:*",
  "content:publish:*",
  "content:delete:*",
  "media:read",
  "media:write",
];

// `:own` limits a permission to documents the principal created; `:shared` adds those someone
// shared with them. Deleting stays with what they made, and a contributor still can't publish.
export const rolePermissions: Record<Role, readonly Permission[]> = {
  owner: ["*"],
  admin: ["*"],
  editor: [...everyContent, "content:rawHtml", "redirects:write"],
  author: [
    "content:read:*",
    "content:readDrafts:shared",
    "content:write:shared",
    "content:publish:shared",
    "content:delete:own",
    "media:read",
    "media:write",
  ],
  contributor: ["content:read:*", "content:readDrafts:shared", "content:write:shared", "media:read"],
  viewer: ["content:read:*", "content:readDrafts:*", "media:read"],
};

/** Agents propose by default (invariant 9): read and draft, never publish or delete without a grant. */
export const agentDefaults: readonly Permission[] = [
  "content:read:*",
  "content:readDrafts:*",
  "content:write:*",
  "media:read",
  // Proposed theme code is stored as a version the owner previews and switches to; it never goes live on its own.
  "theme:propose",
  // Same for plugin code: a proposal waits for the owner, and its permissions need their approval too.
  "plugin:propose",
];

/** Destructive actions are never available to agents in the MVP, whatever their grants. */
const agentForbidden = /^(content:delete:|site:restore$)/;

export function permissionsOf(p: Principal): Permission[] {
  const base =
    p.kind === "agent"
      ? [...agentDefaults]
      : p.role && isBuiltInRole(p.role)
        ? [...rolePermissions[p.role]]
        : [...(p.rolePermissions ?? [])];
  const all = [...base, ...(p.grants ?? [])];
  return p.kind === "agent" ? all.filter((perm) => !agentForbidden.test(perm)) : all;
}

function matches(held: Permission, wanted: Permission): boolean {
  if (held === "*" || held === wanted) return true;
  const h = held.split(":");
  const w = wanted.split(":");
  if (h.length !== w.length) return false;
  return h.every((part, i) => part === w[i] || (i === h.length - 1 && part === "*"));
}

/**
 * Can `principal` do `area:action:target`? When the target is a content type and the
 * principal only holds the `:own` form, `isOwner` decides. The `:shared` form covers their own items
 * and those someone shared with them, which `isShared` says.
 */
export function can(principal: Principal, wanted: Permission, isOwner = false, isShared = false): boolean {
  if (principal.kind === "agent" && agentForbidden.test(wanted)) return false;
  const held = permissionsOf(principal);
  if (held.some((h) => matches(h, wanted))) return true;
  // `content:write:shared` covers any type; `content:write:post.shared`, from a custom role, only posts.
  const shared = wanted.replace(/:[^:]+$/, ":shared");
  if (isOwner || isShared) {
    if ((shared !== wanted && held.includes(shared)) || held.includes(`${wanted}.shared`)) return true;
  }
  if (!isOwner) return false;
  const own = wanted.replace(/:[^:]+$/, ":own");
  // `content:write:own` covers their own documents of any type; `content:write:post.own`, from a
  // custom role, only their own posts.
  return (own !== wanted && held.includes(own)) || held.includes(`${wanted}.own`);
}
