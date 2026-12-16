// Permission strings follow docs/design/06-plugins.md#permission-vocabulary: area:action[:target].
import type { RoleRule } from "./role-rules.ts";

export type Permission = string;

export type BuiltInRole = "owner" | "admin" | "editor" | "author" | "contributor" | "viewer";
/** A built-in role, or one the owner made (`custom:<id>`) from the permissions below. */
export type Role = BuiltInRole | `custom:${string}`;

export const builtInRoles: readonly BuiltInRole[] = [
  "owner",
  "admin",
  "editor",
  "author",
  "contributor",
  "viewer",
];
export const isBuiltInRole = (role: string): role is BuiltInRole =>
  (builtInRoles as readonly string[]).includes(role);

export interface Principal {
  id: string;
  kind: "user" | "agent" | "plugin" | "system";
  name: string;
  /** Their strongest role, which says whether they're the owner or an admin. */
  role?: Role;
  /** Every role they hold, directly or through a group. Left out, `role` is the only one. */
  roles?: readonly Role[];
  /** Extra permissions granted explicitly, e.g. `content:publish:post` for an agent. */
  grants?: readonly Permission[];
  /** The permissions of all their custom roles, filled in by the broker from the saved ones. */
  rolePermissions?: readonly Permission[];
  /** The "Some" rules of all their custom roles, filled in by the broker. */
  roleRules?: readonly RoleRule[];
  /** Stands for a signed-in member on the public site, so it also sees pages that only members can open. */
  members?: true;
  /** For an agent: the person it's working for. It can never do more than they can. */
  for?: { id: string };
  /**
   * For an agent: everyone whose access it also has to stay within, filled in by the broker. Each is
   * checked as if they asked themselves, and one "no" is enough.
   */
  limits?: readonly Principal[];
  /** For an agent: permissions it has by default that were switched off. */
  switchedOff?: readonly Permission[];
  /** For an agent: stopped for now, so it can't do anything. */
  paused?: boolean;
  /** False when signed in through a session that hasn't proved who it is in the last few minutes (`confirmMinutes`). */
  confirmed?: boolean;
}

/**
 * What a custom role may contain: per content type, reading drafts, writing, publishing and
 * deleting (their own, also those shared with them, or everyone's) of each named type, plus images,
 * redirects, raw HTML and looking after members (accounts on the public site, which can't open the
 * admin). Managing people, plugins, themes, Claude, settings, backups and the activity log stay with
 * the owner and admins, so a custom role can never grant its way to more power.
 */
export function isCustomRolePermission(perm: Permission, types: readonly string[]): boolean {
  if (
    ["media:read", "media:write", "redirects:write", "content:rawHtml", "members:manage"].includes(
      perm,
    )
  )
    return true;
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
  contributor: [
    "content:read:*",
    "content:readDrafts:shared",
    "content:write:shared",
    "media:read",
  ],
  viewer: ["content:read:*", "content:readDrafts:*", "media:read"],
};

/** Agents propose by default (invariant 9): read and draft, never publish or delete without a grant. */
export const agentDefaults: readonly Permission[] = [
  "content:read:*",
  "content:readDrafts:*",
  "content:write:*",
  "media:read",
  // A new picture is private until a live page shows it, and an agent can't delete or swap one.
  "media:write",
  // Proposed theme code is stored as a version the owner previews and switches to; it never goes live on its own.
  "theme:propose",
  // Same for plugin code: a proposal waits for the owner, and its permissions need their approval too.
  "plugin:propose",
  // Opening the admin in the owner's browser signed in as them, which then can do whatever they can.
  "admin:open",
];

/** The defaults that can be switched off one by one. */
export const agentSwitches: readonly Permission[] = [
  "media:write",
  "theme:propose",
  "plugin:propose",
  "admin:open",
];

/** The ones no role holds, so the roles an agent is limited to say nothing about them. */
export const ownSwitches: readonly Permission[] = agentSwitches.filter((s) => s !== "media:write");

/**
 * How recently someone must have proved who they are before a sensitive change. Confirming is one
 * touch of a passkey, so the window can be short.
 */
export const confirmMinutes = 5;

/** Destructive actions are never available to agents in the MVP, whatever their grants. */
const agentForbidden = /^(content:delete:|site:restore$)/;

export function permissionsOf(p: Principal): Permission[] {
  const base =
    p.kind === "agent"
      ? [...agentDefaults]
      : [
          // Roles only ever add, so holding several means holding everything any of them allows.
          ...(p.roles ?? (p.role ? [p.role] : [])).flatMap((r) =>
            isBuiltInRole(r) ? rolePermissions[r] : [],
          ),
          ...(p.rolePermissions ?? []),
        ];
  const all = [...base, ...(p.grants ?? [])];
  return p.kind === "agent"
    ? all.filter((perm) => !agentForbidden.test(perm) && !p.switchedOff?.includes(perm))
    : all;
}

/**
 * A permission, read as one sentence: do `action` on `on` (a content type, or `*` for any), as far
 * as `reach`. Rules only ever add: there's no way to write one that takes access away.
 */
interface Rule {
  action: string;
  on: string;
  reach: "all" | "shared" | "own";
}

function readRule(perm: Permission): Rule {
  if (perm === "*") return { action: "*", on: "*", reach: "all" };
  const cut = perm.lastIndexOf(":");
  const action = perm.slice(0, cut);
  const target = perm.slice(cut + 1);
  // `content:write:own` covers any type; `content:write:post.own`, from a custom role, only posts.
  if (target === "own" || target === "shared") return { action, on: "*", reach: target };
  const limited = /^(.+)\.(own|shared)$/.exec(target);
  return limited
    ? { action, on: limited[1] as string, reach: limited[2] as "own" | "shared" }
    : { action, on: target, reach: "all" };
}

/** A yes or no, with how far the principal's permissions reach for it. */
export interface Decision {
  allowed: boolean;
  /** Every item, their own and those shared with them, only their own, or nothing. */
  reach: "all" | "shared" | "own" | "none";
}

/**
 * Can `principal` do `area:action:target`, and why? When they only hold it for their own items
 * (`own`) or also for those shared with them (`shared`), `isOwner` and `isShared` settle it.
 * `namedOnly` is for a content type only chosen people work with: permissions for any type don't
 * reach it, only those that name it, and the owner's and admins' for everything.
 */
export function decide(
  principal: Principal,
  wanted: Permission,
  isOwner = false,
  isShared = false,
  namedOnly = false,
): Decision {
  if (
    principal.kind === "agent" &&
    (principal.paused || principal.switchedOff?.includes(wanted) || agentForbidden.test(wanted))
  )
    return { allowed: false, reach: "none" };
  const { action, on } = readRule(wanted);
  const reaches = new Set(
    permissionsOf(principal)
      .map(readRule)
      .filter(
        (r) =>
          r.action === "*" ||
          (r.action === action && (r.on === on || (r.on === "*" && !namedOnly))),
      )
      .map((r) => r.reach),
  );
  if (reaches.has("all")) return { allowed: true, reach: "all" };
  if (reaches.has("shared")) return { allowed: isOwner || isShared, reach: "shared" };
  if (reaches.has("own")) return { allowed: isOwner, reach: "own" };
  return { allowed: false, reach: "none" };
}

/** The same as `decide`, as a yes or no. */
export function can(
  principal: Principal,
  wanted: Permission,
  isOwner = false,
  isShared = false,
): boolean {
  return decide(principal, wanted, isOwner, isShared).allowed;
}
