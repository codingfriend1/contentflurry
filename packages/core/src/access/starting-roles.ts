import { all, cans, type Permission, published, type RoleDef, role } from "./role.ts";

const everything = {
  can: cans,
  tables: [all],
  fields: [all, published],
  whose: "any",
  if: true,
} as const;
/** Every ability, without limits. */
const everyAbility = { can: ["do"], abilities: [all], limits: {} } as const;
/** Deleting forever, for the roles that can delete. Each thing still needs its own delete permission. */
const purging = {
  can: ["do"],
  abilities: ["trash.purge"],
  limits: { most: "any", confirm: "none", tell: [] },
} as const;

/** These two are fixed, so a site can't lock everyone out. */
export const fixedRoles: Readonly<Record<string, RoleDef & { description: string }>> = {
  owner: {
    description: "Everything, including who owns the site",
    ...role("Owner", [everything, everyAbility]),
  },
  manager: {
    description: "Everything except the owner's account",
    ...role("Manager", [everything, everyAbility]),
  },
};
export const isFixed = (role: string): boolean => Object.hasOwn(fixedRoles, role);

/**
 * Visitors are anyone who opens the site, signed in or not, and everyone else can see what they can. A
 * kind of content is closed to them until this role opens it, like any other. It starts with what's
 * published of every kind, which the owner can narrow to some kinds or none (D-253).
 */
export const visitorsRole = "visitors";
export const seenByVisitors = (tables: readonly string[]): Permission[] =>
  tables.length
    ? [{ can: ["see"], tables: [...tables], fields: [all], whose: "any", if: { published: true } }]
    : [];
/** What every page needs, whatever the owner chose: the site's name, menus, design and images. */
export const visitorsAlways: { why: string; permissions: readonly Permission[] } = {
  why: "Visitors always see the site's name, menus, design and images, since every page shows them",
  permissions: [
    {
      can: ["see"],
      tables: ["branding", "menus", "design"],
      fields: [all],
      whose: "any",
      if: { published: true },
    },
    { can: ["see"], tables: ["images"], fields: [all], whose: "any", if: true },
  ],
};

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
      {
        can: ["see", "create", "write"],
        tables: ["redirects"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
      purging,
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
      purging,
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
      purging,
    ]),
  },
  community: {
    description: "Looks after members and comments",
    ...role("Community", [
      {
        can: ["see", "create", "write", "delete"],
        tables: ["members", "groups"],
        fields: ["all"],
        whose: "any",
        if: true,
      },
      { can: ["write"], tables: ["comments"], fields: ["all"], whose: "any", if: true },
      purging,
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
