import type { Permission } from "@contentflurry/core";

// The permissions a plugin may ask for in this release. Others in the vocabulary (net:, secrets:,
// route:public, …) arrive with the host functions that need them.
const supported =
  /^(content:(read|readDrafts|write|publish|delete):([a-z][a-z0-9_]*|\*)|media:(read|write)|email:send)$/;

export function isSupportedPermission(p: string): boolean {
  return supported.test(p);
}

const things = (target: string) =>
  target === "*" ? "all your content" : `your ${target.replaceAll("_", " ")}s`;

/** The plain-language line the owner reads before approving a plugin. */
export function describePermission(p: Permission): string {
  const [area, action, target = "*"] = p.split(":");
  if (area === "content") {
    switch (action) {
      case "read":
        return `Read ${things(target)} (published)`;
      case "readDrafts":
        return `Read unpublished drafts of ${things(target)}`;
      case "write":
        return `Create and change drafts of ${things(target)}`;
      case "publish":
        return `Publish and unpublish ${things(target)}`;
      case "delete":
        return `Move ${things(target)} to the trash`;
    }
  }
  if (p === "media:read") return "See your images";
  if (p === "media:write") return "Add images";
  if (p === "email:send") return "Send email to you, the site owner";
  return p;
}

/** What a plugin may always do with the content types it owns. */
export function ownTypePermissions(types: readonly string[]): Permission[] {
  return types.flatMap((t) =>
    ["read", "readDrafts", "write", "publish", "delete"].map((a) => `content:${a}:${t}`),
  );
}
