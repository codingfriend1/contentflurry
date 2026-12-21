import type { Query } from "@contentflurry/schema/content";
import type { Ask, Fields, Permission } from "../../access/role.ts";
import type { Device } from "../../accounts/sign-ins.ts";
import type { RowOf } from "../tables.ts";
import type { PackageVersion } from "../updates.ts";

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
  /** Shows whether it was changed since (see `ActivitySeal`). */
  seal?: string;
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
    signInEmail: string | null;
    roles: string[];
    teams: string[];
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

/** A role as it's saved, with who holds it. The Owner and Manager come first, and can't be changed. */
export interface SavedRole {
  id: string;
  name: string;
  description: string;
  permissions: readonly Permission[];
  fixed: boolean;
  /** How many people hold it, directly or through a team. */
  people: number;
  /** How many teams hold it. */
  teams: number;
  /** Claude and the keys for outside tools that hold it. */
  agents: { id: string; name: string }[];
}

/** A permission, and the role it's in. */
export interface HeldPermission {
  role: string;
  permission: Permission;
}

/** What one person, agent or role can do with one item, and the permissions that decide it. */
export interface AccessCheck {
  who: {
    name: string;
    kind: "user" | "agent";
    /** A key for an outside tool. */
    key?: true;
    roles: string[];
    team?: string;
    stopped?: "paused" | "ended";
  };
  item: { id: string; type: string; name: string; live: boolean; madeBy: string };
  /** Whether they made the item, and whether it's shared with them. Never, for a role. */
  mine: boolean;
  shared: boolean;
  can: {
    verb: Exclude<Ask, "create">;
    allowed: boolean;
    /** What their roles say about this, and whether it covers the item. */
    permissions: (HeldPermission & { applies: boolean })[];
    /** Their role would allow it, but changes to other fields are waiting to be published too. */
    othersWaiting?: boolean;
    /** It asks for a passkey first, so Claude can't do it. */
    asks?: boolean;
    /** For Claude or a key: what stops it. */
    stoppedBy?: "paused" | "role" | "person";
  }[];
  /** Each field of the item, and what they can do with it. */
  fields: { name: string; access: "hidden" | "read" | "edit" }[];
}

/** What a choice of roles and teams adds up to, before it's saved. */
export interface AccessSummary {
  /** Every role that counts, given directly or through a team. */
  roles: string[];
  /** Owners and managers: people, plugins, settings and backups too. */
  everything: boolean;
  permissions: HeldPermission[];
}

/** The fields someone can see and change. */
export interface FieldAccess {
  read: Fields;
  edit: Fields;
}

/** Who can open a live page: everyone, only members who are signed in, or only people who work on the site. */
export const audiences = ["everyone", "members", "team"] as const;
export type Audience = (typeof audiences)[number];

export interface Doc {
  id: string;
  type: string;
  locale: string;
  status: DocStatus;
  audience: Audience;
  /** With `audience: "members"`: only members in this group open it (D-212). */
  group: string | null;
  slug: string | null;
  /** The version these fields come from. */
  versionId: string;
  data: Data;
  publishedVersionId: string | null;
  draftVersionId: string | null;
  createdBy: string;
  createdAt: string;
  /** When anything about it last changed, publishing included. */
  updatedAt: string;
  /** When these fields were saved: what it says last changed then, which publishing alone doesn't do. */
  editedAt: string;
}

export interface VersionInfo {
  id: string;
  createdBy: string;
  createdAt: string;
  message: string | null;
  published: boolean;
  current: boolean;
}

/** Where an item stands: never live, about to be, live, live with changes that aren't, or taken off. */
export type State = "draft" | "scheduled" | "live" | "changes" | "unpublished";

