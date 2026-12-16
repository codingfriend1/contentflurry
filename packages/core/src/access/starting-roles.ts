import { everything, type RoleDef, role } from "./role.ts";

/** These two are fixed, so a site can't lock everyone out. */
export const fixedRoles: Readonly<Record<string, RoleDef & { description: string }>> = {
  owner: {
    description: "Everything, including who owns the site",
    ...role("Owner", [{ can: "manage", on: everything }]),
  },
  manager: {
    description: "Everything except the owner's account",
    ...role("Manager", [{ can: "manage", on: everything }]),
  },
};
export const isFixed = (role: string): boolean => Object.hasOwn(fixedRoles, role);

const writing = ["post", "page", "category", "tag", "person"];

/** What a new site starts with. They're saved like any other role, and can be changed or removed. */
export const startingRoles: Readonly<Record<string, RoleDef & { description: string }>> = {
  editor: {
    description: "Looks after everything that's published",
    ...role("Editor", [
      { can: ["see", "write", "publish", "delete"], on: writing },
      { can: ["see", "write", "publish", "delete"], on: "images" },
      { can: "manage", on: ["comments", "redirects"] },
    ]),
  },
  writer: {
    description: "Writes posts that someone else publishes",
    ...role("Writer", [
      { can: ["see", "write"], on: "post", whose: "shared" },
      { can: ["see", "write"], on: "images" },
    ]),
  },
  designer: {
    description: "Looks after how the site looks",
    ...role("Designer", [
      { can: ["see", "write", "publish"], on: ["design", "navigation"] },
      { can: "manage", on: "themes" },
      { can: ["see", "write"], on: "images" },
    ]),
  },
  community: {
    description: "Looks after members and comments",
    ...role("Community", [{ can: "manage", on: ["members", "comments"] }]),
  },
  reviewer: {
    description: "Reads drafts without changing them",
    ...role("Reviewer", [{ can: "see", on: ["post", "page", "images"] }]),
  },
  claude: {
    description: "What Claude can do, within what the person it works for can do",
    ...role("Claude", [
      { can: ["see", "write"], on: [...writing, "design", "navigation", "images"] },
      { can: "suggest", on: ["themes", "plugins"] },
      { can: "open", on: "admin" },
    ]),
  },
};
