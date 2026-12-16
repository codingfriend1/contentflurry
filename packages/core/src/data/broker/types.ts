import type { Decision, Permission, Role } from "../permissions.ts";
import type { RoleRule } from "../role-rules.ts";
import type { PluginSource } from "../updates.ts";

export type DocStatus = "draft" | "published" | "published_with_changes" | "archived";
export type Data = Record<string, unknown>;

/** A Cloudflare zone, and a token that may clear what's kept for it. */
export interface CdnAccount {
  zone: string;
  token: string;
}

export interface ActivityEntry {
  at: string;
  principalId: string;
  /** For an agent, the person it was working for. */
  forId?: string;
  action: string;
  target: string;
  summary: string;
  /** The shortened address a sign-in or refused request came from, when known. */
  ip: string | null;
}

/** Why a person's work is deleted or kept when they're erased. Recorded in the activity log. */
export type EraseChoice = "asked" | "agreed" | "rights";

export interface PersonWork {
  documents: { id: string; type: string; title: string; live: boolean; trashed: boolean }[];
  /** How many images they uploaded. */
  images: number;
}

/** Everything the site holds about one person, for them to keep. */
export interface PersonExport {
  exportedAt: string;
  account: {
    id: string;
    name: string;
    publicName: string;
    roles: string[];
    groups: string[];
    createdAt: string;
    removedAt: string | null;
    endsAt: string | null;
    pausedAt: string | null;
  };
  passkeys: { name: string; createdAt: string; lastUsedAt: string | null }[];
  /** Keys they made for outside tools. */
  keys: { name: string; createdAt: string; expiresAt: string; lastUsedAt: string | null }[];
  /** Webhooks they set up. */
  webhooks: { name: string; url: string; createdAt: string }[];
  sessions: { device: string; createdAt: string; lastSeenAt: string; expiresAt: string }[];
  activity: { at: string; action: string; summary: string; address: string | null }[];
  documents: {
    id: string;
    type: string;
    status: string;
    createdAt: string;
    updatedAt: string;
    data: Data;
  }[];
  edits: { documentId: string; at: string }[];
  images: { id: string; filename: string; alt: string; createdAt: string }[];
  /** Items other people shared with them. */
  sharedWithThem: { documentId: string; at: string }[];
  savedViews: { list: string; name: string; query: string; shared: boolean }[];
}

/** A search and filters someone kept for a list, to open again with one click. */
export interface SavedView {
  id: string;
  name: string;
  /** What comes after the "?" in the list's address. */
  query: string;
  /** Everyone who works on the site has it too. */
  shared: boolean;
  /** Whether whoever asked may remove it. */
  mine: boolean;
}

export interface CustomRole {
  id: Role;
  name: string;
  description: string;
  permissions: Permission[];
  /** Its "Some" rules: which items and fields of a type, added to `permissions`. */
  rules: RoleRule[];
  /** How many people hold it, directly or through a group. */
  people: number;
  /** How many groups hold it. */
  groups: number;
}

/** What one person, agent or role can do with one item, and how far their permissions reach. */
export interface AccessCheck {
  who: {
    name: string;
    kind: "user" | "agent" /** A key for an outside tool. */;
    key?: true;
    roles: Role[];
    group?: string;
    stopped?: "paused" | "ended";
  };
  item: { id: string; type: string; name: string; live: boolean; madeBy: string };
  /** Whether they made the item, and whether it's shared with them. Never, for a role. */
  mine: boolean;
  shared: boolean;
  can: (Decision & {
    verb: "read" | "readDrafts" | "write" | "publish" | "delete" | "share";
    /** The role's "Some" rules for this action, and whether one of them covers the item. */
    rules: { rule: RoleRule; applies: boolean }[];
    /** Their role would allow it, but changes to other fields are waiting to be published too. */
    othersWaiting?: boolean;
    /** It asks for a passkey first, so Claude can't do it. */
    asks?: boolean;
    /** For Claude, when one of its limits is what stops it. */
    limit?: "paused" | "reach" | "person";
    /** Which of their roles allow it, for someone with more than one. */
    from?: Role[];
  })[];
  /** Each field of the item, and what they can do with it. */
  fields: { name: string; access: "hidden" | "read" | "edit" }[];
}

/** What someone with a set of roles can do with each kind of content, before any one item is picked. */
export interface AccessSummary {
  /** Every role that counts, given directly or through a group. */
  roles: Role[];
  /** Owners and admins: all content, and people, plugins, settings and backups too. */
  everything: boolean;
  types: ({ type: string; rules: RoleRule[] } & Record<
    "readDrafts" | "write" | "publish" | "delete",
    Decision["reach"]
  >)[];
  /** Which of the permissions that aren't about one kind of content they have. */
  also: Permission[];
}

/** The fields someone can see and change. */
export interface FieldAccess {
  read: "all" | string[];
  edit: "all" | string[];
}

/** Who can open a live page: everyone, or only members who are signed in. */
export type Audience = "everyone" | "members";

