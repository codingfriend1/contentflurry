import { all, cans, published, type RoleDef, role } from "./role.ts";

const everything = {
  can: cans,
  tables: [all],
  fields: [all, published],
  whose: "any",
  if: true,
} as const;

/** These two are fixed, so a site can't lock everyone out. */
export const fixedRoles: Readonly<Record<string, RoleDef & { description: string }>> = {
  owner: {
    description: "Everything, including who owns the site",
    ...role("Owner", [everything]),
  },
  manager: {
    description: "Everything except the owner's account",
    ...role("Manager", [everything]),
  },
};
export const isFixed = (role: string): boolean => Object.hasOwn(fixedRoles, role);

const writing = ["posts", "pages", "categories", "tags"];

/** What a new site starts with. They're saved like any other role, and can be changed or removed. */
export const startingRoles: Readonly<Record<string, RoleDef & { description: string }>> = {
  editor: {
    description: "Looks after everything that's published",
    ...role("Editor", [
      { can: cans, tables: writing, fields: ["all", "published"], whose: "any", if: true },
      {
        can: ["see", "create", "write", "delete"],
        tables: ["images"],
        fields: ["all", "published"],
        whose: "any",
        if: true,
      },
      { can: ["write"], tables: ["comments"], fields: ["all"], whose: "any", if: true },
      { can: ["see", "create"], tables: ["redirects"], fields: ["all"], whose: "any", if: true },
    ]),
  },
  writer: {
    description: "Writes posts that someone else publishes",
    ...role("Writer", [
      {
        can: ["see", "create", "write"],
        tables: ["posts"],
        fields: ["all"],
        whose: "shared",
        if: true,
      },
      { can: ["share"], tables: ["posts"], whose: "own", if: true },
      {
        can: ["see", "create", "write"],
        tables: ["images"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
      { can: ["delete"], tables: ["images"], whose: "own", if: true },
    ]),
  },
  designer: {
    description: "Looks after how the site looks",
    ...role("Designer", [
      {
        can: ["see", "create", "write"],
        tables: ["design", "menus"],
        fields: ["all", "published"],
        whose: "any",
        if: true,
      },
      {
        can: ["see", "create", "write", "delete"],
        tables: ["themes"],
        fields: ["published"],
        whose: "any",
        if: true,
      },
      {
        can: ["see", "create", "write"],
        tables: ["images"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
      { can: ["delete"], tables: ["images"], whose: "own", if: true },
    ]),
  },
  community: {
    description: "Looks after members and comments",
    ...role("Community", [
      {
        can: ["see", "create", "write", "delete"],
        tables: ["members"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
      { can: ["write"], tables: ["comments"], fields: ["all"], whose: "any", if: true },
    ]),
  },
  reviewer: {
    description: "Reads drafts without changing them",
    ...role("Reviewer", [
      {
        can: ["see"],
        tables: ["posts", "pages", "images"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
    ]),
  },
  claude: {
    description: "What an AI helper can do, within what the person it works for can do",
    ...role("AI helper", [
      {
        can: ["see", "create", "write"],
        tables: [...writing, "design", "menus", "images"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
      {
        can: ["see", "create"],
        tables: ["themes", "plugins"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
    ]),
  },
};
