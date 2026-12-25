import { f } from "@contentflurry/schema";
import type { Permission } from "../access/role.ts";
import { collection } from "./collection.ts";

/** Everyone and everything that can do something here: people, keys, plugins and the site itself. */
export const principals = collection({
  one: "Person",
  label: "People",
  managedBy: "internal",
  about: "accounts",
  restore: "keep",
  fields: {
    kind: f.choice(["user", "agent", "plugin", "system"], { required: true, about: "nothing" }),
    name: f.text({ required: true }),
    /** The name shown on the site, when they chose one (D-138). */
    publicName: f.text(),
    /** Only for someone who chose to sign in by email (D-153). */
    email: f.text({ unique: true }),
    createdAt: f.datetime({ required: true }),
    pausedAt: f.datetime(),
    endsAt: f.datetime(),
    removedAt: f.datetime(),
    /** For Claude: whether it may open the admin signed in as the owner it works for. */
    opensAdmin: f.boolean({ default: false }),
    /** What the site's people fields say about them, such as `{ plan: "paid" }`. */
    fields: f.json<Record<string, unknown>>({ default: {} }),
  },
});

/** Invites to join, each for one name, with the roles and teams it gives. */
export const invites = collection({
  one: "Invite",
  label: "Invites",
  managedBy: "internal",
  about: "invites",
  restore: "never",
  fields: {
    principalId: f.reference("principals"),
    name: f.text({ required: true }),
    roles: f.json<string[]>({ default: [] }),
    teamIds: f.json<string[]>({ default: [] }),
    createdBy: f.text({ required: true }),
    createdAt: f.datetime({ required: true }),
    expiresAt: f.datetime({ required: true }),
    usedAt: f.datetime(),
    /** When the access it gives ends, which is not when the invite does. */
    accessEndsAt: f.datetime(),
  },
});

/** People who were erased, by id only, so restoring an older backup erases them again. */
export const erasures = collection({
  one: "Erasure",
  label: "Erasures",
  managedBy: "internal",
  about: "erasures",
  restore: "keep",
  key: ["principalId"],
  fields: {
    principalId: f.text({ required: true }),
    placeholder: f.text({ required: true }),
    at: f.datetime({ required: true }),
    documents: f.json<string[]>({ default: [] }),
    media: f.json<string[]>({ default: [] }),
  },
});

/** Roles the site's managers made, each a list of permissions. */
export const roles = collection({
  one: "Role",
  label: "Roles",
  managedBy: "internal",
  about: "nothing",
  restore: "keep",
  fields: {
    name: f.text({ required: true }),
    description: f.text({ default: "" }),
    permissions: f.json<Permission[]>({ required: true }),
    createdAt: f.datetime({ required: true }),
    updatedAt: f.datetime({ required: true }),
  },
});

/** Groups made in the admin or by a plugin. Those a plugin's definition names aren't kept here. */
export const groups = collection({
  one: "Group",
  label: "Groups",
  about: "nothing",
  restore: "keep",
  key: ["name"],
  fields: {
    /** With the plugin that made it, if one did: `courses:autumn`. */
    name: f.text({ required: true }),
    label: f.text({ required: true }),
    what: f.text({ default: "" }),
    /** The page of the site where someone can join. */
    joinPath: f.text(),
    createdAt: f.datetime({ required: true }),
    updatedAt: f.datetime({ required: true }),
  },
});

export const teams = collection({
  one: "Team",
  label: "Teams",
  managedBy: "internal",
  about: "nothing",
  restore: "keep",
  fields: {
    /** What it stands for, such as `team` or `region`: a permission can be about what its members made. */
    kind: f.text({ default: "team" }),
    name: f.text({ required: true }),
    description: f.text({ default: "" }),
    createdAt: f.datetime({ required: true }),
    updatedAt: f.datetime({ required: true }),
  },
});

export const teamMembers = collection({
  one: "Team member",
  label: "Team members",
  managedBy: "internal",
  about: "accounts",
  restore: "keep",
  key: ["teamId", "principalId"],
  index: ["principalId"],
  fields: {
    teamId: f.text({ required: true }),
    principalId: f.text({ required: true }),
    addedAt: f.datetime({ required: true }),
  },
});

/** Who holds which role. */
export const roleHolders = collection({
  one: "Role held",
  label: "Roles held",
  managedBy: "internal",
  about: "accounts",
  restore: "keep",
  key: ["holder", "role"],
  fields: {
    holder: f.text({ required: true }),
    role: f.text({ required: true }),
  },
});

/** Content shared with someone their roles wouldn't open it for. */
export const shares = collection({
  one: "Share",
  label: "Shares",
  managedBy: "internal",
  about: "shares",
  restore: "keep",
  key: ["documentId", "principalId"],
  index: ["principalId"],
  fields: {
    documentId: f.text({ required: true }),
    principalId: f.text({ required: true }),
    createdBy: f.text({ required: true }),
    createdAt: f.datetime({ required: true }),
  },
});