/** What `find` takes. `content.posts.find(…)` has the same words (D-216). */
export interface FindOptions {
  query?: Query;
  /** Only those with this in their title or address. */
  search?: string;
  /** Only those this person made: an id from `authors`. */
  author?: string;
  state?: State;
  /** Go through everything in steps, newest first: the last id of the step before, or "" to start. */
  after?: string;
  /**
   * By an indexed field, or by a field that `query` gives an id for, such as `categories`: then in the
   * order its posts were put in, and in their dates' order where nobody did. By `order`, the order the
   * site gives all of a type, unless it has a field of that name: posts it doesn't place yet go first,
   * newest first, and anything else last, oldest first. `postOrder` is the same for posts. With
   * `drafts`, the title, `createdAt` and `updatedAt` work too.
   */
  sort?: Record<string, 1 | -1>;
  /** What has the most of something first, such as `reads` (see `orders`). Those with the same go newest first. */
  most?: string;
  limit?: number;
  /** How many to leave out at the start. */
  skip?: number;
  locale?: string;
  /** Return drafts where they exist (needs a role that sees them). */
  drafts?: boolean;
  /** Only these fields of each, such as `["title"]` for a list of links. */
  fields?: readonly string[];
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
  /** Words to find it by, for the team. */
  tags: string[];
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
  /** Every role that counts for them, also the ones their teams have. */
  held: string[];
  /** The roles given to them, not counting the ones their teams have. */
  roles: string[];
  teams: { id: string; name: string }[];
  createdAt: string;
  /** When their access ends, or ended. Null for no end. */
  endsAt: string | null;
  /** Why they can't do anything for now, if so. Their roles are kept for when it's over. */
  stopped: "paused" | "ended" | null;
  sessions: Device[];
}

/** Someone with access, for the regular check of who still needs it. */
export interface ReviewedPerson extends Person {
  /** The last sign of them in what the site still keeps, which is all a review needs. */
  lastActiveAt: string | null;
  /** Nothing from them for `quietDays`, and they joined longer ago than that. */
  quiet: boolean;
}

/** People who hold the same roles. A team can't be inside another, so it's always clear who's in it. */
export interface Team {
  id: string;
  /** What it stands for, such as `team` or `region`. */
  kind: string;
  name: string;
  description: string;
  roles: string[];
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

export type DocRow = RowOf<"documents">;

/** Whose an item is: the person it belongs to, and the agent that made it for them. */
export interface Origin {
  id?: string;
  createdBy: string;
  agentId?: string | null;
}

/** Themes and plugins: code that's added to a site, and can be updated and undone (D-156). */
export type ExtensionKind = "theme" | "plugin";

/** What a version was made from: its name, and its files at that moment. */
export interface ExtensionBase {
  name: string;
  files: Record<string, string>;
}

/** The complete source of a theme or plugin. Every change to one is a new version. */
export interface ExtensionVersion {
  id: string;
  /** The plugin's name. A site has one theme at a time, so a theme's versions are all `site`. */
  name: string;
  /** What changed and why, in the proposer's words. */
  note: string;
  /** Proposed: waiting for the owner. Active: in use. Retired: was in use before. */
  status: "proposed" | "active" | "retired";
  createdBy: string;
  createdAt: string;
  /** Every source file, by path. */
  files: Record<string, string>;
  /** Null for one made from nothing that came with ContentFlurry or from npm. */
  base: ExtensionBase | null;
  /** The version this one updated, to go back to. */
  replaces: string | null;
  /** The npm package it came from, also when Claude changed it since. */
  source: PackageVersion | null;
}

/** Told the plugin's name (`site` for the theme) and the version now in use. Null: its folder, or nothing. */
export type VersionListener = (
  name: string,
  version: ExtensionVersion | null,
) => void | Promise<void>;

/** What's needed for a new version. The rest is filled in. */
export interface NewVersion extends Pick<ExtensionVersion, "name" | "note" | "files"> {
  base?: ExtensionBase | null | undefined;
  replaces?: string | null | undefined;
  source?: PackageVersion | null | undefined;
}

/** Where a plugin's widget shows, and what the owner chose for it there. */
export interface PlacementRow {
  plugin: string;
  /** The widget's name, with a number after it for each time more that it shows. */
  id: string;
  widget: string;
  /** Empty when hidden. */
  area: string;
  position: number;
  options: Record<string, unknown>;
}

export interface PluginState {
  name: string;
  status: "pending" | "active" | "disabled";
  /** Permissions the owner approved; the plugin may use these and nothing else. */
  approved: string[];
  /** The role it has to stay within, when the owner chose one. */
  role: string | null;
  /** Failed calls in a row; the host turns a plugin off after a few. */
  failures: number;
  lastError: string | null;
}