export interface Doc {
  id: string;
  type: string;
  locale: string;
  status: DocStatus;
  audience: Audience;
  slug: string | null;
  /** The version these fields come from. */
  versionId: string;
  data: Data;
  publishedVersionId: string | null;
  draftVersionId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface VersionInfo {
  id: string;
  createdBy: string;
  createdAt: string;
  message: string | null;
  published: boolean;
  current: boolean;
}

export interface QueryOptions {
  /** Indexed fields, or a reference with the id it has to have, such as `categories`. */
  where?: Record<string, string | number | boolean>;
  /** Go through everything in steps, newest first: the last id of the step before, or "" to start. */
  after?: string;
  orderBy?: [field: string, direction: "asc" | "desc"];
  limit?: number;
  locale?: string;
  /** Return drafts where they exist (needs `content:readDrafts`). */
  drafts?: boolean;
}

export interface Media {
  id: string;
  filename: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  alt: string;
  caption: string;
  /** Public URL, e.g. `/media/<id>/photo.jpg`. */
  url: string;
  /** Widths of the smaller WebP copies, e.g. [480, 960]. Empty until they're made. */
  widths: number[];
  /** For `<img srcset>`: the smaller copies and the original, or "" when there are none. */
  srcset: string;
  /** The part that stays in view where a design crops it, in percent from the left and the top. */
  focus: { x: number; y: number };
  /** The folder it's in, or "" for none. */
  folder: string;
  /** Anyone with the address can open it, even when no live page uses it. */
  open: boolean;
  createdAt: string;
  /** When it was moved to the trash, or null. */
  deletedAt: string | null;
}

/** What came of putting one image in another's place, or taking it out of every page. */
export interface ImageSwap {
  /** How many items changed, and how many of those changed on the live site. */
  changed: number;
  live: number;
  /** Where it's still used, and why. `id` is null for something they can't open. */
  left: { id: string | null; title: string; why: string }[];
}

export interface Schedule {
  documentId: string;
  /** The draft version that will go live. */
  versionId: string;
  publishAt: string;
  createdBy: string;
}

export interface TrashedItem {
  id: string;
  type: string;
  title: string;
  wasLive: boolean;
  deletedAt: string;
  /** When it's deleted for good. */
  goesAt: string;
}

export interface PasskeyInfo {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface NewPasskey {
  /** The credential id, base64url. */
  id: string;
  /** The public key, base64url (COSE). */
  publicKey: string;
  counter: number;
  transports?: string[];
  name: string;
}

export interface Person {
  id: string;
  name: string;
  /** Their strongest role, from any source. Null for someone whose last role was taken away. */
  role: Role | null;
  /** The roles given to them, not counting the ones their groups have. */
  roles: Role[];
  groups: { id: string; name: string }[];
  createdAt: string;
  /** When their access ends, or ended. Null for no end. */
  endsAt: string | null;
  /** Why they can't do anything for now, if so. Their roles are kept for when it's over. */
  stopped: "paused" | "ended" | null;
  sessions: { startedAt: string; lastSeenAt: string; device: string }[];
}

/** Someone with access, for the regular check of who still needs it. */
export interface ReviewedPerson extends Person {
  /** The last sign of them in what the site still keeps, which is all a review needs. */
  lastActiveAt: string | null;
  /** Nothing from them for `quietDays`, and they joined longer ago than that. */
  quiet: boolean;
}

/** People who hold the same roles. A group can't be inside another, so it's always clear who's in it. */
export interface Group {
  id: string;
  name: string;
  description: string;
  roles: Role[];
  members: { id: string; name: string }[];
}

export interface NewMedia {
  bytes: Uint8Array;
  filename: string;
  alt?: string;
  width?: number;
  height?: number;
}

export type PathMatch =
  | { kind: "document"; doc: Doc }
  | { kind: "redirect"; to: string; status: number }
  /** Only members can open it, and whoever asked isn't one. */
  | { kind: "private" }
  | { kind: "none" };

export interface DocRow {
  id: string;
  type: string;
  locale: string;
  status: DocStatus;
  audience: Audience;
  slug: string | null;
  published_version_id: string | null;
  draft_version_id: string | null;
  created_by: string;
  agent_id: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** Whose an item is: the person it belongs to, and the agent that made it for them. */
export interface Origin {
  id?: string;
  created_by: string;
  agent_id?: string | null;
}

/** The theme a version was made from: which one, and its files at that moment. */
export interface ThemeBase {
  theme: string;
  files: Record<string, string>;
}

export interface ThemeVersion {
  id: string;
  /** What changed and why, in the proposer's words. */
  note: string;
  /** Proposed: waiting for the owner. Active: live. Retired: was live before. */
  status: "proposed" | "active" | "retired";
  createdBy: string;
  createdAt: string;
  /** Every source file of the theme, by path. */
  files: Record<string, string>;
  /** Null for one made from nothing that came with ContentFlurry or from npm. */
  base: ThemeBase | null;
  /** The version this one updated, to go back to. */
  replaces: string | null;
  /** The npm package it came from, also when Claude changed it since. */
  source: PluginSource | null;
}

/** Where a piece of a plugin shows: `slot` says which piece, `place` is where, empty when hidden. */
export interface PluginPlace {
  plugin: string;
  slot: string;
  place: string;
  position: number;
}

/** `base` is the built-in plugin it was made from, by name; null for one Claude wrote. */
export interface PluginVersion extends ThemeVersion {
  /** The plugin's name, from its manifest. */
  name: string;
}

export interface PluginState {
  name: string;
  status: "pending" | "active" | "disabled";
  /** Permissions the owner approved; the plugin may use these and nothing else. */
  approved: Permission[];
  /** Failed calls in a row; the host turns a plugin off after a few. */
  failures: number;
  lastError: string | null;
}
