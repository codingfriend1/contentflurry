import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sizedName } from "../media/sizes.ts";
import { namesImage, swapImage } from "../media/swap.ts";
import { stripLocation } from "../media/strip-location.ts";
import type { ErrorEntry, ErrorLog } from "../log/error-log.ts";
import { shortIp } from "../security/short-ip.ts";
import { builtInTypes, routeParams, type FieldDef, type TypeDef, typeToZod } from "@contentflurry/schema";
import type { z } from "zod";
import { ContentFlurryError, isContentFlurryError } from "../errors/content-flurry-error.ts";
import type { DatabaseSync } from "./database.ts";
import { type Misfit, misfits, outdated, renameInRules, renames } from "./fit-content.ts";
import { endKeys, keysMadeBy, purgeDocuments, dropViews, scrubPerson } from "./erase.ts";
import { isTimeZone } from "../content/time-zones.ts";
import { jobRetries, keepCallDays, keepJobDays, maxChain, maxPluginCalls, nextRun, type PluginCall, type PluginJob, type PluginProblem, type PluginSchedule, type PublishItem, PublishStopped, type PublishVerdict, pluginEvents, saidBy } from "./plugin-jobs.ts";
import {
  type BackupInfo,
  type BackupReason,
  backupPath,
  createBackup,
  listBackups,
  pruneBackups,
  restoreBackup,
} from "./backups.ts";
import { type AgeKeys, newAgeKeys, recipientOf } from "../security/age.ts";
import {
  checkOffsite,
  type NewOffsiteSettings,
  newOffsiteFolder,
  type OffsiteAccount,
  type OffsiteFile,
  type OffsiteSettings,
} from "./offsite.ts";
import { olderVersion } from "../content/design.ts";
import type { NpmPlugin, NpmTheme, PluginSource, NewRelease, UpdateCheck } from "./updates.ts";
import {
  type Delivery,
  type DeliveryEvent,
  dropWaiting,
  keepDeliveryDays,
  maxWebhooks,
  type NewWebhook,
  nextTry,
  type OutgoingMessage,
  queueMessage,
  type SendResult,
  type Webhook,
  type WebhookEvent,
  webhookEvents,
  serviceHost,
  webhookUrlProblem,
} from "./webhooks.ts";
import {
  isMailAddress,
  keepMailDays,
  type MailAccount,
  type MailSettings,
  type MailTopic,
  mailEverySeconds,
  mailsAtOnce,
  mailTopics,
  maxWaitingMail,
  type NewMailSettings,
  oneLine,
  openPassword,
  type OwnerMail,
  sealPassword,
} from "./mail.ts";
import { type MemberHost, Members } from "./members.ts";
import { type CommentHost, Comments, commentNameLength, plainName } from "./comments.ts";
import { type ApiKey, endedKeyDays, keyIdPrefix, keyPrefix, maxKeyDays, type NewApiKey } from "./api-keys.ts";
import { htmlBlocksIn } from "../content/html-blocks.ts";
import { cleanRule, type NameOf, type OwnRule, ownRuleFixes, ownRuleProblem, ruleSentence, type SavedRule } from "../content/own-rules.ts";
import { type PublishRule, rulesFor, type UnmetRule, unmetRules } from "../content/publish-rules.ts";
import { forgiven, ftsQuery, matchEnd, matchStart, slips, textOf, wordsOf } from "../content/search.ts";
import { agentSwitches, confirmMinutes, ownSwitches,
  builtInRoles,
  can,
  type Decision,
  decide,
  isBuiltInRole,
  isCustomRolePermission,
  type Permission,
  type Principal,
  type Role,
} from "./permissions.ts";
import { type Condition, covers, meets, type RoleRule, readRules, ruleAllows, ruleProblem } from "./role-rules.ts";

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
  account: { id: string; name: string; publicName: string; roles: string[]; groups: string[]; createdAt: string; removedAt: string | null; endsAt: string | null; pausedAt: string | null };
  passkeys: { name: string; createdAt: string; lastUsedAt: string | null }[];
  /** Keys they made for outside tools. */
  keys: { name: string; createdAt: string; expiresAt: string; lastUsedAt: string | null }[];
  /** Webhooks they set up. */
  webhooks: { name: string; url: string; createdAt: string }[];
  sessions: { device: string; createdAt: string; lastSeenAt: string; expiresAt: string }[];
  activity: { at: string; action: string; summary: string; address: string | null }[];
  documents: { id: string; type: string; status: string; createdAt: string; updatedAt: string; data: Data }[];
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
  who: { name: string; kind: "user" | "agent"; /** A key for an outside tool. */ key?: true; roles: Role[]; group?: string; stopped?: "paused" | "ended" };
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
  types: ({ type: string; rules: RoleRule[] } & Record<"readDrafts" | "write" | "publish" | "delete", Decision["reach"]>)[];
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

/** Publishes what someone with publish rights scheduled; it never decides what to publish itself. */
const scheduler: Principal = {
  id: "system:scheduler",
  kind: "system",
  name: "Scheduled publishing",
  grants: ["content:publish:*"],
};

/** How long something stays in the trash before it's deleted for good. */
export const trashDays = 30;
const trashJob: Principal = { id: "system:trash", kind: "system", name: "Trash", grants: [] };

export interface TrashedItem {
  id: string;
  type: string;
  title: string;
  wasLive: boolean;
  deletedAt: string;
  /** When it's deleted for good. */
  goesAt: string;
}

/** Stops a webhook whose tool doesn't answer. */
const webhookJob: Principal = { id: "system:webhooks", kind: "system", name: "Webhooks", grants: [] };

/** Brings saved content along when a content type changes. */
const fitJob: Principal = { id: "system:types", kind: "system", name: "Content types", grants: ["site:backup"] };

/** Takes the daily automatic backup. */
const backupJob: Principal = {
  id: "system:backups",
  kind: "system",
  name: "Automatic backups",
  grants: ["site:backup"],
};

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

/** Owner, admin, editor and so on, then the site's own roles. */
const byStrength = (roles: readonly Role[]): Role[] => {
  const rank = (r: Role) => (isBuiltInRole(r) ? builtInRoles.indexOf(r) : builtInRoles.length);
  return [...roles].sort((a, b) => rank(a) - rank(b));
};

/** How long a sign-in lasts without being used again. */
export const sessionDays = 30;

// Keys are 256 random bits, so a plain hash is enough: there's nothing to guess, unlike a password.
const hashKey = (token: string) => createHash("sha256").update(`cf-key:${token}`).digest("hex");
const hashToken = (token: string) => createHash("sha256").update(`cf-session:${token}`).digest("hex");

export interface NewMedia {
  bytes: Uint8Array;
  filename: string;
  alt?: string;
  width?: number;
  height?: number;
}

interface MediaRow {
  id: string;
  filename: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  alt: string;
  caption: string;
  created_at: string;
  variants: string | null;
  focus_x: number;
  focus_y: number;
  folder: string;
  open: number | null;
  deleted_at: string | null;
}

/** For one list and one person, so the row above it stays readable. */
const mostViews = 20;

const anyId = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;

export const maxMediaBytes = 25 * 1024 * 1024;

export type PathMatch =
  | { kind: "document"; doc: Doc }
  | { kind: "redirect"; to: string; status: number }
  /** Only members can open it, and whoever asked isn't one. */
  | { kind: "private" }
  | { kind: "none" };

interface DocRow {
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
interface Origin {
  id?: string;
  created_by: string;
  agent_id?: string | null;
}

/** What an item `p` makes looks like. One an agent makes for someone is theirs. */
const originOf = (p: Principal): Origin => ({
  created_by: p.for?.id ?? p.id,
  agent_id: p.kind === "agent" ? p.id : null,
});
const owns = (p: Principal, item: Origin): boolean => item.created_by === p.id || item.agent_id === p.id;

/** The date a post shows and is sorted by. Filled in when it goes live, unless someone chose one. */
const dateField = "publishedAt";

/** UUIDv7: time-sortable ids (docs/design/03-content-model.md#ids). */
export function uuidv7(now = Date.now()): string {
  const b = randomBytes(16);
  b.writeUIntBE(now, 0, 6);
  b[6] = ((b[6] as number) & 0x0f) | 0x70;
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * The only path to data (invariant 1). Every method takes the calling principal and
 * checks permissions here, never in callers (invariant 2).
 */
/** The message on versions the admin saves on its own while someone writes. */
export const autosaveMessage = "Autosaved";

/**
 * Whether two versions say the same thing, whatever order or form they were written in. Imports
 * and agents leave unset fields out, while the edit page sends every field, so "not there", null
 * and an unticked box are the same, and so are an empty rich text box and one empty paragraph.
 */
function sameData(a: Data, b: Data, fields: Record<string, FieldDef>): boolean {
  const canon = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canon);
    if (!v || typeof v !== "object") return v;
    const entries = Object.entries(v)
      .filter(([k, x]) => x !== undefined && x !== null && !(k === "content" && Array.isArray(x) && !x.length))
      .sort(([x], [y]) => (x < y ? -1 : 1))
      .map(([k, x]) => [k, canon(x)] as const);
    return Object.fromEntries(entries);
  };
  const emptyText = new Set(['{"type":"doc"}', '{"content":[{"type":"paragraph"}],"type":"doc"}']);
  const of = (data: Data) =>
    JSON.stringify(
      canon(
        Object.fromEntries(
          Object.entries(data).filter(([name, v]) => {
            const kind = fields[name]?.kind;
            if (kind === "boolean") return v !== false;
            if (kind === "richText") return !emptyText.has(JSON.stringify(canon(v)));
            return !(Array.isArray(v) && !v.length && (kind === "reference" || kind === "media"));
          }),
        ),
      ),
    );
  return of(a) === of(b);
}

export class Broker {
  readonly types: Record<string, TypeDef>;
  private readonly privateTypes: Set<string>;
  /** The types plugins own, as they describe them. */
  private readonly pluginDefs = new Map<string, TypeDef>();
  private readonly pluginListeners = new Set<
    (name: string, version: PluginVersion | null) => void | Promise<void>
  >();
  private readonly themeListeners = new Set<(version: ThemeVersion | null) => void>();
  readonly defaultLocale: string;
  private readonly db: DatabaseSync;
  private readonly mediaDir: string | undefined;
  private readonly keepVersions: number;
  /** How many days of activity are kept. */
  readonly keepActivityDays: number;
  /** Where each kind of page lives unless the owner chose otherwise (see `addresses`). */
  private readonly usualPrefixes = new Map<string, string>();
  private prefixes: { version: number; chosen: Map<string, string> } | null = null;
  private readonly onActivity: ((entry: ActivityEntry) => void) | undefined;
  private readonly backupDir: string | undefined;
  private readonly errorLog: ErrorLog | undefined;
  private readonly clock: () => Date;
  /** The types in the site's settings file. Its owner changes those; nobody else does. */
  private readonly ownTypes: string[];
  private readonly validators = new Map<string, { full: z.ZodObject; draft: z.ZodObject }>();
  private readonly listeners = new Set<(tags: string[]) => void>();

  private readonly confirmChanges: boolean;
  private backupFailing = false;
  private liveMedia: { version: number; everyone: Set<string>; members: Set<string> } | null = null;

  constructor(options: {
    db: DatabaseSync;
    types?: Record<string, TypeDef>;
    defaultLocale?: string;
    /** Where uploaded files are stored. Without it, media can be read but not added. */
    mediaDir?: string;
    /**
     * Types that hold people's personal data, such as a plugin's newsletter subscribers. AI agents
     * can't touch them through their defaults or wildcards, only with a grant that names the type.
     */
    privateTypes?: readonly string[];
    /** How many versions of each document to keep (the live one and the draft are always kept). */
    keepVersions?: number;
    /** How many days of activity (sign-ins, refused requests, changes) to keep. */
    keepActivityDays?: number;
    /**
     * Told about every activity entry once it's saved, so the server log carries the same trail as
     * the Activity page (for log collectors and auditors).
     */
    onActivity?: (entry: ActivityEntry) => void;
    /** Where backups are kept. Without it, backups aren't available. */
    backupDir?: string;
    /** Recent errors, for the owner. Without it, none are kept. */
    errorLog?: ErrorLog;
    /** False: don't ask people to confirm it's them first (a demo sandbox has no passkeys). */
    confirmChanges?: boolean;
    clock?: () => Date;
    /** The site's own address, so a full link to it counts as one to the site itself. */
    siteUrl?: string | undefined;
  }) {
    this.siteUrl = options.siteUrl;
    this.confirmChanges = options.confirmChanges ?? true;
    this.backupDir = options.backupDir;
    this.errorLog = options.errorLog;
    this.keepVersions = Math.max(2, options.keepVersions ?? 30);
    this.keepActivityDays = Math.max(7, options.keepActivityDays ?? 90);
    this.onActivity = options.onActivity;
    this.privateTypes = new Set(options.privateTypes ?? []);
    this.db = options.db;
    this.mediaDir = options.mediaDir;
    // No prototype, so an address like /admin/new/constructor finds nothing.
    this.types = Object.assign(Object.create(null), builtInTypes, options.types);
    this.ownTypes = Object.keys(options.types ?? {});
    for (const [type, def] of Object.entries(this.types)) this.types[type] = this.addressed(type, def);
    this.defaultLocale = options.defaultLocale ?? "en";
    this.clock = options.clock ?? (() => new Date());
    // Lists ask the same question as a single item, so they can't disagree about a condition.
    this.db.function("cf_meets", { deterministic: false }, (type, where, data) =>
      typeof data === "string" && meets(JSON.parse(String(where)) as Condition[], JSON.parse(data) as Data, this.types[String(type)]) ? 1 : 0,
    );
    const indexed = this.db.prepare("SELECT count(*) AS n FROM search").get() as { n: number };
    if (indexed.n === 0) this.indexAll();
    this.settleOldMedia();
    // The types a site starts with work the usual way; only ones added later need a choice.
    const chosen = this.db.prepare("SELECT count(*) AS n FROM type_access").get() as { n: number };
    if (chosen.n === 0) {
      const add = this.db.prepare("INSERT OR IGNORE INTO type_access (type, choice, decided_at) VALUES (?, 'usual', ?)");
      this.tx(() => {
        for (const type of this.roleTypes()) add.run(type, this.now());
      });
    }
  }

  /** Visitors with an account on the public site. */
  readonly members = new Members(this.memberHost());

  /** What members write under pages. */
  readonly comments = new Comments(this.commentHost());

  private commentHost(): CommentHost {
    const db = () => this.db;
    return {
      get db() {
        return db();
      },
      now: () => this.now(),
      tx: (fn) => this.tx(fn),
      require: (p, permission, action) => this.require(p, permission, action),
      confirmed: (p, action) => this.confirmed(p, action),
      audit: (p, action, target, summary) => this.audit(p, action, target, summary),
      members: () => this.members,
      publishes: (p, page) => this.holds(p, `content:publish:${page.type}`, page),
      seesMembers: (p) => this.holds(p, "members:manage"),
      publicName: (id) => this.publicName(id),
      roleOn: (p, id) => {
        if (this.bylineOf(id)?.by === p.id) return "author";
        const roles = this.rolesOf(p.id);
        return roles.includes("editor") && !roles.includes("owner") && !roles.includes("admin") ? "editor" : "team";
      },
      pageTypes: () => Object.entries(this.types).flatMap(([type, def]) => (def.route && !this.privateTypes.has(type) ? [type] : [])),
      titleOf: (id) => this.commentedTitle(id),
      pathOf: (id) => this.livePath(id),
      tellOwner: (message) => void this.tellOwner("comment", message),
      hearAbout: () => {
        const topics = this.readMail()?.topics;
        if (topics && !topics.includes("comment")) this.db.prepare("UPDATE mail_settings SET topics = ?").run(JSON.stringify([...topics, "comment"]));
      },
      changed: (tags) => this.emitTags(tags),
    };
  }

  // ---------- names visitors see (D-138) ----------

  /** The name someone shows on the site, or "" while they haven't chosen one. Their account's own name is never shown. */
  publicName(principalId: string): string {
    return (this.db.prepare("SELECT public_name AS n FROM principals WHERE id = ?").get(principalId) as { n: string | null } | undefined)?.n ?? "";
  }

  /** Choose your own. Anything goes, also an email address: it's theirs to show. Empty shows none. */
  setPublicName(p: Principal, raw: string): void {
    if (p.kind !== "user") throw new ContentFlurryError("CF-AUTH001", { principal: p.name, action: "choose a public name", permission: "a person's account" });
    const name = plainName(raw);
    if (name.length > commentNameLength) throw new ContentFlurryError("CF-COM001", { reason: `the name is too long. The most is ${commentNameLength} characters` });
    if (name === this.publicName(p.id)) return;
    this.tx(() => {
      this.db.prepare("UPDATE principals SET public_name = ? WHERE id = ?").run(name || null, p.id);
      this.audit(p, "person.publicName", p.id, name ? "Changed the name visitors see" : "Took their name off the site");
    });
    this.emitTags(["names", "comments"]);
  }

  /** Who a page says it's by, or null. `data` is the version being looked at. */
  byline(p: Principal, id: string, data?: Data): string | null {
    const doc = this.get(p, id);
    return this.bylineOf(id, data ?? doc.data)?.name || null;
  }

  /**
   * The author chosen on the page, or else the public name of whoever made it. An imported page was
   * made by whoever ran the import, so without a chosen author it says nothing. `by` is the account.
   */
  private bylineOf(id: string, data?: Data): { name: string; by: string | null } | null {
    const row = this.db
      .prepare("SELECT d.type, d.created_by, v.data FROM documents d LEFT JOIN versions v ON v.id = d.published_version_id WHERE d.id = ?")
      .get(id) as { type: string; created_by: string; data: string | null } | undefined;
    if (!row) return null;
    const own = this.publicName(row.created_by);
    const field = this.types[row.type]?.fields.author;
    const chosen = (data ?? (row.data ? (JSON.parse(row.data) as Data) : {})).author;
    if (field?.kind === "reference" && !field.many && typeof chosen === "string" && chosen) {
      const person = this.db
        .prepare("SELECT d.type, v.data FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.id = ? AND d.deleted_at IS NULL AND d.audience != 'members'")
        .get(chosen) as { type: string; data: string } | undefined;
      const name = person && (JSON.parse(person.data) as Data)[this.titleOf(person.type) ?? "name"];
      if (typeof name !== "string" || !name) return null;
      return { name, by: own && own.toLowerCase() === name.toLowerCase() ? row.created_by : null };
    }
    if (this.db.prepare("SELECT 1 FROM imports WHERE local_id = ?").get(id)) return null;
    return { name: own, by: row.created_by };
  }

  /** The live title of a page with comments, or of its draft when it isn't live. */
  private commentedTitle(id: string): string {
    const row = this.db
      .prepare("SELECT d.type, v.data FROM documents d JOIN versions v ON v.id = COALESCE(d.published_version_id, d.draft_version_id) WHERE d.id = ?")
      .get(id) as { type: string; data: string } | undefined;
    const title = row && (JSON.parse(row.data) as Data)[this.titleOf(row.type) ?? "title"];
    return typeof title === "string" && title ? title : "A page without a title";
  }

  // Functions, because the database isn't set yet when this runs.
  private memberHost(): MemberHost {
    const db = () => this.db;
    return {
      get db() {
        return db();
      },
      now: () => this.now(),
      tx: (fn) => this.tx(fn),
      require: (p, permission, action) => this.require(p, permission, action),
      confirmed: (p, action) => this.confirmed(p, action),
      audit: (p, action, target, summary) => this.audit(p, action, target, summary),
      record: (event) => this.recordSecurity(event),
      tellOwner: (message) => void this.tellOwner("access", message),
      mailIsOn: () => this.readMail() !== null,
      comments: () => this.comments,
      changed: () => this.emitTags(["members"]),
    };
  }

  /** Called after a change to live content commits, with the cache tags it invalidates. */
  onPublicChange(listener: (tags: string[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ---------- writes ----------

  createDraft(
    p: Principal,
    type: string,
    data: Data,
    options: { locale?: string; message?: string } = {},
  ): Doc {
    const def = this.typeDef(type);
    this.require(p, `content:write:${type}`, `create ${type} drafts`, originOf(p));
    const clean = this.validate(type, data, "draft");
    if (!this.holdsPlain(p, `content:write:${type}`, originOf(p))) this.checkCreate(p, type, clean);
    this.checkHtml(p, {}, clean);
    const now = this.now();
    const id = uuidv7();
    const versionId = uuidv7();
    const locale = options.locale ?? this.defaultLocale;
    const origin = originOf(p);
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO documents (id, type, locale, status, slug, draft_version_id, created_by, agent_id, created_at, updated_at)
           VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, type, locale, slugOf(def, clean), versionId, origin.created_by, origin.agent_id ?? null, now, now);
      this.insertVersion(versionId, id, clean, p, now, options.message ?? null, null);
      this.audit(p, "content.create", id, `Created ${type} draft`);
      if (this.privateTypes.has(type)) {
        if (p.kind === "plugin") this.notify("form.received", { id, type });
      } else if (this.leavesForReview(p, type, origin)) {
        this.notify("review.waiting", { id, type });
        this.tellOfReview(id, type, clean);
      }
    });
    return this.view(p, this.load(id, "head"));
  }

  /** Patch fields. Creates a draft of a published document if there isn't one. */
  updateDraft(
    p: Principal,
    id: string,
    patch: Data,
    options: {
      baseVersionId: string;
      message?: string;
      /**
       * An autosave while someone is writing. It updates their own autosaved draft version in
       * place when that version is under 30 minutes old and nothing is scheduled, so history gets
       * one version per writing session instead of one per pause.
       */
      autosave?: boolean;
    },
  ): Doc {
    const row = this.row(id);
    this.require(p, `content:write:${row.type}`, `edit this ${row.type}`, row);
    const head = row.draft_version_id ?? row.published_version_id;
    if (head !== options.baseVersionId) {
      throw new ContentFlurryError("CF-DOC003", {
        type: row.type,
        base: options.baseVersionId,
        latest: String(head),
      });
    }
    // An old document can still be edited when its type has lost a field since; anything unknown in
    // the patch still fails. What was in that field stays if the site's owner took it out, because
    // it may be a mistake (D-135). From a type that comes with ContentFlurry or a plugin, it goes.
    const fields = this.types[row.type]?.fields ?? {};
    const saved = head ? this.versionData(head) : {};
    const current = this.known(row.type, saved);
    const left = this.ownTypes.includes(row.type) ? Object.entries(saved).filter(([k]) => !Object.hasOwn(fields, k)) : [];
    const clean = { ...this.validate(row.type, { ...current, ...patch }, "draft"), ...Object.fromEntries(left) };
    if (!this.holdsPlain(p, `content:write:${row.type}`, row)) this.checkEdit(p, row, current, clean, Object.keys(patch));
    this.checkHtml(p, current, clean);
    const now = this.now();
    // Edited back to exactly what's live: drop the draft, so the page shows as published again.
    // (The earlier draft stays in the version history.)
    if (
      row.published_version_id &&
      head !== row.published_version_id &&
      !this.db.prepare("SELECT 1 FROM schedules WHERE document_id = ?").get(id) &&
      sameData(clean, this.versionData(row.published_version_id), fields)
    ) {
      this.tx(() => {
        this.db
          .prepare("UPDATE documents SET draft_version_id = NULL, status = 'published', updated_at = ? WHERE id = ?")
          .run(now, id);
        this.audit(p, "content.update", id, `Edited ${row.type} back to the live version`);
      });
      return this.view(p, this.load(id, "head"));
    }
    // Nothing changed: keep the document as it is, so an autosave of the same text doesn't make a
    // published page look edited.
    if (head && sameData(clean, this.versionData(head), fields)) return this.view(p, this.load(id, "head"));
    if (options.autosave && head && head === row.draft_version_id && head !== row.published_version_id) {
      const prev = this.db
        .prepare("SELECT created_by, created_at, message FROM versions WHERE id = ?")
        .get(head) as { created_by: string; created_at: string; message: string | null };
      const scheduled = this.db.prepare("SELECT 1 FROM schedules WHERE document_id = ?").get(id);
      const fresh = Date.parse(now) - Date.parse(prev.created_at) < 30 * 60_000;
      if (prev.created_by === p.id && prev.message === autosaveMessage && fresh && !scheduled) {
        this.tx(() => {
          this.db.prepare("UPDATE versions SET data = ? WHERE id = ?").run(JSON.stringify(clean), head);
          this.db.prepare("DELETE FROM refs WHERE from_version_id = ?").run(head);
          this.insertRefs(id, head, clean);
          this.db
            .prepare("UPDATE documents SET slug = ?, updated_at = ? WHERE id = ?")
            .run(slugOf(this.typeDef(row.type), clean), now, id);
        });
        return this.view(p, this.load(id, "head"));
      }
    }
    const versionId = uuidv7();
    this.tx(() => {
      this.insertVersion(
        versionId,
        id,
        clean,
        p,
        now,
        options.autosave ? autosaveMessage : (options.message ?? null),
        head,
      );
      this.db
        .prepare(
          "UPDATE documents SET draft_version_id = ?, status = ?, slug = ?, updated_at = ? WHERE id = ?",
        )
        .run(
          versionId,
          row.published_version_id ? "published_with_changes" : "draft",
          slugOf(this.typeDef(row.type), clean),
          now,
          id,
        );
      this.audit(p, "content.update", id, `Saved ${row.type} draft`);
      // A scheduled publish follows edits by someone who could publish them anyway; anyone else's
      // edit (an agent's, by default) cancels it, so nothing goes live that wasn't approved.
      const scheduled = this.db.prepare("SELECT 1 FROM schedules WHERE document_id = ?").get(id);
      if (scheduled) {
        const publish = `content:publish:${row.type}`;
        // Nor may it go live on an unconfirmed edit, when publishing asks for a passkey.
        const unconfirmed = this.confirmChanges && p.confirmed === false && this.isSensitive(publish);
        if (this.holds(p, publish, row) && !unconfirmed) {
          this.db.prepare("UPDATE schedules SET version_id = ? WHERE document_id = ?").run(versionId, id);
        } else {
          this.db.prepare("DELETE FROM schedules WHERE document_id = ?").run(id);
          this.audit(p, "content.unschedule", id, `Scheduled publish cancelled: ${p.name} changed the draft`, "Scheduled publish cancelled: the draft was changed");
        }
      }
      // Once when it starts waiting, not again for every save while it does.
      if (
        !this.privateTypes.has(row.type) &&
        this.leavesForReview(p, row.type, row) &&
        !this.db.prepare("SELECT 1 FROM schedules WHERE document_id = ?").get(id) &&
        (scheduled || !row.draft_version_id || !this.wroteForReview(row.draft_version_id, row))
      ) {
        this.notify("review.waiting", { id, type: row.type });
        this.tellOfReview(id, row.type, clean);
      }
    });
    return this.view(p, this.load(id, "head"));
  }

  /**
   * The site's own rules stop it (D-112). A plugin can only warn (D-113): with `heed`, a warning is
   * thrown first, so a person can read it and decide. Otherwise it's published and the warning noted.
   */
  publish(p: Principal, id: string, options: { heed?: boolean } = {}): Doc {
    const row = this.row(id);
    this.require(p, `content:publish:${row.type}`, `publish this ${row.type}`, row);
    this.checkWaiting(p, row);
    if (!row.draft_version_id) {
      throw new ContentFlurryError("CF-DOC007", { action: "publish" });
    }
    const def = this.typeDef(row.type);
    const data = this.validate(row.type, this.known(row.type, this.versionData(row.draft_version_id)), "full");
    const now = this.now();
    const dated = def.fields[dateField]?.kind === "datetime" && !data[dateField] ? this.firstLive(row, now) : null;
    if (dated) data[dateField] = dated;
    const path = def.route ? buildPath(def.route, data) : null;
    const said = this.askPlugins(row, data, path);
    const warnings = said.filter((s) => s.reasons.length);
    const title = oneLine(String(data[this.titleOf(row.type)] ?? ""), 80) || "Untitled";
    const unmet = this.unmetIn(row.type, data);
    if (unmet.length || (warnings.length && options.heed)) throw new PublishStopped(id, title, warnings, unmet);
    this.tx(() => {
      if (dated)
        this.db
          .prepare(`UPDATE versions SET data = json_set(data, '$.${dateField}', ?) WHERE id = ?`)
          .run(dated, row.draft_version_id);
      for (const { plugin, failed } of said)
        if (failed) this.checkFailed(plugin, `Its check of “${title}” didn't work, so that was published without it: ${failed}`);
      if (path) {
        const taken = this.db
          .prepare("SELECT document_id FROM routes WHERE path = ? AND locale = ?")
          .get(path, row.locale) as { document_id: string } | undefined;
        if (taken && taken.document_id !== id) throw new ContentFlurryError("CF-DOC004", { path });
        const old = this.db
          .prepare("SELECT path FROM routes WHERE document_id = ?")
          .get(id) as { path: string } | undefined;
        this.db.prepare("DELETE FROM routes WHERE document_id = ?").run(id);
        this.db.prepare("INSERT INTO routes (path, locale, document_id) VALUES (?, ?, ?)").run(path, row.locale, id);
        // A path that becomes live again must not keep redirecting away.
        this.db.prepare("DELETE FROM redirects WHERE from_path = ? AND locale = ?").run(path, row.locale);
        if (old && old.path !== path) {
          this.db
            .prepare(
              `INSERT INTO redirects (from_path, locale, to_path, status, source) VALUES (?, ?, ?, 301, 'auto')
               ON CONFLICT (from_path, locale) DO UPDATE SET to_path = excluded.to_path`,
            )
            .run(old.path, row.locale, path);
          // Earlier redirects pointing at the old path now point at the new one, so there are no chains.
          this.db
            .prepare("UPDATE redirects SET to_path = ? WHERE to_path = ? AND locale = ?")
            .run(path, old.path, row.locale);
        }
      }
      this.db
        .prepare(
          `UPDATE documents SET published_version_id = draft_version_id, draft_version_id = NULL,
           status = 'published', updated_at = ? WHERE id = ?`,
        )
        .run(now, id);
      this.audit(p, "content.publish", id, `Published ${row.type}${path ? ` at ${path}` : ""}${warnings.length ? `. ${saidBy(warnings)}` : ""}`);
      if (warnings.length && p.id === scheduler.id) this.warnedOnSchedule(id, title, saidBy(warnings));
      this.notifyContent(row.published_version_id ? "content.updated" : "content.published", row, path);
    });
    this.emit(row.type, id);
    return this.view(p, this.load(id, "published"));
  }

  /** When something went live: now the first time, and after that the date it had, if it was cleared. */
  private firstLive(row: DocRow, now: string): string {
    if (!row.published_version_id) return now;
    const had = this.versionData(row.published_version_id)[dateField];
    return typeof had === "string" && had ? had : row.created_at;
  }

  /**
   * Publish the current draft at a later time. Later edits by someone who can publish move the
   * schedule to the new draft; anyone else's edit cancels it (see updateDraft), so nothing
   * unreviewed goes live on a timer. Scheduling needs the same permission as publishing.
   */
  schedulePublish(p: Principal, id: string, at: Date): Schedule {
    const row = this.row(id);
    this.require(p, `content:publish:${row.type}`, `publish this ${row.type}`, row);
    this.checkWaiting(p, row);
    if (!row.draft_version_id) throw new ContentFlurryError("CF-DOC007", { action: "schedule" });
    if (Number.isNaN(at.getTime()) || at.getTime() <= this.clock().getTime()) {
      throw new ContentFlurryError("CF-DOC008", { when: Number.isNaN(at.getTime()) ? "That" : at.toISOString() });
    }
    const schedule: Schedule = {
      documentId: id,
      versionId: row.draft_version_id,
      publishAt: at.toISOString(),
      createdBy: p.id,
    };
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO schedules (document_id, version_id, publish_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (document_id) DO UPDATE SET version_id = excluded.version_id,
           publish_at = excluded.publish_at, created_by = excluded.created_by, created_at = excluded.created_at`,
        )
        .run(id, schedule.versionId, schedule.publishAt, p.id, this.now());
      this.audit(p, "content.schedule", id, `Scheduled ${row.type} to publish at ${schedule.publishAt}`);
      this.notifyContent("content.scheduled", row, null, { publishAt: schedule.publishAt });
    });
    return schedule;
  }

  cancelSchedule(p: Principal, id: string): void {
    const row = this.row(id);
    this.require(p, `content:publish:${row.type}`, `publish this ${row.type}`, row);
    this.tx(() => {
      const gone = this.db.prepare("DELETE FROM schedules WHERE document_id = ?").run(id);
      if (gone.changes) this.audit(p, "content.unschedule", id, `Cancelled the scheduled publish of this ${row.type}`);
    });
  }

  /** The scheduled publish of a document, if it has one. */
  scheduleOf(p: Principal, id: string): Schedule | null {
    const row = this.row(id);
    this.require(p, `content:readDrafts:${row.type}`, `see this ${row.type}'s drafts`, row);
    const s = this.db
      .prepare("SELECT version_id, publish_at, created_by FROM schedules WHERE document_id = ?")
      .get(id) as { version_id: string; publish_at: string; created_by: string } | undefined;
    return s ? { documentId: id, versionId: s.version_id, publishAt: s.publish_at, createdBy: s.created_by } : null;
  }

  /**
   * Publish everything that's due. Called by the server on a timer. Returns what happened to each
   * due item; a failure (the draft changed, an address is taken) is audited and dropped, never retried.
   */
  publishDue(): { id: string; published: boolean; reason?: string; error?: unknown }[] {
    const due = this.db
      .prepare("SELECT document_id, version_id, created_by FROM schedules WHERE publish_at <= ? ORDER BY publish_at")
      .all(this.now()) as { document_id: string; version_id: string; created_by: string }[];
    const results: { id: string; published: boolean; reason?: string; error?: unknown }[] = [];
    for (const s of due) {
      this.db.prepare("DELETE FROM schedules WHERE document_id = ?").run(s.document_id);
      const row = this.db
        .prepare("SELECT draft_version_id, deleted_at FROM documents WHERE id = ?")
        .get(s.document_id) as { draft_version_id: string | null; deleted_at: string | null } | undefined;
      const reason = !row || row.deleted_at
        ? "it was deleted"
        : row.draft_version_id !== s.version_id
          ? "the draft changed after it was scheduled"
          : // Pausing is how trouble is stopped, so what they set up waits for a person. Access that
            // simply ended was fine when they scheduled it.
            this.stoppedPerson(s.created_by) === "paused"
            ? "the access of whoever scheduled it is paused"
            : null;
      if (reason) {
        this.audit(scheduler, "content.schedule.skip", s.document_id, `Didn't publish on schedule: ${reason}`);
        results.push({ id: s.document_id, published: false, reason });
        continue;
      }
      try {
        this.publish(scheduler, s.document_id);
        results.push({ id: s.document_id, published: true });
      } catch (err) {
        // The Activity page is for everyone who can see it, so an unexpected error stays in the log.
        const known = isContentFlurryError(err);
        const why = known ? err.message : "something went wrong on the server (see its log)";
        this.audit(scheduler, "content.schedule.skip", s.document_id, `Didn't publish on schedule: ${why}`);
        if (err instanceof PublishStopped)
          this.tellOwner("problem", {
            subject: `“${err.title}” didn't go live on schedule`,
            text: `${err.message} It's kept as a draft.`,
            path: `/admin/edit/${err.id}`,
          });
        results.push({ id: s.document_id, published: false, reason: why, ...(known ? {} : { error: err }) });
      }
    }
    return results;
  }

  /**
   * Choose who can open a page: everyone, or only members. It counts at once, and isn't part of a
   * version, so neither an old version nor a waiting draft can change it. Only people decide this:
   * an agent, a key or a plugin could otherwise put a private page in front of everyone.
   */
  setAudience(p: Principal, id: string, audience: Audience): Doc {
    const row = this.row(id);
    const live = row.published_version_id !== null;
    this.require(p, `content:${live ? "publish" : "write"}:${row.type}`, `choose who can open this ${row.type}`, row);
    if (p.kind !== "user") throw new ContentFlurryError("CF-MEM009", { reason: "only people can choose who can open a page" });
    if (!this.typeDef(row.type).route) throw new ContentFlurryError("CF-MEM009", { reason: `a ${row.type} has no page of its own to open` });
    if (row.audience === audience) return this.view(p, this.load(id, "head"));
    const path = this.livePath(id);
    const changed = { ...row, audience };
    this.tx(() => {
      // Told before and after, so for outside tools it leaves the site or appears on it.
      if (live) this.notifyContent("content.unpublished", row, path);
      this.db.prepare("UPDATE documents SET audience = ?, updated_at = ? WHERE id = ?").run(audience, this.now(), id);
      this.audit(p, "content.audience", id, audience === "members" ? `Let only members open this ${row.type}` : `Let everyone open this ${row.type}`);
      if (live) this.notifyContent("content.published", changed, path);
      // Pages open to everyone aren't found by the name of one that isn't.
      this.renameLinked(id);
    });
    if (live) this.emit(row.type, id);
    return this.view(p, this.load(id, "head"));
  }

  unpublish(p: Principal, id: string): Doc {
    const row = this.row(id);
    this.require(p, `content:publish:${row.type}`, `unpublish this ${row.type}`, row);
    const path = this.livePath(id);
    this.tx(() => {
      this.db.prepare("DELETE FROM routes WHERE document_id = ?").run(id);
      // Keep the last published version as a draft so nothing is lost.
      this.db
        .prepare(
          `UPDATE documents SET draft_version_id = COALESCE(draft_version_id, published_version_id),
           published_version_id = NULL, status = 'archived', updated_at = ? WHERE id = ?`,
        )
        .run(this.now(), id);
      this.audit(p, "content.unpublish", id, `Unpublished ${row.type}`);
      if (row.published_version_id) this.notifyContent("content.unpublished", row, path);
    });
    this.emit(row.type, id);
    return this.view(p, this.load(id, "head"));
  }

  discardDraft(p: Principal, id: string): Doc {
    const row = this.row(id);
    this.require(p, `content:write:${row.type}`, `discard changes to this ${row.type}`, row);
    if (!row.draft_version_id || !row.published_version_id) {
      throw new ContentFlurryError("CF-DOC007", { action: "discard" });
    }
    if (!this.holdsPlain(p, `content:write:${row.type}`, row))
      this.checkEdit(p, row, this.versionData(row.draft_version_id), this.versionData(row.published_version_id));
    this.tx(() => {
      this.db
        .prepare("UPDATE documents SET draft_version_id = NULL, status = 'published', updated_at = ? WHERE id = ?")
        .run(this.now(), id);
      this.db.prepare("DELETE FROM schedules WHERE document_id = ?").run(id);
      this.audit(p, "content.discard", id, `Discarded ${row.type} changes`);
    });
    return this.view(p, this.load(id, "published"));
  }

  /** One-click rollback: any earlier version becomes the new draft. Publish to make it live. */
  restoreVersion(p: Principal, id: string, versionId: string): Doc {
    const row = this.row(id);
    this.require(p, `content:write:${row.type}`, `restore this ${row.type}`, row);
    const head = row.draft_version_id ?? row.published_version_id;
    let data = this.versionData(versionId, id);
    if (!this.holdsPlain(p, `content:write:${row.type}`, row)) {
      // Only what differs counts, or a field they can't change would always stop them.
      const changed = new Set(this.changed(row.type, head ? this.versionData(head) : {}, data));
      data = Object.fromEntries(Object.entries(data).filter(([k]) => changed.has(k)));
    }
    return this.updateDraft(p, id, data, {
      baseVersionId: head as string,
      message: `Restored version from ${this.versionCreatedAt(versionId)}`,
    });
  }

  trash(p: Principal, id: string): void {
    const row = this.row(id);
    this.require(p, `content:delete:${row.type}`, `move this ${row.type} to the trash`, row);
    const users = this.whereUsed(id);
    if (users.length) throw new ContentFlurryError("CF-DOC006", { count: users.length });
    const path = this.livePath(id);
    this.tx(() => {
      this.db.prepare("DELETE FROM routes WHERE document_id = ?").run(id);
      this.db.prepare("DELETE FROM schedules WHERE document_id = ?").run(id);
      this.db.prepare("UPDATE documents SET deleted_at = ? WHERE id = ?").run(this.now(), id);
      this.audit(p, "content.trash", id, `Moved ${row.type} to the trash`);
      this.notifyContent("content.trashed", row, path);
    });
    if (row.published_version_id) this.emit(row.type, id);
  }

  /** What's in the trash that `p` could have put there, last deleted first. */
  trashed(p: Principal): TrashedItem[] {
    return Object.keys(this.types)
      .flatMap((type) => {
        const scope = this.draftScope(p, type);
        if (!scope) return [];
        const rows = this.db
          .prepare(
            `SELECT d.*, v.data FROM documents d JOIN versions v ON v.id = COALESCE(d.draft_version_id, d.published_version_id)
             WHERE d.type = ? AND d.deleted_at IS NOT NULL AND ${scope.sql}`,
          )
          .all(type, ...scope.params) as unknown as (DocRow & { deleted_at: string; data: string })[];
        return rows
          .filter((row) => this.holds(p, `content:delete:${type}`, row))
          .map((row) => {
            const data = JSON.parse(row.data) as Data;
            return {
              id: row.id,
              type,
              title: textOf(data[this.titleOf(type)] ?? data.name),
              wasLive: row.published_version_id !== null,
              deletedAt: row.deleted_at,
              goesAt: new Date(Date.parse(row.deleted_at) + trashDays * 86_400_000).toISOString(),
            };
          });
      })
      .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt) || b.id.localeCompare(a.id));
  }

  private trashedRow(p: Principal, id: string, action: string): DocRow {
    const row = this.db.prepare("SELECT * FROM documents WHERE id = ? AND deleted_at IS NOT NULL").get(id) as DocRow | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC010");
    this.require(p, `content:delete:${row.type}`, `${action} this ${row.type}`, row);
    return row;
  }

  /**
   * Take something out of the trash. It comes back as a draft, even if it was live: putting a page
   * in front of visitors is always its own step. If its address was taken meanwhile, it gets the next free one.
   */
  untrash(p: Principal, id: string): { type: string; slug: string | null; moved: boolean } {
    const row = this.trashedRow(p, id, "bring back");
    const def = this.typeDef(row.type);
    if (def.kind === "singleton" && this.db.prepare("SELECT 1 FROM documents WHERE type = ? AND locale = ? AND deleted_at IS NULL").get(row.type, row.locale))
      throw new ContentFlurryError("CF-DOC011", { type: row.type });
    const head = (row.draft_version_id ?? row.published_version_id) as string;
    const taken = this.db.prepare("SELECT 1 FROM documents WHERE type = ? AND locale = ? AND slug = ? AND deleted_at IS NULL");
    let slug = row.slug;
    for (let n = 2; slug && taken.get(row.type, row.locale, slug); n++) slug = `${row.slug}-${n}`;
    const moved = slug !== row.slug;
    const now = this.now();
    this.tx(() => {
      const versionId = moved ? uuidv7() : head;
      this.db
        .prepare(
          `UPDATE documents SET deleted_at = NULL, slug = ?, draft_version_id = ?, published_version_id = NULL,
           status = 'draft', updated_at = ? WHERE id = ?`,
        )
        .run(slug, versionId, now, id);
      if (moved) this.insertVersion(versionId, id, { ...this.versionData(head), slug }, p, now, "Brought back with a new address", head);
      this.audit(p, "content.untrash", id, `Took ${row.type} out of the trash`);
    });
    return { type: row.type, slug, moved };
  }

  /**
   * Delete something in the trash for good: every version of it. Only people can, and it asks for a
   * passkey, because it can't be taken back.
   */
  purge(p: Principal, ids: readonly string[]): void {
    const rows = ids.map((id) => this.trashedRow(p, id, "delete forever"));
    const [first] = rows;
    if (!first) return;
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", { principal: p.name, action: "delete things forever", permission: "a person's own sign-in" });
    this.confirmed(p, "delete this forever");
    this.purgeRows(p, rows);
  }

  /** Delete what has been in the trash for `trashDays`. Returns how many went. */
  pruneTrash(): number {
    const cutoff = new Date(Date.parse(this.now()) - trashDays * 86_400_000).toISOString();
    const rows = this.db.prepare("SELECT * FROM documents WHERE deleted_at < ?").all(cutoff) as unknown as DocRow[];
    if (rows.length) this.purgeRows(trashJob, rows);
    const old = (this.db.prepare("SELECT id FROM media WHERE deleted_at < ?").all(cutoff) as { id: string }[]).map((r) => r.id);
    // A page that came back from the trash, or an earlier version of one, can show it again.
    const used = new Set(old.filter((id) => this.itemsShowing(id).length));
    for (const id of used) this.takeOutOfTrash(trashJob, id);
    const done = old.filter((id) => !used.has(id)).map((id) => this.mediaById(id));
    if (done.length) this.purgeImages(trashJob, done);
    return rows.length + done.length;
  }

  private purgeRows(p: Principal, rows: readonly DocRow[]): void {
    // Freed pages are overwritten, so deleted text can't be read back out of the database file.
    this.db.exec("PRAGMA secure_delete = ON");
    try {
      this.tx(() => {
        purgeDocuments(this.db, rows.map((row) => row.id));
        for (const row of rows) this.audit(p, "content.purge", row.id, `Deleted ${row.type} from the trash forever`);
      });
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      this.db.exec("PRAGMA secure_delete = OFF");
    }
  }

  // ---------- media ----------

  /** Store an image. The same bytes added twice give the same media item. */
  addMedia(p: Principal, input: NewMedia): Media {
    this.require(p, "media:write", "add images");
    const filename = safeFilename(input.filename);
    if (input.bytes.byteLength > maxMediaBytes) {
      throw new ContentFlurryError("CF-MED002", {
        filename,
        size: (input.bytes.byteLength / 1024 / 1024).toFixed(1),
        max: String(maxMediaBytes / 1024 / 1024),
      });
    }
    const mime = sniffImage(input.bytes);
    if (!mime) throw new ContentFlurryError("CF-MED001", { filename });
    // Where a photo was taken never reaches the site: it's removed before the file is stored.
    const bytes = stripLocation(input.bytes, mime);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const existing = this.db.prepare("SELECT id FROM media WHERE hash = ?").get(hash) as { id: string } | undefined;
    if (existing) {
      // Adding a picture that's in the trash is a way of asking for it back.
      if (this.mediaById(existing.id).deletedAt) this.takeOutOfTrash(p, existing.id);
      return this.mediaById(existing.id);
    }
    if (!this.mediaDir) throw new Error("This site has no media folder configured.");
    const id = uuidv7();
    const name = withExtension(filename, mime);
    const dir = join(this.mediaDir, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), bytes, { flag: "wx" });
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO media (id, filename, mime, size, width, height, alt, hash, created_by, created_at, location_checked, open)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)`,
        )
        .run(
          id,
          name,
          mime,
          bytes.byteLength,
          input.width ?? null,
          input.height ?? null,
          input.alt ?? "",
          hash,
          p.id,
          this.now(),
        );
      this.audit(p, "media.add", id, `Added image ${name}`);
      this.notify("media.added", { id });
    });
    return this.mediaById(id);
  }

  media(p: Principal, id: string): Media {
    this.require(p, "media:read", "see images");
    const m = this.mediaById(id);
    // The same answer as for one that doesn't exist, so a key can't find out what's being prepared.
    if (this.seesLiveImagesOnly(p) && !this.mediaIsPublic(id)) throw new ContentFlurryError("CF-DOC001", { what: "image", id });
    return this.mediaFor(p, m);
  }

  /** A folder's name can say what's being prepared, so a key that sees only what's live doesn't get it. */
  private mediaFor(p: Principal, m: Media): Media {
    return this.seesLiveImagesOnly(p) ? { ...m, folder: "" } : m;
  }

  /** A key that may not see any drafts doesn't see pictures that only drafts use either. */
  private seesLiveImagesOnly(p: Principal): boolean {
    return (
      p.id.startsWith(keyIdPrefix) &&
      !this.holds(p, "media:write") &&
      !this.roleTypes().some((type) => this.draftScope(p, type))
    );
  }

  /**
   * Images, newest first: by file name, alt text or caption, or only those missing alt text. `after`
   * is the id of the last one seen; `total` counts them all.
   */
  listMedia(
    p: Principal,
    options: {
      search?: string;
      missingAlt?: boolean;
      /** Only ones in this folder, or with "" the ones in none. */
      folder?: string;
      /** Only ones that no page, live or draft, shows. */
      unused?: boolean;
      limit?: number;
      after?: string;
    } = {},
  ): { items: Media[]; total: number } {
    this.require(p, "media:read", "see images");
    const where: string[] = ["deleted_at IS NULL"];
    const args: string[] = [];
    const search = options.search?.trim();
    if (search) {
      const like = `%${search.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
      where.push("(filename LIKE ? ESCAPE '\\' OR alt LIKE ? ESCAPE '\\' OR caption LIKE ? ESCAPE '\\')");
      args.push(like, like, like);
    }
    if (options.missingAlt) where.push("trim(alt) = ''");
    if (options.folder !== undefined && !this.seesLiveImagesOnly(p)) {
      where.push("folder = ?");
      args.push(options.folder);
    }
    if (options.unused) {
      where.push("id NOT IN (SELECT value FROM json_each(?))");
      args.push(JSON.stringify([...this.shownMediaIds()]));
    }
    if (this.seesLiveImagesOnly(p)) {
      where.push("(open = 1 OR id IN (SELECT value FROM json_each(?)))");
      args.push(JSON.stringify([...this.liveMediaIds().everyone]));
    }
    const sql = where.length ? ` WHERE ${where.join(" AND ")}` : "";
    const limit = Math.min(Math.max(options.limit ?? 60, 1), 1000);
    const total = (this.db.prepare(`SELECT count(*) AS n FROM media${sql}`).get(...args) as { n: number }).n;
    // Ids are made in order of time, so the next ones are those before the last one seen.
    const older = options.after ? " AND id < ?" : "";
    const ids = this.db
      .prepare(`SELECT id FROM media${sql}${older} ORDER BY ${older ? "" : "created_at DESC, "}id DESC LIMIT ?`)
      .all(...args, ...(options.after ? [options.after] : []), limit) as { id: string }[];
    return { items: ids.map((r) => this.mediaFor(p, this.mediaById(r.id))), total };
  }

  /** The folders images are in, by name, with how many each has. "" is for the ones in none. */
  mediaFolders(p: Principal): { name: string; count: number }[] {
    this.require(p, "media:read", "see images");
    if (this.seesLiveImagesOnly(p)) return [];
    const rows = this.db.prepare("SELECT folder AS name, count(*) AS count FROM media WHERE deleted_at IS NULL GROUP BY folder").all() as {
      name: string;
      count: number;
    }[];
    return rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  }

  /**
   * Put images in a folder, which is made by putting the first one in it, or with "" in none. Only
   * people who work on the site see folders, so no page changes. Gives the folder's name as it's kept.
   */
  moveMedia(p: Principal, ids: readonly string[], to: string): string {
    this.require(p, "media:write", "put images in folders");
    const moving = ids.map((id) => this.media(p, id)).filter((m) => !m.deletedAt);
    const folder = this.folderName(to);
    const set = this.db.prepare("UPDATE media SET folder = ? WHERE id = ?");
    this.tx(() => {
      const moved = moving.filter((m) => m.folder !== folder);
      for (const m of moved) set.run(folder, m.id);
      const what = moved.length === 1 ? moved[0]?.filename : `${moved.length} images`;
      if (moved.length)
        this.audit(p, "media.move", moved[0]?.id ?? "", folder ? `Put ${what} in the folder ${folder}` : `Took ${what} out of their folder`);
    });
    return folder;
  }

  /** Give a folder another name. If there's one with that name already, they become one folder. */
  renameMediaFolder(p: Principal, from: string, to: string): string {
    this.require(p, "media:write", "rename a folder");
    const folder = this.folderName(to, from);
    if (!from || !folder) throw new ContentFlurryError("CF-MED009");
    this.tx(() => {
      const { changes } = this.db.prepare("UPDATE media SET folder = ? WHERE folder = ?").run(folder, from);
      if (changes) this.audit(p, "media.folder", folder, `Renamed the folder ${from} to ${folder}`);
    });
    return folder;
  }

  /** Tidied, and written like the folder that's there already, so "food" and "Food" are one. */
  private folderName(name: string, except?: string): string {
    const tidy = name.replace(/\s+/g, " ").trim().slice(0, 60).trim();
    const same = (this.db.prepare("SELECT DISTINCT folder FROM media").all() as { folder: string }[]).find(
      (r) => r.folder !== except && r.folder.toLocaleLowerCase() === tidy.toLocaleLowerCase(),
    );
    return same?.folder ?? tidy;
  }

  /** Images that a page names, live or draft, whoever may open it. */
  private shownMediaIds(): Set<string> {
    const ids = new Set<string>();
    const rows = this.db
      .prepare(
        `SELECT v.data FROM documents d JOIN versions v ON v.id IN (d.draft_version_id, d.published_version_id)
         WHERE d.deleted_at IS NULL`,
      )
      .iterate() as Iterable<{ data: string }>;
    for (const { data } of rows) for (const [id] of data.matchAll(anyId)) ids.add(id);
    return ids;
  }

  /**
   * Change an image's alt text, caption or the part that stays in view, or who can open it. Posts that already show it keep the
   * text they stored.
   */
  updateMedia(p: Principal, id: string, changes: { alt?: string; caption?: string; focus?: { x: number; y: number }; open?: boolean }): Media {
    this.require(p, "media:write", "change images");
    const m = this.media(p, id);
    // A live page shows the new words at once, so an agent needs what it needs to publish that page.
    if (p.kind === "agent")
      for (const item of this.itemsShowing(id)) {
        const row = this.row(item);
        if (!row.published_version_id || !namesImage(this.versionData(row.published_version_id), id)) continue;
        if (!this.holds(p, `content:publish:${row.type}`, row)) throw new ContentFlurryError("CF-MED006", { filename: m.filename });
      }
    const alt = (changes.alt ?? m.alt).trim().slice(0, 500);
    const caption = (changes.caption ?? m.caption).trim().slice(0, 1000);
    // In steps of ten, since a page can only name a position its styles have a rule for.
    const step = (n: number) => {
      if (!(n >= 0 && n <= 100)) throw new ContentFlurryError("CF-MED008");
      return Math.round(n / 10) * 10;
    };
    const focus = changes.focus ? { x: step(changes.focus.x), y: step(changes.focus.y) } : m.focus;
    const moved = focus.x !== m.focus.x || focus.y !== m.focus.y;
    this.tx(() => {
      this.db
        .prepare("UPDATE media SET alt = ?, caption = ?, focus_x = ?, focus_y = ? WHERE id = ?")
        .run(alt, caption, focus.x, focus.y, id);
      if (moved) this.audit(p, "media.focus", id, `Changed which part of ${m.filename} stays in view`);
      if (!moved || alt !== m.alt || caption !== m.caption)
        this.audit(p, "media.update", id, `Changed the description of ${m.filename}`);
      if (changes.open !== undefined && changes.open !== m.open) {
        // Opening an image to everyone is publishing it.
        this.require(p, "content:publish:*", "choose who can open an image");
        this.db.prepare("UPDATE media SET open = ? WHERE id = ?").run(Number(changes.open), id);
        this.audit(p, "media.open", id, changes.open ? `Let anyone with the address open ${m.filename}` : `Kept ${m.filename} private until a live page uses it`);
      }
    });
    // Covers show the image's own alt text.
    this.emitTags([`media:${id}`]);
    return this.mediaById(id);
  }

  /**
   * Documents whose draft or live version shows this image. Ones `p` can't open are still counted,
   * without their title, so "not used" stays true.
   */
  mediaUsage(p: Principal, id: string): { id: string; type: string; title: string; live: boolean; opens: boolean }[] {
    this.require(p, "media:read", "see images");
    const m = this.mediaById(id);
    return this.itemsShowing(m.id).map((item) => {
      const row = this.row(item);
      const opens = this.holds(p, `content:readDrafts:${row.type}`, row);
      const data = this.versionData((row.draft_version_id ?? row.published_version_id) as string);
      return {
        id: row.id,
        type: row.type,
        title: opens ? textOf(data[this.titleOf(row.type)] ?? data.title ?? data.name) || "(untitled)" : `A ${row.type} you can't open`,
        live: Boolean(row.published_version_id && namesImage(this.versionData(row.published_version_id), m.id)),
        opens,
      };
    });
  }

  /**
   * Whether a visitor may open an image: a live page uses it, an address that's already public
   * leads to it, or someone chose to open it. Anything else is only for people who can see images.
   */
  mediaIsPublic(id: string): boolean {
    const row = this.db.prepare("SELECT open, deleted_at FROM media WHERE id = ?").get(id) as
      | { open: number | null; deleted_at: string | null }
      | undefined;
    // In the trash, its address stops working, unless a page that came back shows it.
    return Boolean(row && ((row.open !== 0 && !row.deleted_at) || this.liveMediaIds().everyone.has(id)));
  }

  /** Whether a signed-in member may open an image because a page for members uses it. */
  mediaIsForMembers(id: string): boolean {
    return this.liveMediaIds().members.has(id);
  }

  /**
   * Ids named in anything live, kept until something is published, unpublished or redirected. The
   * database's own counter notices another program, such as Claude's connection, changing it.
   */
  private liveMediaIds(): { everyone: Set<string>; members: Set<string> } {
    const version = this.dataVersion();
    if (this.liveMedia?.version !== version) this.liveMedia = { version, everyone: this.idsIn("live"), members: this.idsIn("members") };
    return this.liveMedia;
  }

  /** Ids named in pages open to everyone ("live"), in pages for members, or in drafts. */
  private idsIn(which: "live" | "members" | "draft"): Set<string> {
    const version = which === "draft" ? "draft_version_id" : "published_version_id";
    const audience = which === "draft" ? "" : ` AND d.audience = '${which === "live" ? "everyone" : "members"}'`;
    const ids = new Set<string>();
    const add = (text: string) => {
      for (const [id] of text.matchAll(anyId)) ids.add(id);
    };
    const rows = this.db
      .prepare(`SELECT d.type, v.data FROM documents d JOIN versions v ON v.id = d.${version} WHERE d.deleted_at IS NULL${audience}`)
      .iterate() as Iterable<{ type: string; data: string }>;
    for (const row of rows) if (!this.privateTypes.has(row.type)) add(row.data);
    if (which === "live") {
      const trashed = this.db.prepare("SELECT 1 FROM media WHERE id = ? AND deleted_at IS NOT NULL");
      for (const { to_path } of this.db.prepare("SELECT to_path FROM redirects WHERE to_path LIKE '/media/%'").all() as { to_path: string }[])
        if (!trashed.get(to_path.split("/")[2] ?? "")) add(to_path);
    }
    return ids;
  }

  /**
   * Settle images stored before they could be private. Ones that only a draft uses become private.
   * Ones nothing uses stay open, because a theme, an email or another site may link to them.
   */
  private settleOldMedia(): void {
    const rows = this.db.prepare("SELECT id FROM media WHERE open IS NULL").all() as { id: string }[];
    if (!rows.length) return;
    const used = new Set([...this.idsIn("live"), ...this.idsIn("members"), ...this.idsIn("draft")]);
    const set = this.db.prepare("UPDATE media SET open = ? WHERE id = ?");
    this.tx(() => {
      for (const { id } of rows) set.run(used.has(id) ? 0 : 1, id);
    });
  }

  /**
   * Whether a preview link made by someone still works: they can open the draft now, and see every
   * field a preview shows. A link carries its maker's access, so it ends when theirs does.
   */
  mayPreview(by: string, id: string): boolean {
    const [makerId = "", forId] = by.split("+");
    const maker = this.db
      .prepare("SELECT kind FROM principals WHERE id = ? AND removed_at IS NULL")
      .get(makerId) as { kind: Principal["kind"] } | undefined;
    const item = this.db.prepare("SELECT 1 FROM documents WHERE id = ? AND deleted_at IS NULL").get(id);
    if (!maker || !item) return false;
    const p = this.principal({ id: makerId, kind: maker.kind, name: "", ...(forId ? { for: { id: forId } } : {}) });
    return this.may(p, "readDrafts", { id }) && this.fieldAccess(p, { id }).read === "all";
  }

  /** Who a preview link is made by. One an agent makes for someone stops working when either loses access. */
  previewMaker(p: Principal): string {
    return p.for ? `${p.id}+${p.for.id}` : p.id;
  }

  /** Whether `p` may delete an image: their own, or anyone's if they may delete all content. Never an agent. */
  mayDeleteMedia(p: Principal, id: string): boolean {
    const row = this.db.prepare("SELECT created_by FROM media WHERE id = ?").get(id) as { created_by: string } | undefined;
    return Boolean(
      row && p.kind === "user" && this.holds(p, "media:write") && (row.created_by === p.id || this.holds(p, "content:delete:*")),
    );
  }

  private mediaToDelete(p: Principal, id: string, action: string, inTrash: boolean): Media {
    this.require(p, "media:write", action);
    const m = this.mediaById(id);
    if (!this.mayDeleteMedia(p, id))
      throw new ContentFlurryError("CF-AUTH001", { principal: p.name, action, permission: "to have added it, or to delete all content" });
    if (Boolean(m.deletedAt) !== inTrash) throw new ContentFlurryError(inTrash ? "CF-DOC010" : "CF-DOC001", { what: "image", id });
    return m;
  }

  /** Items whose draft or live version names an image, whoever may open them. */
  private itemsShowing(id: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT d.id FROM documents d JOIN versions v ON v.id IN (d.draft_version_id, d.published_version_id)
         WHERE d.deleted_at IS NULL AND instr(v.data, ?) > 0`,
      )
      .all(id) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /**
   * Put another image in this one's place everywhere, or take it out everywhere (`to` null): in
   * what's live and in drafts. A live page changes straight away, and changes someone hasn't
   * published stay unpublished. Each item is changed with the person's own permissions, so ones
   * they can't change are left and listed, and each keeps its earlier version in its history.
   */
  swapMedia(p: Principal, id: string, to: string | null): ImageSwap {
    const action = to ? "replace an image everywhere" : "remove an image everywhere";
    this.require(p, "media:write", action);
    // Like deleting, this reaches many pages at once, so an agent proposes it to a person instead.
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", { principal: p.name, action, permission: "a person's own sign-in" });
    const from = this.mediaById(id);
    const next = to ? this.mediaById(to) : null;
    if (next && (next.id === from.id || next.deletedAt)) throw new ContentFlurryError("CF-MED004");
    const items = this.itemsShowing(id).map((item) => this.row(item));
    const live = items.filter((row) => row.published_version_id && namesImage(this.versionData(row.published_version_id), id));
    const isScheduled = this.db.prepare("SELECT 1 FROM schedules WHERE document_id = ?");
    const scheduled = items.filter((row) => isScheduled.get(row.id));
    // Asked before the first one changes, so it never stops halfway for a passkey.
    this.confirmBefore(p, [...live, ...scheduled].map((row) => `content:publish:${row.type}` as Permission), action);

    const result: ImageSwap = { changed: 0, live: 0, left: [] };
    const message = next ? `Replaced the image ${from.filename}` : `Removed the image ${from.filename}`;
    for (const row of items) {
      const seen = this.holds(p, `content:readDrafts:${row.type}`, row);
      const head = this.versionData((row.draft_version_id ?? row.published_version_id) as string);
      const leave = (why: string) =>
        result.left.push({
          id: seen ? row.id : null,
          title: seen ? textOf(head[this.titleOf(row.type)] ?? head.title ?? head.name) || "(untitled)" : `A ${row.type} you can't open`,
          why,
        });
      const isLive = live.includes(row);
      if (!this.may(p, "write", { id: row.id })) leave("Your role can't change it.");
      else if (isLive && !this.may(p, "publish", { id: row.id }))
        leave("It's live, and you can't publish it, or someone's changes to it are waiting for review.");
      // Their change would cancel the schedule.
      else if (scheduled.includes(row) && !this.holds(p, `content:publish:${row.type}`, row))
        leave("It's scheduled to publish, and you can't publish it.");
      else {
        try {
          if (isLive) this.swapLive(p, row, head, from, next, message);
          else this.rewrite(p, row.id, this.withoutImage(head, from, next), message);
          result.changed++;
          if (isLive) result.live++;
        } catch (err) {
          if (!(err instanceof ContentFlurryError)) throw err;
          leave(`${err.message} ${err.fix}`);
        }
      }
    }
    // Old addresses that led to the picture, such as ones from WordPress, lead to the new one.
    if (next && !result.left.length && this.holds(p, "redirects:write"))
      this.db.prepare("UPDATE redirects SET to_path = ? WHERE to_path LIKE ?").run(next.url, `/media/${from.id}/%`);
    this.tx(() =>
      this.audit(p, next ? "media.replace" : "media.remove", id, `${message}${next ? ` with ${next.filename}` : ""} in ${result.changed} of ${items.length} places`),
    );
    this.liveMedia = null;
    return result;
  }

  private withoutImage(data: Data, from: Media, to: Media | null): Data {
    const next = swapImage(data, from, to);
    if (namesImage(next, from.id)) throw new ContentFlurryError("CF-MED005");
    return next;
  }

  /** Save `data` as the draft, sending only what differs, so a limited role is asked only about that. */
  private rewrite(p: Principal, id: string, data: Data, message: string): void {
    const row = this.row(id);
    const head = (row.draft_version_id ?? row.published_version_id) as string;
    const now = this.versionData(head);
    const patch: Data = {};
    for (const key of Object.keys(this.typeDef(row.type).fields))
      if (JSON.stringify(now[key]) !== JSON.stringify(data[key])) patch[key] = data[key] ?? null;
    this.updateDraft(p, id, patch, { baseVersionId: head, message });
  }

  /** Change what's live without publishing a draft that's waiting beside it. */
  private swapLive(p: Principal, row: DocRow, draft: Data, from: Media, to: Media | null, message: string): void {
    const waiting = Boolean(row.draft_version_id);
    const live = this.withoutImage(this.versionData(row.published_version_id as string), from, to);
    const later = waiting ? this.withoutImage(draft, from, to) : null;
    // Found out before anything is saved, such as a kind of page that has to have a picture.
    this.validate(row.type, this.known(row.type, live), "full");
    this.rewrite(p, row.id, live, message);
    try {
      this.publish(p, row.id);
    } catch (err) {
      if (waiting) this.rewrite(p, row.id, draft, "Put back");
      else this.discardDraft(p, row.id);
      throw err;
    }
    if (later) this.rewrite(p, row.id, later, message);
  }

  /** Move an image nothing uses to the trash. Its address stops working, and it can be brought back. */
  trashMedia(p: Principal, id: string): void {
    const m = this.mediaToDelete(p, id, "delete this image", false);
    const uses = this.itemsShowing(id).length;
    if (uses) throw new ContentFlurryError("CF-MED003", { filename: m.filename, count: uses });
    this.tx(() => {
      this.db.prepare("UPDATE media SET deleted_at = ? WHERE id = ?").run(this.now(), id);
      this.audit(p, "media.trash", id, `Moved the image ${m.filename} to the trash`);
    });
    this.liveMedia = null;
  }

  /** Images in the trash that `p` could have put there, last deleted first. */
  trashedMedia(p: Principal): Media[] {
    if (!this.holds(p, "media:write")) return [];
    const rows = this.db.prepare("SELECT id FROM media WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id DESC").all() as { id: string }[];
    return rows.filter((r) => this.mayDeleteMedia(p, r.id)).map((r) => this.mediaById(r.id));
  }

  untrashMedia(p: Principal, id: string): void {
    this.mediaToDelete(p, id, "bring back this image", true);
    this.takeOutOfTrash(p, id);
  }

  private takeOutOfTrash(p: Principal, id: string): void {
    this.tx(() => {
      this.db.prepare("UPDATE media SET deleted_at = NULL WHERE id = ?").run(id);
      this.audit(p, "media.untrash", id, "Took an image out of the trash");
    });
    this.liveMedia = null;
  }

  /** Delete images in the trash for good. Like pages, only people can, and it asks for a passkey. */
  purgeMedia(p: Principal, ids: readonly string[]): void {
    const images = ids.map((id) => this.mediaToDelete(p, id, "delete this image forever", true));
    if (!images.length) return;
    this.confirmed(p, "delete this forever");
    for (const m of images) {
      const uses = this.itemsShowing(m.id).length;
      if (uses) throw new ContentFlurryError("CF-MED003", { filename: m.filename, count: uses });
    }
    this.purgeImages(p, images);
  }

  private purgeImages(p: Principal, images: readonly Media[]): void {
    this.tx(() => {
      for (const m of images) {
        this.db.prepare("DELETE FROM media WHERE id = ?").run(m.id);
        // So a second import from the old site fetches it again instead of looking for this one.
        this.db.prepare("DELETE FROM imports WHERE local_id = ?").run(m.id);
        this.audit(p, "media.purge", m.id, "Deleted an image from the trash forever");
      }
    });
    this.removeImageFiles(images.map((m) => m.id));
  }

  /** The stored file behind a media item, for serving it. */
  mediaFile(p: Principal, id: string): { path: string; mime: string; filename: string } {
    const m = this.media(p, id);
    if (!this.mediaDir) throw new ContentFlurryError("CF-DOC001", { what: "image", id });
    return { path: join(this.mediaDir, m.id, m.filename), mime: m.mime, filename: m.filename };
  }

  /** A resized copy's file, or null when this image has no copy at that width. */
  mediaSizeFile(p: Principal, id: string, width: number): string | null {
    const m = this.media(p, id);
    if (!this.mediaDir || !m.widths.includes(width)) return null;
    return join(this.mediaDir, m.id, sizedName(width));
  }

  /** Images whose resized copies haven't been tried yet, oldest first. */
  /**
   * Removes location metadata from images stored before uploads did it, once per image.
   * Returns how many files changed.
   */
  stripStoredLocations(p: Principal): number {
    this.require(p, "media:write", "remove photo locations");
    if (!this.mediaDir) return 0;
    const rows = this.db
      .prepare("SELECT id, filename, mime FROM media WHERE location_checked = 0")
      .all() as { id: string; filename: string; mime: string }[];
    let changed = 0;
    for (const row of rows) {
      const file = join(this.mediaDir, row.id, row.filename);
      if (existsSync(file)) {
        const before = new Uint8Array(readFileSync(file));
        const after = stripLocation(before, row.mime);
        if (after !== before && Buffer.compare(after, before) !== 0) {
          writeFileSync(file, after);
          this.db
            .prepare("UPDATE media SET size = ?, hash = ? WHERE id = ?")
            .run(after.byteLength, createHash("sha256").update(after).digest("hex"), row.id);
          changed++;
        }
      }
      this.db.prepare("UPDATE media SET location_checked = 1 WHERE id = ?").run(row.id);
    }
    if (changed) this.audit(p, "media.strip-location", "media", `Removed location data from ${changed} images`);
    return changed;
  }

  mediaWithoutSizes(p: Principal, limit = 50): Media[] {
    this.require(p, "media:write", "make resized copies of images");
    const rows = this.db
      .prepare("SELECT id FROM media WHERE variants IS NULL ORDER BY created_at LIMIT ?")
      .all(limit) as { id: string }[];
    return rows.map((r) => this.mediaById(r.id));
  }

  /**
   * Stores the resized copies of an image (an empty list records that none could be made, so it
   * isn't tried again), and fills in its size when the upload didn't know it.
   */
  setMediaSizes(
    p: Principal,
    id: string,
    input: { width: number; height: number; sizes: { width: number; bytes: Uint8Array }[] },
  ): Media {
    this.require(p, "media:write", "make resized copies of images");
    const m = this.mediaById(id);
    if (!this.mediaDir) throw new Error("This site has no media folder configured.");
    const widths: number[] = [];
    for (const size of input.sizes) {
      if (!Number.isInteger(size.width) || size.width <= 0) continue;
      writeFileSync(join(this.mediaDir, m.id, sizedName(size.width)), size.bytes);
      widths.push(size.width);
    }
    this.db
      .prepare(
        "UPDATE media SET variants = ?, width = COALESCE(width, ?), height = COALESCE(height, ?) WHERE id = ?",
      )
      .run(JSON.stringify(widths), input.width || null, input.height || null, id);
    return this.mediaById(id);
  }

  // ---------- addresses ----------

  /** Where each kind of page lives, e.g. posts under `blog`. Pages themselves are always at the top. */
  addresses(p: Principal): { type: string; prefix: string; chosen: boolean }[] {
    this.require(p, "redirects:write", "see where each kind of page lives");
    const chosen = this.chosenPrefixes();
    return [...this.usualPrefixes].map(([type, usual]) => ({
      type,
      prefix: chosen.get(type) ?? usual,
      chosen: chosen.has(type),
    }));
  }

  /**
   * Change where kinds of pages live, e.g. posts from `blog` to `articles`. Live pages move at once
   * and their old addresses redirect. An empty prefix puts them at the top, like pages.
   */
  setAddresses(p: Principal, prefixes: Record<string, string>): { moved: number } {
    this.require(p, "redirects:write", "change where pages live");
    this.require(p, "content:publish:site", "change the site's settings");
    const changes: { type: string; prefix: string }[] = [];
    for (const { type, prefix: now } of this.addresses(p)) {
      if (prefixes[type] === undefined) continue;
      const prefix = prefixes[type].trim().replace(/^\/+|\/+$/g, "").toLowerCase();
      const reason = prefixProblem(prefix);
      if (reason) throw new ContentFlurryError("CF-RED002", { prefix, reason });
      if (prefix !== now) changes.push({ type, prefix });
    }
    const unknown = Object.keys(prefixes).find((type) => !this.usualPrefixes.has(type));
    if (unknown) throw new ContentFlurryError("CF-DOC005", { type: unknown, known: [...this.usualPrefixes.keys()].join(", ") });
    if (!changes.length) return { moved: 0 };
    for (const { type } of changes) this.require(p, `content:publish:${type}`, `move every ${type}`);

    const moves: { id: string; locale: string; from: string; to: string }[] = [];
    this.tx(() => {
      for (const { type, prefix } of changes) {
        const live = this.db
          .prepare("SELECT r.path, r.locale, r.document_id AS id FROM routes r JOIN documents d ON d.id = r.document_id WHERE d.type = ?")
          .all(type) as { path: string; locale: string; id: string }[];
        // The last part stays as it is: it's the published slug, whatever a draft says.
        for (const { id, locale, path } of live) {
          const to = `/${[prefix, path.slice(path.lastIndexOf("/") + 1)].filter(Boolean).join("/")}`;
          moves.push({ id, locale, from: path, to });
        }
        this.db
          .prepare("INSERT INTO addresses (type, prefix) VALUES (?, ?) ON CONFLICT (type) DO UPDATE SET prefix = excluded.prefix")
          .run(type, prefix);
      }
      // All leave before any arrives, so two kinds can swap places.
      const leave = this.db.prepare("DELETE FROM routes WHERE document_id = ?");
      for (const m of moves) leave.run(m.id);
      const taken = this.db.prepare("SELECT 1 FROM routes WHERE path = ? AND locale = ?");
      const arrive = this.db.prepare("INSERT INTO routes (path, locale, document_id) VALUES (?, ?, ?)");
      for (const m of moves) {
        if (taken.get(m.to, m.locale)) throw new ContentFlurryError("CF-RED003", { path: m.to });
        arrive.run(m.to, m.locale, m.id);
      }
      // Redirects stay one hop long, and none leads away from a live page.
      const key = (path: string, locale: string) => `${locale} ${path}`;
      const moved = new Map(moves.map((m) => [key(m.from, m.locale), m.to]));
      const point = this.db.prepare("UPDATE redirects SET to_path = ? WHERE from_path = ? AND locale = ?");
      const existing = this.db.prepare("SELECT from_path, to_path, locale FROM redirects").all() as { from_path: string; to_path: string; locale: string }[];
      for (const r of existing) {
        const to = moved.get(key(r.to_path, r.locale));
        if (to) point.run(to, r.from_path, r.locale);
      }
      const add = this.db.prepare(
        `INSERT INTO redirects (from_path, locale, to_path, status, source) VALUES (?, ?, ?, 301, 'auto')
         ON CONFLICT (from_path, locale) DO UPDATE SET to_path = excluded.to_path, status = excluded.status`,
      );
      for (const m of moves) add.run(m.from, m.locale, m.to);
      this.db.exec("DELETE FROM redirects WHERE EXISTS (SELECT 1 FROM routes r WHERE r.path = redirects.from_path AND r.locale = redirects.locale)");
      for (const { type, prefix } of changes)
        this.audit(p, "addresses.set", `type:${type}`, `Moved every ${type} to /${prefix}${prefix ? "/" : ""}…`);
    });
    this.prefixes = null;
    // Any page can link to one that moved.
    this.emitTags(["routes", "search", ...changes.map((c) => `type:${c.type}`), ...moves.map((m) => `doc:${m.id}`)]);
    return { moved: moves.length };
  }

  /** A number that changes when another process, such as an import in a terminal, changes the database. */
  dataVersion(): number {
    return (this.db.prepare("PRAGMA data_version").get() as { data_version: number }).data_version;
  }

  /** The owner's choices, read again when another process (such as an import in a terminal) changed the database. */
  private chosenPrefixes(): Map<string, string> {
    const version = this.dataVersion();
    if (this.prefixes?.version !== version) {
      const rows = this.db.prepare("SELECT type, prefix FROM addresses").all() as { type: string; prefix: string }[];
      this.prefixes = { version, chosen: new Map(rows.map((r) => [r.type, r.prefix])) };
    }
    return this.prefixes.chosen;
  }

  // ---------- redirects and imports ----------

  /** Send visitors of `from` to `to`, e.g. an address from an old site. */
  setRedirect(p: Principal, from: string, to: string, status: 301 | 302 = 301): void {
    this.require(p, "redirects:write", "add redirects");
    const bad = (reason: string) => new ContentFlurryError("CF-RED001", { from, to, reason });
    const isPath = (path: string) => /^\/(?!\/)/.test(path) && !/[\s\\]/.test(path);
    if (!isPath(from) || !isPath(to)) throw bad("both must be paths on this site");
    if (from === to) throw bad("it would point to itself");
    const locale = this.defaultLocale;
    const onward = this.db
      .prepare("SELECT to_path FROM redirects WHERE from_path = ? AND locale = ?")
      .get(to, locale) as { to_path: string } | undefined;
    if (onward) to = onward.to_path;
    if (from === to) throw bad("it would point to itself");
    this.tx(() => {
      // Keep redirects one hop long: anything that pointed at `from` now goes straight to `to`.
      this.db.prepare("UPDATE redirects SET to_path = ? WHERE to_path = ? AND locale = ?").run(to, from, locale);
      this.db
        .prepare(
          `INSERT INTO redirects (from_path, locale, to_path, status, source) VALUES (?, ?, ?, ?, 'manual')
           ON CONFLICT (from_path, locale) DO UPDATE SET to_path = excluded.to_path, status = excluded.status`,
        )
        .run(from, locale, to, status);
      this.audit(p, "redirect.set", from, `Redirected ${from} to ${to}`);
    });
    this.liveMedia = null;
    for (const listener of this.listeners) listener(["routes"]);
  }

  /** All redirects, e.g. to find a page's old address. */
  redirects(p: Principal): { from: string; to: string; status: number }[] {
    this.require(p, "content:read:*", "see redirects");
    const rows = this.db
      .prepare("SELECT from_path, to_path, status FROM redirects WHERE locale = ? ORDER BY from_path LIMIT 10000")
      .all(this.defaultLocale) as { from_path: string; to_path: string; status: number }[];
    return rows.map((r) => ({ from: r.from_path, to: r.to_path, status: r.status }));
  }

  /** Sources content was imported from, e.g. `wordpress:example.com`. */
  importSources(p: Principal): string[] {
    this.require(p, "content:readDrafts:*", "see what was imported");
    const rows = this.db.prepare("SELECT DISTINCT source FROM imports ORDER BY source").all() as { source: string }[];
    return rows.map((r) => r.source);
  }

  /** What was already imported from `source`: external id → local id. Lets an import run again safely. */
  imported(p: Principal, source: string): Map<string, string> {
    this.require(p, "content:readDrafts:*", "see what was imported");
    const rows = this.db.prepare("SELECT external_id, local_id FROM imports WHERE source = ?").all(source) as {
      external_id: string;
      local_id: string;
    }[];
    return new Map(rows.map((r) => [r.external_id, r.local_id]));
  }

  recordImport(p: Principal, source: string, externalId: string, localId: string): void {
    this.require(p, "content:write:*", "import content");
    this.db
      .prepare(
        `INSERT INTO imports (source, external_id, local_id) VALUES (?, ?, ?)
         ON CONFLICT (source, external_id) DO UPDATE SET local_id = excluded.local_id`,
      )
      .run(source, externalId, localId);
  }

  // ---------- principals ----------

  /** Load a stored principal (agents and their grants), creating it on first use. */
  principal(defaults: Principal): Principal {
    const row = this.db
      .prepare("SELECT kind, name, grants, removed_at, reach, switched_off, paused_at, ends_at FROM principals WHERE id = ?")
      .get(defaults.id) as
      | {
          kind: Principal["kind"];
          name: string;
          grants: string;
          removed_at: string | null;
          reach: string;
          switched_off: string;
          paused_at: string | null;
          ends_at: string | null;
        }
      | undefined;
    if (!row) {
      this.db
        .prepare("INSERT INTO principals (id, kind, name, grants, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(defaults.id, defaults.kind, defaults.name, JSON.stringify(defaults.grants ?? []), this.now());
      if (defaults.role) this.holdRoles(defaults.id, [defaults.role]);
      return defaults.kind === "agent" ? this.principal(defaults) : { ...defaults, grants: defaults.grants ?? [] };
    }
    // Someone who was removed keeps their name (for the activity log) and nothing else.
    if (row.removed_at) return { id: defaults.id, kind: row.kind, name: row.name, grants: [], ...(row.kind === "agent" ? { paused: true, limits: [] } : {}) };
    if (row.kind === "agent") {
      const base = { id: defaults.id, name: row.name };
      // A key always works for whoever made it. That's looked up here, whatever the caller says, so
      // nothing can use one without its maker's limits.
      const isKey = defaults.id.startsWith(keyIdPrefix);
      const key = isKey ? this.keyRow(defaults.id) : undefined;
      const worksFor = isKey ? key?.made_by : defaults.for?.id;
      const over = isKey && (!key || key.expires_at <= this.now());
      return {
        ...base,
        kind: "agent",
        grants: JSON.parse(row.grants) as Permission[],
        switchedOff: JSON.parse(row.switched_off) as Permission[],
        paused: row.paused_at !== null || over,
        ...(worksFor ? { for: { id: worksFor } } : {}),
        limits: [
          // Checked as a person holding those roles, so a role means the same for Claude as for anyone.
          ...(row.reach === "roles" ? [{ ...base, kind: "user" as const, ...this.withRoles(this.rolesHeldBy(defaults.id)) }] : []),
          ...(worksFor ? [this.knownPerson(worksFor)] : []),
        ],
      };
    }
    // Looked up each time, so it takes effect at once and nothing has to run when an end date comes.
    if (row.kind === "user" && this.stopped(row)) return { id: defaults.id, kind: row.kind, name: row.name, grants: [] };
    return {
      id: defaults.id,
      kind: row.kind,
      name: row.name,
      ...(row.kind === "user" ? this.withRoles(this.rolesOf(defaults.id)) : {}),
      grants: JSON.parse(row.grants) as Permission[],
    };
  }

  /** Whether someone's access is paused or has ended. Their roles stay, for when it's opened again. */
  private stopped(row: { paused_at: string | null; ends_at: string | null }): "paused" | "ended" | null {
    if (row.paused_at) return "paused";
    return row.ends_at && row.ends_at <= this.now() ? "ended" : null;
  }

  private stoppedPerson(id: string): "paused" | "ended" | null {
    const row = this.db.prepare("SELECT paused_at, ends_at FROM principals WHERE id = ? AND kind = 'user'").get(id) as
      | { paused_at: string | null; ends_at: string | null }
      | undefined;
    return row ? this.stopped(row) : null;
  }

  /** Someone who already has an account. Anyone else can do nothing, and isn't added by being asked about. */
  private knownPerson(id: string): Principal {
    const known = this.db.prepare("SELECT 1 FROM principals WHERE id = ? AND kind = 'user'").get(id);
    return known ? this.principal({ id, kind: "user", name: "" }) : { id, kind: "user", name: "", roles: [], grants: [] };
  }

  // ---------- keys for outside tools ----------

  private keyRow(id: string): { made_by: string; expires_at: string } | undefined {
    return this.db.prepare("SELECT made_by, expires_at FROM api_keys WHERE principal_id = ?").get(id) as
      | { made_by: string; expires_at: string }
      | undefined;
  }

  /** Who a key acts as, or null if it's unknown, ended, or its maker can't get in any more. */
  keyPrincipal(token: string): Principal | null {
    if (!token.startsWith(keyPrefix)) return null;
    const row = this.db
      .prepare(
        `SELECT k.principal_id, k.last_used_at FROM api_keys k
         JOIN principals p ON p.id = k.principal_id JOIN principals m ON m.id = k.made_by
         WHERE k.id = ?1 AND k.expires_at > ?2 AND p.removed_at IS NULL AND p.paused_at IS NULL
           AND m.removed_at IS NULL AND m.paused_at IS NULL AND (m.ends_at IS NULL OR m.ends_at > ?2)`,
      )
      .get(hashKey(token), this.now()) as { principal_id: string; last_used_at: string | null } | undefined;
    if (!row) return null;
    // Like sessions, noted every few minutes at most, so reading doesn't write on every request.
    if (!row.last_used_at || Date.parse(this.now()) - Date.parse(row.last_used_at) > 5 * 60_000)
      this.db.prepare("UPDATE api_keys SET last_used_at = ? WHERE principal_id = ?").run(this.now(), row.principal_id);
    return this.principal({ id: row.principal_id, kind: "agent", name: "" });
  }

  /** Every key, newest first. Only its hash is kept, so a key can't be shown again. */
  apiKeys(p: Principal): ApiKey[] {
    this.require(p, "principals:manage", "see the keys of outside tools");
    const rows = this.db
      .prepare(
        `SELECT k.principal_id, k.hint, k.made_by, k.created_at, k.expires_at, k.last_used_at, p.name, p.grants, m.name AS maker, m.removed_at
         FROM api_keys k JOIN principals p ON p.id = k.principal_id JOIN principals m ON m.id = k.made_by
         ORDER BY k.created_at DESC, k.rowid DESC`,
      )
      .all() as { principal_id: string; hint: string; made_by: string; created_at: string; expires_at: string; last_used_at: string | null; name: string; grants: string; maker: string; removed_at: string | null }[];
    return rows.map((r) => ({
      id: r.principal_id,
      name: r.name,
      roles: this.rolesHeldBy(r.principal_id),
      publish: (JSON.parse(r.grants) as Permission[]).length > 0,
      madeBy: { id: r.made_by, name: r.maker },
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      lastUsedAt: r.last_used_at,
      hint: r.hint,
      stopped: r.expires_at <= this.now() ? "ended" : r.removed_at || this.stoppedPerson(r.made_by) ? "maker" : null,
    }));
  }

  /**
   * Make a key for an outside tool. It works for whoever makes it, so it's only for people, and it
   * asks for their passkey, as giving a person access does. Returns the key, which is shown once.
   */
  createApiKey(p: Principal, input: NewApiKey): string {
    this.requireConfirmed(p, "principals:manage", "make a key for an outside tool");
    const name = input.name.trim().slice(0, 60);
    const stop = (reason: string) => new ContentFlurryError("CF-API001", { name: name || "(unnamed)", reason });
    if (p.kind !== "user") throw stop("only a person can make one");
    if (!name) throw stop("it needs a name, such as the tool's");
    if (!Number.isInteger(input.days) || input.days < 1 || input.days > maxKeyDays)
      throw stop(`it has to end within ${maxKeyDays} days`);
    const id = `${keyIdPrefix}${uuidv7()}`;
    const token = `${keyPrefix}${randomBytes(32).toString("base64url")}`;
    const grants = input.publish ? this.roleTypes().map((t) => `content:publish:${t}`) : [];
    this.tx(() => {
      this.db
        .prepare("INSERT INTO principals (id, kind, name, grants, created_at, reach, switched_off) VALUES (?, 'agent', ?, ?, ?, 'roles', ?)")
        .run(id, name, JSON.stringify(grants), this.now(), JSON.stringify(ownSwitches));
      this.checkLimits(id, { roles: input.roles, off: [] });
      this.holdRoles(id, input.roles);
      this.db
        .prepare("INSERT INTO api_keys (id, principal_id, hint, made_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(hashKey(token), id, token.slice(-4), p.id, this.now(), new Date(Date.parse(this.now()) + input.days * 86_400_000).toISOString());
      this.audit(p, "key.create", id, `Made the key ${name} for an outside tool, as ${this.describeAccess(input.roles, [])}${grants.length ? ", and it can publish" : ""}, for ${input.days} days`);
    });
    return token;
  }

  /** End a key at once. Like other ways to stop trouble, it doesn't ask for a passkey. */
  endApiKey(p: Principal, id: string): void {
    this.require(p, "principals:manage", "end an outside tool's key");
    const key = this.apiKeys(p).find((k) => k.id === id);
    if (!key) throw new ContentFlurryError("CF-DOC001", { what: "key", id });
    this.tx(() => {
      endKeys(this.db, [id], this.now());
      this.audit(p, "key.end", id, `Ended the key ${key.name}`);
    });
  }

  /** What a key with these choices could do, to look at before it's made. */
  apiKeySummary(p: Principal, choice: { roles: readonly Role[]; publish?: boolean }): AccessSummary {
    const summary = this.accessSummary(p, { roles: choice.roles });
    const publishes = (type: string) => Boolean(choice.publish) && !this.isSensitive(`content:publish:${type}`);
    return {
      ...summary,
      everything: false,
      also: summary.also.filter((x) => x === "media:write"),
      types: summary.types.map((t) => ({
        ...t,
        publish: publishes(t.type) ? t.publish : "none",
        delete: "none",
        rules: t.rules.map((r) => ({ ...r, publish: r.publish && publishes(t.type), delete: false })),
      })),
    };
  }

  // ---------- email ----------

  private mailRow() {
    return this.db.prepare("SELECT * FROM mail_settings WHERE id = 1").get() as
      | {
          host: string;
          port: number;
          username: string;
          password: string;
          from_address: string;
          from_name: string;
          notify_to: string;
          topics: string;
          problem: string | null;
          sent_at: string | null;
          attempts: number;
          next_at: string | null;
        }
      | undefined;
  }

  /** People who manage the site, and only once they've confirmed it's them. */
  mayChangeMail(p: Principal): void {
    this.peopleManaging(p, "set up email");
    this.confirmed(p, "set up email");
  }

  /** How email is set up, without the password, or null while it's off. */
  mailSettings(p: Principal): MailSettings | null {
    this.peopleManaging(p, "see how email is set up");
    return this.readMail();
  }

  private readMail(): MailSettings | null {
    const row = this.mailRow();
    return row
      ? {
          host: row.host,
          port: row.port,
          username: row.username,
          fromAddress: row.from_address,
          fromName: row.from_name,
          notifyTo: row.notify_to,
          topics: (JSON.parse(row.topics) as string[]).filter((t): t is MailTopic => Object.hasOwn(mailTopics, t)),
          problem: row.problem,
          sentAt: row.sent_at,
        }
      : null;
  }

  /**
   * Set up email, or change it. A saved password only ever goes to the server and user name it was
   * typed for: otherwise an admin could point the site at a server of their own and collect it.
   */
  saveMail(p: Principal, siteSecret: string, input: NewMailSettings): void {
    this.mayChangeMail(p);
    const before = this.mailRow();
    const stop = (reason: string) => new ContentFlurryError("CF-MAIL001", { reason });
    const host = input.host.trim().toLowerCase();
    if (!/^(?=.{1,253}$)[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host) || !host.includes("."))
      throw stop("the mail server has to be a name like smtp.example.com");
    if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) throw stop("the port has to be a number, usually 465 or 587");
    const fromAddress = input.fromAddress.trim();
    if (!isMailAddress(fromAddress)) throw stop("the address to send from isn't an email address");
    const notifyTo = (input.notifyTo ?? "").trim() || fromAddress;
    if (!isMailAddress(notifyTo)) throw stop("the address for your own messages isn't one email address");
    const username = oneLine(input.username ?? "", 254) || fromAddress;
    const same = before && before.host === host && before.port === input.port && before.username === username;
    if (!input.password && !same)
      throw stop(before ? "type the password again, because the server or user name changed" : "it needs the password for your mail account");
    if ((input.password?.length ?? 0) > 1000) throw stop("the password is too long");
    const topics = Object.keys(mailTopics).filter((t) => input.topics.includes(t));
    this.tx(() => {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO mail_settings (id, host, port, username, password, from_address, from_name, notify_to, topics, sent_at)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          host,
          input.port,
          username,
          input.password ? sealPassword(siteSecret, input.password) : (before?.password ?? ""),
          fromAddress,
          oneLine(input.fromName ?? "", 100),
          notifyTo,
          JSON.stringify(topics),
          before?.sent_at ?? null,
        );
      // Addresses aren't logged: the log is kept longer than they are.
      this.audit(p, "mail.save", "mail", `${before ? "Changed how email is sent" : "Set up email"}, through ${host}`);
    });
  }

  /** Turn email off: the account and everything waiting are deleted. */
  removeMail(p: Principal): void {
    this.peopleManaging(p, "turn email off");
    if (this.members.settings()) throw new ContentFlurryError("CF-MAIL001", { reason: "members sign in with codes sent by email. Turn members off first" });
    this.tx(() => {
      this.db.exec("DELETE FROM mail_settings; DELETE FROM mail_waiting");
      this.audit(p, "mail.remove", "mail", "Turned email off");
    });
  }

  /** The account to send through, with its password. For the sender only, never for a page. */
  mailAccount(siteSecret: string): MailAccount | { problem: string } | null {
    const row = this.mailRow();
    const settings = this.readMail();
    if (!row || !settings) return null;
    const password = openPassword(siteSecret, row.password);
    return password === null ? { problem: "The saved password can't be read, because the site's secret changed. Type it again" } : { ...settings, password };
  }

  /** A message from a plugin to the owner. It needs `email:send`, and goes nowhere while email is off. */
  mailFromPlugin(p: Principal, subject: string, text: string): boolean {
    this.require(p, "email:send", "email the owner");
    return this.tellOwner("plugin", {
      subject: `${oneLine(p.name, 60)}: ${oneLine(subject, 200) || "a message for you"}`,
      text: text.slice(0, 10_000),
      path: "/admin/plugins",
    });
  }

  /** Leave a message for the owner, if email is on and they want this kind. Safe inside a transaction. */
  private tellOwner(topic: MailTopic, message: { subject: string; text: string; path: string }): boolean {
    const settings = this.readMail();
    if (!settings?.topics.includes(topic)) return false;
    const { n } = this.db.prepare("SELECT count(*) AS n FROM mail_waiting").get() as { n: number };
    if (n >= maxWaitingMail) return false;
    this.db
      .prepare("INSERT INTO mail_waiting (id, topic, subject, text, path, at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(uuidv7(), topic, message.subject, message.text, message.path, this.now());
    return true;
  }

  private tellOfReview(id: string, type: string, data: Data): void {
    const title = oneLine(String(data[this.types[type]?.title ?? "title"] ?? ""), 120);
    this.tellOwner("review", {
      subject: `A draft is waiting for you${title ? `: ${title}` : ""}`,
      text: `${title ? `“${title}”` : "A draft"} (${type.replaceAll("_", " ")}) is ready for you to look over. Nothing goes live until you publish it.`,
      path: `/admin/edit/${id}`,
    });
  }

  /**
   * What's waiting for the owner, oldest first, if it's time to send. Taking it puts the next try two
   * minutes ahead, so nothing is sent twice at once, and it's tried again if the site stops halfway.
   */
  takeOwnerMail(): OwnerMail[] {
    const row = this.mailRow();
    const now = this.now();
    if (!row || (row.next_at && row.next_at > now)) return [];
    const waiting = this.db.prepare("SELECT id, topic, subject, text, path, at FROM mail_waiting ORDER BY rowid LIMIT ?").all(mailsAtOnce) as unknown as OwnerMail[];
    if (waiting.length)
      this.db.prepare("UPDATE mail_settings SET next_at = ? WHERE id = 1").run(new Date(Date.parse(now) + 120_000).toISOString());
    return waiting;
  }

  /** Note how sending to the owner went. `problem` is null when it was accepted. */
  recordOwnerMail(ids: readonly string[], problem: string | null): void {
    const row = this.mailRow();
    if (!row) return;
    const now = this.now();
    const attempts = problem ? row.attempts + 1 : 0;
    const next = problem
      ? (nextTry(now, attempts) ?? new Date(Date.parse(now) + 10 * 3_600_000).toISOString())
      : new Date(Date.parse(now) + mailEverySeconds * 1000).toISOString();
    this.tx(() => {
      if (!problem) for (const id of ids) this.db.prepare("DELETE FROM mail_waiting WHERE id = ?").run(id);
      this.db.prepare("UPDATE mail_settings SET attempts = ?, next_at = ? WHERE id = 1").run(attempts, next);
    });
    this.recordMail(problem);
  }

  /** Remember whether the last message went out, for Home and the Email page. */
  recordMail(problem: string | null): void {
    this.db.prepare("UPDATE mail_settings SET problem = ?1, sent_at = CASE WHEN ?1 IS NULL THEN ?2 ELSE sent_at END WHERE id = 1").run(problem, this.now());
  }

  /** Drop messages that waited too long. Returns how many went. */
  pruneMail(): number {
    const cutoff = new Date(Date.parse(this.now()) - keepMailDays * 86_400_000).toISOString();
    return Number(this.db.prepare("DELETE FROM mail_waiting WHERE at < ?").run(cutoff).changes);
  }

  // ---------- webhooks ----------

  /** People only, even for an agent someone gave everything: webhooks and email send out news of the site. */
  private peopleManaging(p: Principal, action: string): void {
    this.require(p, "principals:manage", action);
    if (p.kind !== "user") throw new ContentFlurryError("CF-AUTH001", { principal: p.name, action, permission: "a person's account" });
  }

  /** Whether whoever set a webhook up can still manage the site. Like a key, it doesn't outlast them. */
  private makerManages(id: string): boolean {
    return !this.stoppedPerson(id) && this.holds(this.knownPerson(id), "principals:manage");
  }

  webhooks(p: Principal): Webhook[] {
    this.peopleManaging(p, "see webhooks");
    const rows = this.db
      .prepare(
        `SELECT w.*, p.name AS maker,
           (SELECT at || ' ' || status FROM webhook_deliveries d WHERE d.webhook_id = w.id ORDER BY d.rowid DESC LIMIT 1) AS last
         FROM webhooks w JOIN principals p ON p.id = w.made_by ORDER BY w.rowid DESC`,
      )
      .all() as { id: string; name: string; url: string; events: string; made_by: string; created_at: string; stopped: Webhook["stopped"]; maker: string; last: string | null }[];
    return rows.map((r) => {
      const [at, status] = r.last?.split(" ") ?? [];
      return {
        id: r.id,
        name: r.name,
        url: r.url,
        events: JSON.parse(r.events) as WebhookEvent[],
        madeBy: { id: r.made_by, name: r.maker },
        createdAt: r.created_at,
        stopped: this.makerManages(r.made_by) ? r.stopped : "maker",
        last: at ? { at, status: status as Delivery["status"] } : null,
      };
    });
  }

  webhook(p: Principal, id: string): Webhook {
    const hook = this.webhooks(p).find((w) => w.id === id);
    if (!hook) throw new ContentFlurryError("CF-DOC001", { what: "webhook", id });
    return hook;
  }

  /**
   * Add a webhook, or change one. It asks for a passkey, because from then on the site sends news to
   * that address. Whoever saves it vouches for it, so saving one whose maker left starts it again.
   */
  saveWebhook(p: Principal, input: NewWebhook): string {
    this.peopleManaging(p, "set up a webhook");
    this.confirmed(p, "set up a webhook");
    const before = input.id ? this.webhook(p, input.id) : null;
    const name = input.name.trim().slice(0, 60);
    const url = input.url.trim();
    const events = [...new Set(input.events)].filter((e) => Object.hasOwn(webhookEvents, e));
    const stop = (reason: string) => new ContentFlurryError("CF-HOOK001", { name: name || "(unnamed)", reason });
    if (!name) throw stop("it needs a name, such as the tool's");
    const problem = webhookUrlProblem(url);
    if (problem) throw stop(problem);
    if (!events.length) throw stop("choose at least one thing to send");
    const count = (this.db.prepare("SELECT count(*) AS n FROM webhooks").get() as { n: number }).n;
    if (!before && count >= maxWebhooks) throw stop(`a site can have ${maxWebhooks}. Remove one you don't use first`);
    const id = before?.id ?? uuidv7();
    this.tx(() => {
      if (before)
        this.db.prepare("UPDATE webhooks SET name = ?, url = ?, events = ?, made_by = ? WHERE id = ?").run(name, url, JSON.stringify(events), p.id, id);
      else
        this.db
          .prepare("INSERT INTO webhooks (id, name, url, events, made_by, created_at) VALUES (?, ?, ?, ?, ?, ?)")
          .run(id, name, url, JSON.stringify(events), p.id, this.now());
      // Many tools put a password of sorts in the address, so only its site goes in the log.
      this.audit(p, before ? "webhook.update" : "webhook.create", id, `${before ? "Changed" : "Made"} the webhook ${name}, which tells ${new URL(url).host} about: ${events.join(", ")}`);
    });
    return id;
  }

  /** Stop sending for now, or start again. What happens while it's paused isn't sent later. */
  pauseWebhook(p: Principal, id: string, paused: boolean): void {
    const hook = this.webhook(p, id);
    this.tx(() => {
      this.db.prepare("UPDATE webhooks SET stopped = ? WHERE id = ?").run(paused ? "paused" : null, id);
      if (paused) dropWaiting(this.db, id, "The webhook was paused");
      this.audit(p, "webhook.pause", id, `${paused ? "Paused" : "Started"} the webhook ${hook.name}`);
    });
  }

  removeWebhook(p: Principal, id: string): void {
    const hook = this.webhook(p, id);
    this.tx(() => {
      this.db.prepare("DELETE FROM webhook_deliveries WHERE webhook_id = ?").run(id);
      this.db.prepare("DELETE FROM webhooks WHERE id = ?").run(id);
      this.audit(p, "webhook.remove", id, `Removed the webhook ${hook.name}`);
    });
  }

  /** Send a message that's only for checking that the tool gets it. */
  testWebhook(p: Principal, id: string): void {
    const hook = this.webhook(p, id);
    if (hook.stopped === "maker") throw new ContentFlurryError("CF-HOOK002", { name: hook.name });
    queueMessage(this.db, { id: uuidv7(), webhookId: id, event: "webhook.test", data: {}, at: this.now() });
  }

  /** What a webhook sent lately, newest first. */
  webhookDeliveries(p: Principal, id: string, limit = 50): Delivery[] {
    this.webhook(p, id);
    const rows = this.db
      .prepare("SELECT id, event, at, status, attempts, next_at, problem FROM webhook_deliveries WHERE webhook_id = ? ORDER BY rowid DESC LIMIT ?")
      .all(id, limit) as { id: string; event: DeliveryEvent; at: string; status: Delivery["status"]; attempts: number; next_at: string | null; problem: string | null }[];
    return rows.map((r) => ({ id: r.id, event: r.event, at: r.at, status: r.status, attempts: r.attempts, nextAt: r.next_at, problem: r.problem }));
  }

  /** Send a message again, with the same id, so a tool that did get it can tell. */
  resendDelivery(p: Principal, webhookId: string, id: string): void {
    const hook = this.webhook(p, webhookId);
    if (hook.stopped === "maker") throw new ContentFlurryError("CF-HOOK002", { name: hook.name });
    const { changes } = this.db
      .prepare("UPDATE webhook_deliveries SET status = 'waiting', attempts = 0, next_at = ?, problem = NULL WHERE id = ? AND webhook_id = ?")
      .run(this.now(), id, webhookId);
    if (!changes) throw new ContentFlurryError("CF-DOC001", { what: "message", id });
  }

  /** Webhooks with something to send now. For the server, like `publishDue`. */
  webhooksDue(): string[] {
    const rows = this.db.prepare("SELECT DISTINCT webhook_id AS id FROM webhook_deliveries WHERE next_at <= ?").all(this.now()) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /**
   * Take the next message to send for a webhook. Taking it puts its next try a minute ahead, so two
   * processes on the same site don't both send it, and one that stops halfway doesn't lose it.
   */
  takeMessage(webhookId: string): OutgoingMessage | null {
    const hook = this.db.prepare("SELECT url, made_by FROM webhooks WHERE id = ?").get(webhookId) as { url: string; made_by: string } | undefined;
    if (!hook) return null;
    if (!this.makerManages(hook.made_by)) {
      dropWaiting(this.db, webhookId, "Whoever set this webhook up can't manage the site now");
      return null;
    }
    const now = this.now();
    const row = this.db
      .prepare(
        `UPDATE webhook_deliveries SET next_at = ? WHERE id = (
           SELECT id FROM webhook_deliveries WHERE webhook_id = ? AND next_at <= ? ORDER BY next_at, rowid LIMIT 1
         ) RETURNING id, event, data, at`,
      )
      .get(new Date(Date.parse(now) + 60_000).toISOString(), webhookId, now) as { id: string; event: DeliveryEvent; data: string; at: string } | undefined;
    return row ? { id: row.id, webhookId, url: hook.url, event: row.event, at: row.at, data: JSON.parse(row.data) as Data } : null;
  }

  /**
   * Note how a try went, and whether to try again. A webhook whose tool answers "gone", or that gave
   * up on a message with nothing arriving since, stops until a person starts it again.
   */
  recordSend(id: string, result: SendResult): { status: Delivery["status"]; stopped: boolean } | null {
    const row = this.db.prepare("SELECT webhook_id, event, at, attempts, status FROM webhook_deliveries WHERE id = ?").get(id) as
      | { webhook_id: string; event: DeliveryEvent; at: string; attempts: number; status: Delivery["status"] }
      | undefined;
    if (!row) return null;
    const attempts = row.attempts + 1;
    const now = this.now();
    const code = "status" in result ? result.status : 0;
    const arrived = code >= 200 && code < 300;
    const gone = code === 410;
    // A message that was dropped while it was on its way (the webhook was paused) isn't tried again.
    const once = row.event === "webhook.test" || row.status !== "waiting" || gone;
    const next = arrived || once ? null : nextTry(now, attempts, "status" in result ? result.retryAfter : 0);
    const status = arrived ? "sent" : next ? "waiting" : "failed";
    const problem = arrived ? null : "problem" in result ? result.problem : code >= 300 && code < 400 ? `It sent us to another address (${code}). Use that address instead` : `It answered with an error (${code})`;
    let stopped = false;
    this.tx(() => {
      this.db
        .prepare("UPDATE webhook_deliveries SET status = ?, attempts = ?, next_at = ?, problem = ?, sent_at = ? WHERE id = ?")
        .run(status, attempts, next, problem, arrived ? now : null, id);
      if (status !== "failed" || row.event === "webhook.test" || row.status !== "waiting") return;
      const since = this.db.prepare("SELECT 1 FROM webhook_deliveries WHERE webhook_id = ? AND sent_at >= ?").get(row.webhook_id, row.at);
      if (since && !gone) return;
      const { changes } = this.db
        .prepare("UPDATE webhooks SET stopped = ? WHERE id = ? AND stopped IS NULL")
        .run(gone ? "gone" : "failing", row.webhook_id);
      if (!changes) return;
      stopped = true;
      dropWaiting(this.db, row.webhook_id, "The webhook stopped, because its tool didn't answer");
      this.audit(webhookJob, "webhook.stop", row.webhook_id, gone ? "Stopped a webhook: its tool said it's no longer wanted" : "Stopped a webhook: its tool didn't answer for a day");
      this.tellOwner("problem", {
        subject: "A webhook stopped",
        text: "A tool your site tells about changes isn't answering, so your site stopped trying. Open the webhook to see what went wrong and start it again.",
        path: `/admin/webhooks/${row.webhook_id}`,
      });
    });
    return { status, stopped };
  }

  /** Remove finished messages past their time. Returns how many went. */
  pruneDeliveries(): number {
    const cutoff = new Date(Date.parse(this.now()) - keepDeliveryDays * 86_400_000).toISOString();
    return Number(this.db.prepare("DELETE FROM webhook_deliveries WHERE at < ? AND status != 'waiting'").run(cutoff).changes);
  }

  /**
   * Tell the webhooks that asked. Called inside the transaction that makes the change, so a message
   * goes out if, and only if, the change was saved.
   */
  private notify(event: WebhookEvent, data: Record<string, unknown>, type: string | null = null): void {
    this.tellPlugins(event, type, data);
    const hooks = this.db
      .prepare("SELECT id, made_by FROM webhooks WHERE stopped IS NULL AND EXISTS (SELECT 1 FROM json_each(events) WHERE value = ?)")
      .all(event) as { id: string; made_by: string }[];
    for (const hook of hooks)
      if (this.makerManages(hook.made_by)) queueMessage(this.db, { id: uuidv7(), webhookId: hook.id, event, data, at: this.now() });
  }

  /** What's private, such as subscribers, is never mentioned. */
  private notifyContent(event: WebhookEvent, row: DocRow, path: string | null, more: Record<string, unknown> = {}): void {
    // To outside tools a page that only members can open isn't on the site at all.
    if (this.privateTypes.has(row.type) || row.audience === "members") return;
    this.notify(event, { id: row.id, type: row.type, locale: row.locale, ...(path ? { path } : {}), ...more }, row.type);
  }

  private livePath(id: string): string | null {
    return (this.db.prepare("SELECT path FROM routes WHERE document_id = ?").get(id) as { path: string } | undefined)?.path ?? null;
  }

  /** Whether what they write waits for someone else, as `needsReview` lists it. */
  private leavesForReview(p: Principal, type: string, doc: Origin): boolean {
    return p.kind === "agent" || p.kind === "plugin" || (p.kind === "user" && !this.holds(p, `content:publish:${type}`, doc));
  }

  private wroteForReview(versionId: string, row: DocRow): boolean {
    const { created_by: by } = this.db.prepare("SELECT created_by FROM versions WHERE id = ?").get(versionId) as { created_by: string };
    if (by.startsWith("agent:") || by.startsWith("plugin:")) return true;
    return this.leavesForReview(this.knownPerson(by), row.type, row);
  }

  // ---------- custom roles ----------

  /** Every role someone holds, directly or through a group, strongest first. */
  private rolesOf(id: string): Role[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT role FROM role_holders
         WHERE holder = ?1 OR holder IN (SELECT group_id FROM group_members WHERE principal_id = ?1)`,
      )
      .all(id) as { role: Role }[];
    return byStrength(rows.map((r) => r.role));
  }

  /** The roles given to one person or group itself. */
  private rolesHeldBy(holder: string): Role[] {
    const rows = this.db.prepare("SELECT role FROM role_holders WHERE holder = ?").all(holder) as { role: Role }[];
    return byStrength(rows.map((r) => r.role));
  }

  private holdRoles(holder: string, roles: readonly Role[]): void {
    this.db.prepare("DELETE FROM role_holders WHERE holder = ?").run(holder);
    for (const role of new Set(roles)) this.db.prepare("INSERT INTO role_holders (holder, role) VALUES (?, ?)").run(holder, role);
  }

  /** What holding these roles adds up to. */
  private withRoles(roles: readonly Role[]): Pick<Principal, "role" | "roles" | "rolePermissions" | "roleRules"> {
    const custom = roles.filter((r) => !isBuiltInRole(r)).map((r) => this.customRole(r));
    return {
      ...(roles[0] ? { role: roles[0] } : {}),
      roles,
      rolePermissions: custom.flatMap((r) => r.rolePermissions),
      roleRules: custom.flatMap((r) => r.roleRules),
    };
  }

  private customRole(role: string): { rolePermissions: Permission[]; roleRules: RoleRule[] } {
    const row = this.db.prepare("SELECT permissions, rules FROM roles WHERE id = ?").get(role) as
      | { permissions: string; rules: string }
      | undefined;
    // A role that was deleted grants nothing, so nobody keeps access by accident.
    return row
      ? { rolePermissions: JSON.parse(row.permissions) as Permission[], roleRules: readRules(row.rules) }
      : { rolePermissions: [], roleRules: [] };
  }

  /**
   * Content types a role can be given. Site-wide singletons (settings, design) stay with the owner
   * and admins, and types a plugin keeps to itself stay out.
   */
  roleTypes(): string[] {
    return Object.entries(this.types)
      .filter(([t, def]) => def.kind === "collection" && !this.privateTypes.has(t))
      .map(([t]) => t);
  }

  /** Who works with each kind of content. `new` ones are closed to everyone but the owner and admins. */
  typeAccess(p: Principal): { type: string; choice: "usual" | "chosen" | "new"; agents: boolean }[] {
    this.require(p, "principals:manage", "see who can work with each kind of content");
    return this.roleTypes().map((type) => {
      const row = this.typeChoice(type);
      return { type, choice: row?.choice ?? "new", agents: Boolean(row?.agents) };
    });
  }

  /**
   * Choose who works with a kind of content: everyone whose role covers it (`usual`), or only the
   * owner, admins and roles that name it (`chosen`), with or without AI agents.
   */
  setTypeAccess(p: Principal, type: string, choice: "usual" | "chosen", agents = true): void {
    this.requireConfirmed(p, "roles:manage", "choose who can work with each kind of content");
    if (!this.roleTypes().includes(type))
      throw new ContentFlurryError("CF-DOC005", { type, known: this.roleTypes().join(", ") });
    const claude = choice === "usual" || agents;
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO type_access (type, choice, agents, decided_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (type) DO UPDATE SET choice = excluded.choice, agents = excluded.agents, decided_at = excluded.decided_at`,
        )
        .run(type, choice, claude ? 1 : 0, this.now());
      this.audit(
        p,
        "type.access",
        type,
        choice === "usual"
          ? `The usual roles can work with ${type}`
          : `Only chosen roles can work with ${type}${claude ? ", and Claude can draft" : ""}`,
      );
    });
  }

  private typeChoice(type: string): { choice: "usual" | "chosen"; agents: number } | undefined {
    return this.db.prepare("SELECT choice, agents FROM type_access WHERE type = ?").get(type) as
      | { choice: "usual" | "chosen"; agents: number }
      | undefined;
  }

  /** Whether only permissions that name this type reach it, for `p`. What's live stays readable. */
  private namedOnly(p: Principal, permission: Permission): boolean {
    const [area, verb, type] = permission.split(":");
    // The site itself renders previews and publishes on schedule.
    if (p.kind === "system" || area !== "content" || verb === "read" || !type || !this.roleTypes().includes(type)) return false;
    const row = this.typeChoice(type);
    return !row || (row.choice === "chosen" && !(p.kind === "agent" && row.agents));
  }

  private decide(p: Principal, permission: Permission, isOwner = false, isShared = false): Decision {
    return decide(p, permission, isOwner, isShared, this.namedOnly(p, permission));
  }

  /** The roles the owner made, with how many people hold each. */
  customRoles(p: Principal): CustomRole[] {
    this.require(p, "principals:manage", "see the site's roles");
    const rows = this.db
      .prepare(
        `SELECT r.id, r.name, r.description, r.permissions, r.rules,
          (SELECT count(DISTINCT COALESCE(m.principal_id, h.holder)) FROM role_holders h
             LEFT JOIN group_members m ON m.group_id = h.holder
             WHERE h.role = r.id AND (m.principal_id IS NOT NULL
               OR h.holder IN (SELECT id FROM principals WHERE kind = 'user'))) AS people,
          (SELECT count(*) FROM role_holders WHERE role = r.id AND holder LIKE 'group:%') AS groups
         FROM roles r ORDER BY r.name`,
      )
      .all() as { id: string; name: string; description: string; permissions: string; rules: string; people: number; groups: number }[];
    return rows.map((r) => ({
      id: r.id as Role,
      name: r.name,
      description: r.description,
      permissions: JSON.parse(r.permissions) as Permission[],
      rules: readRules(r.rules),
      people: r.people,
      groups: r.groups,
    }));
  }

  /**
   * Make or change a role. Only content, image, redirect and raw HTML permissions are allowed, so a
   * role can never reach people, plugins, settings or backups. People holding it get the change at
   * their next request. `rules` open some items or fields of a type; leave them out to keep what
   * the role has.
   */
  saveRole(
    p: Principal,
    input: {
      id?: string;
      name: string;
      description?: string;
      permissions: readonly Permission[];
      rules?: readonly RoleRule[];
    },
  ): Role {
    this.requireConfirmed(p, "roles:manage", "make or change roles");
    const name = input.name.trim().slice(0, 60);
    if (!name) throw new ContentFlurryError("CF-AUTH004", { name: "(unnamed)", reason: "it needs a name" });
    const types = this.roleTypes();
    // Every role has these, so one can be read and saved back.
    const always = ["content:read:*", "media:read"];
    const bad = input.permissions.find((perm) => !always.includes(perm) && !isCustomRolePermission(perm, types));
    if (bad) throw new ContentFlurryError("CF-AUTH004", { name, reason: `${bad} isn't something a role can hold` });
    const wrong = (input.rules ?? []).map((rule) => ruleProblem(rule, this.types, types)).find(Boolean);
    if (wrong) throw new ContentFlurryError("CF-AUTH004", { name, reason: wrong });
    if ((input.rules?.length ?? 0) > 100) throw new ContentFlurryError("CF-AUTH004", { name, reason: "it has too many rules" });
    const permissions = [...new Set([...always, ...input.permissions])];
    const clash = this.db.prepare("SELECT id FROM roles WHERE lower(name) = lower(?) AND id != ?").get(name, input.id ?? "");
    if (clash || (builtInRoles as readonly string[]).includes(name.toLowerCase()))
      throw new ContentFlurryError("CF-AUTH004", { name, reason: "another role already has that name" });
    const id = (input.id ?? `custom:${uuidv7()}`) as Role;
    if (input.id && !this.db.prepare("SELECT 1 FROM roles WHERE id = ?").get(input.id))
      throw new ContentFlurryError("CF-DOC001", { what: "role", id: input.id });
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO roles (id, name, description, permissions, rules, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, COALESCE(?5, '[]'), ?6, ?6)
           ON CONFLICT (id) DO UPDATE SET name = excluded.name, description = excluded.description,
             permissions = excluded.permissions, rules = COALESCE(?5, rules), updated_at = excluded.updated_at`,
        )
        .run(id, name, (input.description ?? "").trim().slice(0, 200), JSON.stringify(permissions), input.rules ? JSON.stringify(input.rules) : null, this.now());
      this.audit(p, input.id ? "role.update" : "role.create", id, `${input.id ? "Changed" : "Made"} the role ${name}: ${permissions.join(", ")}${input.rules?.length ? `; some: ${input.rules.map(ruleSummary).join("; ")}` : ""}`);
    });
    return id;
  }

  /** Delete a role nobody holds. */
  deleteRole(p: Principal, id: string): void {
    this.requireConfirmed(p, "roles:manage", "delete roles");
    const role = this.customRoles(p).find((r) => r.id === id);
    if (!role) throw new ContentFlurryError("CF-DOC001", { what: "role", id });
    const agent = this.db
      .prepare("SELECT p.id, p.name FROM role_holders h JOIN principals p ON p.id = h.holder WHERE h.role = ? AND p.kind = 'agent'")
      .get(id) as { id: string; name: string } | undefined;
    if (agent)
      throw new ContentFlurryError("CF-AUTH004", {
        name: role.name,
        reason: agent.id.startsWith(keyIdPrefix)
          ? `the key “${agent.name}” uses it; end that key on the Outside tools page first`
          : "Claude is limited to it; change that on the Claude page first",
      });
    if (role.groups)
      throw new ContentFlurryError("CF-AUTH004", {
        name: role.name,
        reason: `${role.groups} ${role.groups === 1 ? "group has" : "groups have"} it; take it out of ${role.groups === 1 ? "that group" : "those groups"} first`,
      });
    if (role.people)
      throw new ContentFlurryError("CF-AUTH004", {
        name: role.name,
        reason: `${role.people} ${role.people === 1 ? "person has" : "people have"} it; give them another role first`,
      });
    this.tx(() => {
      this.db.prepare("DELETE FROM roles WHERE id = ?").run(id);
      this.audit(p, "role.delete", id, `Deleted the role ${role.name}`);
    });
  }

  // ---------- people, invites and sessions ----------
  // Tokens are random and only their SHA-256 is stored, so a copy of the database (or a backup)
  // can't be used to sign in.

  /** Everyone who can sign in to the admin, with their sessions. Needs `principals:manage`. */
  people(p: Principal): Person[] {
    this.require(p, "principals:manage", "see who can sign in");
    const rows = this.db
      .prepare("SELECT id, name, created_at, paused_at, ends_at FROM principals WHERE kind = 'user' AND removed_at IS NULL ORDER BY created_at")
      .all() as { id: string; name: string; created_at: string; paused_at: string | null; ends_at: string | null }[];
    const sessions = this.db
      .prepare("SELECT principal_id, created_at, last_seen_at, device FROM sessions WHERE expires_at > ? ORDER BY last_seen_at DESC")
      .all(this.now()) as { principal_id: string; created_at: string; last_seen_at: string; device: string }[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      role: this.rolesOf(r.id)[0] ?? null,
      roles: this.rolesHeldBy(r.id),
      groups: this.groupsOf(r.id),
      createdAt: r.created_at,
      endsAt: r.ends_at,
      stopped: this.stopped(r),
      sessions: sessions
        .filter((s) => s.principal_id === r.id)
        .map((s) => ({ startedAt: s.created_at, lastSeenAt: s.last_seen_at, device: s.device })),
    }));
  }

  /**
   * Everyone with access, and when the site last saw them, for checking who still needs it. It reads
   * what's kept anyway (sign-ins, passkeys and the activity log), so nothing new is stored.
   */
  accessReview(p: Principal): { people: ReviewedPerson[]; quietDays: number; last: { at: string; by: string } | null } {
    const people = this.people(p);
    const seen = this.db.prepare(
      `SELECT max(at) AS at FROM (
         SELECT max(last_seen_at) AS at FROM sessions WHERE principal_id = ?1
         UNION ALL SELECT max(last_used_at) FROM passkeys WHERE principal_id = ?1
         UNION ALL SELECT max(at) FROM audit_log WHERE principal_id = ?1)`,
    );
    // No longer than the activity log goes back, or someone could look quiet only because it was cleared.
    const quietDays = Math.min(90, this.keepActivityDays);
    const since = new Date(Date.parse(this.now()) - quietDays * 86_400_000).toISOString();
    const last = this.db
      .prepare("SELECT at, principal_id FROM audit_log WHERE action = 'access.review' ORDER BY at DESC LIMIT 1")
      .get() as { at: string; principal_id: string } | undefined;
    return {
      people: people.map((person) => {
        const { at } = seen.get(person.id) as { at: string | null };
        return { ...person, lastActiveAt: at, quiet: person.createdAt < since && (at === null || at < since) };
      }),
      quietDays,
      last: last ? { at: last.at, by: last.principal_id } : null,
    };
  }

  /** Note in the activity log that someone went through who has access. */
  recordAccessReview(p: Principal): void {
    this.require(p, "principals:manage", "review who has access");
    this.audit(p, "access.review", "", "Reviewed who has access");
  }

  // ---------- groups ----------

  private groupsOf(principalId: string): { id: string; name: string }[] {
    return this.db
      .prepare("SELECT g.id, g.name FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.principal_id = ? ORDER BY g.name")
      .all(principalId) as { id: string; name: string }[];
  }

  private groupName(id: string): string {
    return (this.db.prepare("SELECT name FROM groups WHERE id = ?").get(id) as { name: string } | undefined)?.name ?? "";
  }

  private joinGroup(group: string, principalId: string): void {
    this.db.prepare("INSERT OR IGNORE INTO group_members (group_id, principal_id, added_at) VALUES (?, ?, ?)").run(group, principalId, this.now());
  }

  private leaveGroup(group: string, principalId: string): void {
    this.db.prepare("DELETE FROM group_members WHERE group_id = ? AND principal_id = ?").run(group, principalId);
  }

  private roleLabel(role: Role): string {
    if (isBuiltInRole(role)) return role;
    return (this.db.prepare("SELECT name FROM roles WHERE id = ?").get(role) as { name: string } | undefined)?.name ?? "a deleted role";
  }

  private describeAccess(roles: readonly Role[], groups: readonly string[]): string {
    return (
      [...byStrength(roles).map((r) => this.roleLabel(r)), ...groups.map((g) => `the group ${this.groupName(g)}`)].join(", ") || "no role"
    );
  }

  /**
   * What an invite still gives. A group may have been deleted since, or become a group of admins,
   * which only the owner can invite someone to.
   */
  private invitedTo(invite: { roles: string; group_ids: string; created_by: string }): { roles: Role[]; groups: string[] } {
    const byOwner = this.rolesOf(invite.created_by)[0] === "owner";
    return {
      roles: JSON.parse(invite.roles) as Role[],
      groups: (JSON.parse(invite.group_ids) as string[]).filter(
        (g) => this.groupName(g) && (byOwner || !this.rolesHeldBy(g).includes("admin")),
      ),
    };
  }

  /** The site's groups, with their roles and who's in them. */
  groups(p: Principal): Group[] {
    this.require(p, "principals:manage", "see the site's groups");
    const rows = this.db.prepare("SELECT id, name, description FROM groups ORDER BY name").all() as {
      id: string;
      name: string;
      description: string;
    }[];
    return rows.map((g) => ({
      ...g,
      roles: this.rolesHeldBy(g.id),
      members: this.db
        .prepare("SELECT p.id, p.name FROM group_members m JOIN principals p ON p.id = m.principal_id WHERE m.group_id = ? ORDER BY p.name")
        .all(g.id) as { id: string; name: string }[],
    }));
  }

  /** Only the owner decides who is an admin, so a group that has that role is the owner's to change. */
  private guardGroup(p: Principal, roles: readonly Role[], name: string): void {
    if (roles.includes("admin") && p.role !== "owner")
      throw new ContentFlurryError("CF-AUTH010", { name, reason: "only the owner can change a group of admins" });
  }

  /** Make or change a group. Its members get its roles, on top of their own, at their next request. */
  saveGroup(
    p: Principal,
    input: { id?: string; name: string; description?: string; roles: readonly Role[]; members: readonly string[] },
  ): string {
    this.requireConfirmed(p, "principals:manage", "make or change groups");
    const name = input.name.trim().slice(0, 60);
    const stop = (reason: string) => new ContentFlurryError("CF-AUTH010", { name: name || "(unnamed)", reason });
    if (!name) throw stop("it needs a name");
    const before = input.id ? this.groups(p).find((g) => g.id === input.id) : undefined;
    if (input.id && !before) throw new ContentFlurryError("CF-DOC001", { what: "group", id: input.id });
    const id = input.id ?? `group:${uuidv7()}`;
    if (this.db.prepare("SELECT 1 FROM groups WHERE lower(name) = lower(?) AND id != ?").get(name, id))
      throw stop("another group already has that name");
    const roles = [...new Set(input.roles)];
    if (!roles.length) throw stop("it needs at least one role");
    this.guardGroup(p, [...roles, ...(before?.roles ?? [])], name);
    for (const role of roles) this.checkRole(p, role, name);
    const had = new Set(before?.members.map((m) => m.id));
    const members = new Set(input.members);
    const joining = [...members].filter((m) => !had.has(m)).map((m) => this.userRow(m));
    const leaving = [...had].filter((m) => !members.has(m)).map((m) => this.userRow(m));
    for (const person of [...joining, ...leaving]) this.guardOwner(p, person, person.name);
    const owner = joining.find((m) => m.role === "owner");
    if (owner) throw stop(`${owner.name} owns the site and can already do everything`);
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO groups (id, name, description, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)
           ON CONFLICT (id) DO UPDATE SET name = excluded.name, description = excluded.description, updated_at = excluded.updated_at`,
        )
        .run(id, name, (input.description ?? "").trim().slice(0, 200), this.now());
      this.holdRoles(id, roles);
      this.audit(p, before ? "group.update" : "group.create", id, `${before ? "Changed" : "Made"} the group ${name}, with ${this.describeAccess(roles, [])}`);
      // Logged on each person, so it shows in their history and goes when they're erased.
      for (const person of joining) {
        this.joinGroup(id, person.id);
        this.audit(p, "person.role", person.id, `Added ${person.name} to the group ${name}`, `Added someone to the group ${name}`);
      }
      for (const person of leaving) {
        this.leaveGroup(id, person.id);
        this.audit(p, "person.role", person.id, `Took ${person.name} out of the group ${name}`, `Took someone out of the group ${name}`);
      }
    });
    return id;
  }

  /** Delete a group. Its members lose the roles it gave them, and keep their own. */
  deleteGroup(p: Principal, id: string): void {
    this.requireConfirmed(p, "principals:manage", "delete groups");
    const group = this.groups(p).find((g) => g.id === id);
    if (!group) throw new ContentFlurryError("CF-DOC001", { what: "group", id });
    this.guardGroup(p, group.roles, group.name);
    this.tx(() => {
      this.holdRoles(id, []);
      this.db.prepare("DELETE FROM group_members WHERE group_id = ?").run(id);
      this.db.prepare("DELETE FROM groups WHERE id = ?").run(id);
      this.audit(p, "group.delete", id, `Deleted the group ${group.name}`);
    });
  }

  /**
   * A one-time link token: a new person with these roles and groups (an invite), or `principalId` signing in again.
   * Valid for 7 days. Only the hash is kept, so it's shown once.
   */
  createInvite(p: Principal, input: { name: string; role?: Role; roles?: readonly Role[]; groups?: readonly string[]; principalId?: string; endsAt?: Date | null }): string {
    this.requireConfirmed(p, "principals:manage", "invite people");
    const name = input.name.trim().slice(0, 100);
    const roles = [...new Set(input.roles ?? (input.role ? [input.role] : []))];
    const groups = [...new Set(input.groups ?? [])];
    if (input.principalId) {
      const target = this.userRow(input.principalId);
      this.guardOwner(p, target, name || target.name);
    } else {
      this.checkAccessChoice(p, roles, groups, name || "Someone");
    }
    const ends = input.principalId ? null : this.endDate(input.endsAt, name || "Someone");
    const as = this.describeAccess(roles, groups);
    const token = randomBytes(32).toString("base64url");
    const expires = new Date(Date.parse(this.now()) + 7 * 86_400_000).toISOString();
    this.tx(() => {
      this.db
        .prepare(
          "INSERT INTO invites (id, principal_id, name, roles, group_ids, created_by, created_at, expires_at, access_ends_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(hashToken(token), input.principalId ?? null, name || "New person", JSON.stringify(input.principalId ? [] : roles), JSON.stringify(input.principalId ? [] : groups), p.id, this.now(), expires, ends);
      this.audit(
        p,
        input.principalId ? "person.signInLink" : "person.invite",
        // The invited name isn't logged: it belongs to someone who hasn't joined yet.
        input.principalId ?? "",
        input.principalId ? `Made a sign-in link for ${name || "someone"}` : `Invited someone as ${as}`,
        input.principalId ? "Made a sign-in link for someone" : `Invited someone as ${as}`,
      );
      // No names: a waiting message would outlive someone who is erased.
      if (input.principalId)
        this.tellOwner("access", {
          subject: "Someone was made a new sign-in link",
          text: "A one-time link was made so someone can sign in again. If that wasn't expected, open Activity to see who made it, and pause them.",
          path: "/admin/activity",
        });
    });
    return token;
  }

  /** What an unused, unexpired link is for, without using it. */
  inviteInfo(
    token: string,
  ): { name: string; roles: { id: Role; name?: string; description?: string }[]; groups: string[]; existing: boolean; endsAt: string | null } | null {
    const row = this.inviteRow(token);
    if (!row) return null;
    const given = this.invitedTo(row);
    const held = byStrength([...new Set([...given.roles, ...given.groups.flatMap((g) => this.rolesHeldBy(g))])]);
    return {
      name: row.name,
      // Whoever opens it isn't signed in yet, so they can't look the roles up themselves.
      roles: held.map((id) => ({
        id,
        ...(this.db.prepare("SELECT name, description FROM roles WHERE id = ?").get(id) as { name: string; description: string } | undefined),
      })),
      groups: given.groups.map((g) => this.groupName(g)),
      existing: Boolean(row.principal_id),
      endsAt: row.access_ends_at,
    };
  }

  /**
   * Use a link: creates the invited person (or finds the one signing in again) and starts a
   * session. Returns the session token for the cookie. A link works once.
   */
  acceptInvite(token: string, input: { name?: string; device?: string; ip?: string } = {}): { principal: Principal; session: string } {
    const row = this.inviteRow(token);
    if (!row) throw new ContentFlurryError("CF-AUTH002", {});
    let id = row.principal_id;
    let session = "";
    this.tx(() => {
      const used = this.db
        .prepare("UPDATE invites SET used_at = ? WHERE id = ? AND used_at IS NULL")
        .run(this.now(), row.id);
      if (used.changes !== 1) throw new ContentFlurryError("CF-AUTH002", {});
      if (!id) {
        id = `user:${uuidv7()}`;
        const name = (input.name ?? "").trim().slice(0, 100) || row.name;
        this.db
          .prepare("INSERT INTO principals (id, kind, name, grants, created_at, ends_at) VALUES (?, 'user', ?, '[]', ?, ?)")
          .run(id, name, this.now(), row.access_ends_at);
        const given = this.invitedTo(row);
        this.holdRoles(id, given.roles);
        for (const g of given.groups) this.joinGroup(g, id);
        const as = this.describeAccess(given.roles, given.groups);
        this.audit({ id, kind: "user", name }, "person.join", id, `${name} accepted an invite as ${as}`, `Accepted an invite as ${as}`);
        this.tellOwner("access", {
          subject: "Someone joined your site",
          text: "An invite was accepted, so someone new can sign in. Open People to see who, and what they can do.",
          path: "/admin/people",
        });
      }
      session = this.insertSession(id, input.device ?? "");
      this.recordSecurity({
        action: "signin.invite",
        principalId: id,
        target: id,
        summary: "Signed in with an invite or sign-in link",
        ...(input.ip ? { ip: input.ip } : {}),
      });
    });
    const principal = this.sessionPrincipal(session);
    if (!principal || !id) throw new ContentFlurryError("CF-AUTH002", {});
    return { principal, session };
  }

  /** Start a session for someone already signed in another way (the owner's Claude-opened link). */
  startSession(principalId: string, device = "", ip?: string, confirmed = true): string {
    let session = "";
    this.tx(() => {
      session = this.insertSession(principalId, device);
      if (!confirmed) this.db.prepare("UPDATE sessions SET verified_at = NULL WHERE id = ?").run(hashToken(session));
      this.recordSecurity({
        action: "signin.link",
        principalId,
        target: principalId,
        summary: `Signed in with a one-time link${device ? ` (${device})` : ""}`,
        ...(ip ? { ip } : {}),
      });
    });
    return session;
  }

  /** Who a session cookie belongs to, or null if it's unknown, expired, or the person was removed, paused or their access ended. */
  sessionPrincipal(token: string): Principal | null {
    if (!token) return null;
    const row = this.db
      .prepare(
        `SELECT s.id, s.principal_id, s.last_seen_at, p.kind, p.name FROM sessions s
         JOIN principals p ON p.id = s.principal_id
         WHERE s.id = ? AND s.expires_at > ? AND p.removed_at IS NULL AND p.paused_at IS NULL
           AND (p.ends_at IS NULL OR p.ends_at > ?)`,
      )
      .get(hashToken(token), this.now(), this.now()) as
      | { id: string; principal_id: string; last_seen_at: string; kind: string; name: string }
      | undefined;
    if (!row || row.kind !== "user") return null;
    // Note activity at most every few minutes, so browsing doesn't write on every request.
    if (Date.parse(this.now()) - Date.parse(row.last_seen_at) > 5 * 60_000)
      this.db.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").run(this.now(), row.id);
    const p = this.principal({ id: row.principal_id, kind: "user", name: row.name });
    return this.sessionIsFresh(token) ? p : { ...p, confirmed: false };
  }

  /** Names a session by whose it is and when it began, which stay the same when its token changes. */
  sessionName(token: string): string {
    const row = this.db.prepare("SELECT principal_id, created_at FROM sessions WHERE id = ?").get(hashToken(token)) as
      | { principal_id: string; created_at: string }
      | undefined;
    return row ? `${row.principal_id}:${row.created_at}` : "";
  }

  /**
   * Whether this session proved who it is recently (it was just started, or the person confirmed
   * with a passkey or an email code). Adding or removing a passkey needs it, so a stolen cookie
   * alone can't take over an account.
   */
  sessionIsFresh(token: string, minutes = confirmMinutes): boolean {
    const row = this.db.prepare("SELECT verified_at FROM sessions WHERE id = ?").get(hashToken(token)) as
      | { verified_at: string | null }
      | undefined;
    return Boolean(row?.verified_at && Date.parse(this.now()) - Date.parse(row.verified_at) < minutes * 60_000);
  }

  /**
   * Record that this session just proved who it is again, with one of its owner's passkeys. Returns
   * the session's new token: the old one stops working, so a copy someone stole earlier doesn't
   * become confirmed too.
   */
  confirmSession(token: string, passkeyId: string, counter: number): string {
    const next = randomBytes(32).toString("base64url");
    this.tx(() => {
      const row = this.db
        .prepare("SELECT s.principal_id FROM sessions s JOIN passkeys k ON k.principal_id = s.principal_id WHERE s.id = ? AND k.id = ?")
        .get(hashToken(token), passkeyId) as { principal_id: string } | undefined;
      if (!row) throw new ContentFlurryError("CF-AUTH002", {});
      this.db.prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?").run(counter, this.now(), passkeyId);
      this.db.prepare("UPDATE sessions SET id = ?, verified_at = ? WHERE id = ?").run(hashToken(next), this.now(), hashToken(token));
      this.recordSecurity({
        action: "signin.confirmed",
        principalId: row.principal_id,
        target: row.principal_id,
        summary: "Confirmed it's them with a passkey",
      });
    });
    return next;
  }

  /** The passkeys someone can sign in with. People see their own; managers see anyone's. */
  passkeys(p: Principal, principalId = p.id): PasskeyInfo[] {
    if (principalId !== p.id) this.require(p, "principals:manage", "see other people's passkeys");
    const rows = this.db
      .prepare("SELECT id, name, created_at, last_used_at FROM passkeys WHERE principal_id = ? ORDER BY created_at")
      .all(principalId) as { id: string; name: string; created_at: string; last_used_at: string | null }[];
    return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
  }

  /** Store a passkey the person just created. Only for themselves, and the admin checks freshness first. */
  addPasskey(p: Principal, key: NewPasskey): void {
    if (p.kind !== "user") throw new ContentFlurryError("CF-AUTH001", { principal: p.name, action: "add a passkey", permission: "a person's account" });
    this.tx(() => {
      this.db
        .prepare(
          "INSERT INTO passkeys (id, principal_id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(key.id, p.id, key.publicKey, key.counter, JSON.stringify(key.transports ?? []), key.name.slice(0, 100) || "Passkey", this.now());
      this.audit(p, "passkey.add", p.id, `Added a passkey (${key.name || "Passkey"})`, "Added a passkey");
    });
  }

  /** Remove one of your passkeys, or anyone's if you manage people (not the owner's, unless you are the owner). */
  removePasskey(p: Principal, id: string): void {
    const row = this.db.prepare("SELECT principal_id, name FROM passkeys WHERE id = ?").get(id) as
      | { principal_id: string; name: string }
      | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "passkey", id });
    if (row.principal_id !== p.id) {
      this.requireConfirmed(p, "principals:manage", "remove other people's passkeys");
      this.guardOwner(p, this.userRow(row.principal_id), row.principal_id);
    }
    this.tx(() => {
      this.db.prepare("DELETE FROM passkeys WHERE id = ?").run(id);
      this.audit(p, "passkey.remove", row.principal_id, `Removed a passkey (${row.name})`, "Removed a passkey");
    });
  }

  /**
   * The stored key for a sign-in attempt. Used before anyone is signed in, so it returns only what
   * checking a signature needs, and nothing for removed people.
   */
  passkeyForSignIn(id: string): { principalId: string; publicKey: string; counter: number; transports: string[] } | null {
    const row = this.db
      .prepare(
        `SELECT k.principal_id, k.public_key, k.counter, k.transports FROM passkeys k
         JOIN principals p ON p.id = k.principal_id WHERE k.id = ? AND p.removed_at IS NULL`,
      )
      .get(id) as { principal_id: string; public_key: string; counter: number; transports: string } | undefined;
    return row
      ? { principalId: row.principal_id, publicKey: row.public_key, counter: row.counter, transports: JSON.parse(row.transports) as string[] }
      : null;
  }

  /** After a verified passkey signature: keep its counter and start a session. */
  signInWithPasskey(id: string, counter: number, device = "", ip?: string): string {
    let session = "";
    this.tx(() => {
      const row = this.db.prepare("SELECT principal_id FROM passkeys WHERE id = ?").get(id) as
        | { principal_id: string }
        | undefined;
      if (!row) throw new ContentFlurryError("CF-AUTH002", {});
      this.db.prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?").run(counter, this.now(), id);
      session = this.insertSession(row.principal_id, device);
      this.recordSecurity({
        action: "signin.passkey",
        principalId: row.principal_id,
        target: row.principal_id,
        summary: `Signed in with a passkey${device ? ` (${device})` : ""}`,
        ...(ip ? { ip } : {}),
      });
    });
    return session;
  }

  /** Keep a record of a failed sign-in, without anything the attempt sent. */
  recordFailedSignIn(reason: string, ip?: string): void {
    this.recordSecurity({ action: "signin.failed", summary: reason, ...(ip ? { ip } : {}) });
  }

  /**
   * Record something that matters for security but isn't a change to content: a sign-in, a
   * sign-out, a refused or rate-limited request. Called by trusted core code only; nothing the
   * request sent is stored, and the address is shortened so it isn't personal data on its own.
   */
  recordSecurity(event: { action: string; summary: string; principalId?: string; forId?: string | undefined; target?: string; ip?: string }): void {
    const entry: ActivityEntry = {
      at: this.now(),
      principalId: event.principalId ?? "system:signin",
      ...(event.forId ? { forId: event.forId } : {}),
      action: event.action,
      target: (event.target ?? "").slice(0, 200),
      summary: event.summary.slice(0, 200),
      ip: event.ip ? shortIp(event.ip) : null,
    };
    this.db
      .prepare("INSERT INTO audit_log (id, at, principal_id, for_id, action, target, summary, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(uuidv7(), entry.at, entry.principalId, entry.forId ?? null, entry.action, entry.target, entry.summary, entry.ip);
    this.announce(entry);
  }

  /** Remove activity older than the site keeps it. Returns how many entries went. */
  pruneActivity(): number {
    const cutoff = new Date(Date.parse(this.now()) - this.keepActivityDays * 86_400_000).toISOString();
    return Number(this.db.prepare("DELETE FROM audit_log WHERE at < ?").run(cutoff).changes);
  }

  /** Delete sign-ins that have ended and links that were used or ran out. Returns how many went. */
  pruneSignIns(): number {
    const now = this.now();
    const sessions = this.db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now).changes;
    const invites = this.db.prepare("DELETE FROM invites WHERE used_at IS NOT NULL OR expires_at <= ?").run(now).changes;
    const old = new Date(Date.parse(now) - endedKeyDays * 86_400_000).toISOString();
    const keys = this.db.prepare("SELECT principal_id FROM api_keys WHERE expires_at <= ?").all(old) as { principal_id: string }[];
    this.tx(() => endKeys(this.db, keys.map((k) => k.principal_id), now));
    return Number(sessions) + Number(invites) + keys.length + this.members.prune() + this.comments.prune();
  }

  /** Sign out this one browser. */
  endSession(token: string, ip?: string): void {
    const hash = hashToken(token);
    const row = this.db.prepare("SELECT principal_id FROM sessions WHERE id = ?").get(hash) as
      | { principal_id: string }
      | undefined;
    this.db.prepare("DELETE FROM sessions WHERE id = ?").run(hash);
    if (row)
      this.recordSecurity({ action: "signout", principalId: row.principal_id, target: row.principal_id, summary: "Signed out", ...(ip ? { ip } : {}) });
  }

  /** Sign someone out on every device. Anyone may do it for themselves. */
  signOutEverywhere(p: Principal, principalId: string): void {
    if (principalId !== p.id) {
      this.require(p, "principals:manage", "sign other people out");
      this.guardOwner(p, this.userRow(principalId), principalId);
    }
    this.tx(() => {
      this.db.prepare("DELETE FROM sessions WHERE principal_id = ?").run(principalId);
      this.audit(p, "person.signOut", principalId, "Signed out everywhere");
    });
  }

  /**
   * Give someone exactly these roles and, if `groups` is there, put them in exactly these groups.
   * What they can do is everything any of their roles allows, from either source.
   */
  setAccess(p: Principal, principalId: string, access: { roles: readonly Role[]; groups?: readonly string[]; endsAt?: Date | null }): void {
    this.requireConfirmed(p, "principals:manage", "change people's roles and groups");
    const target = this.userRow(principalId);
    this.guardOwner(p, target, target.name);
    if (target.role === "owner")
      throw new ContentFlurryError("CF-AUTH003", { name: target.name, reason: "the owner can already do everything, and a site always needs one" });
    const now = this.groupsOf(principalId).map((g) => g.id);
    const roles = [...new Set(access.roles)];
    const groups = [...new Set(access.groups ?? now)];
    this.checkAccessChoice(p, roles, groups, target.name);
    const before = (this.db.prepare("SELECT ends_at FROM principals WHERE id = ?").get(principalId) as { ends_at: string | null }).ends_at;
    // A date that isn't changing may be in the past, so an ended account's roles can still be edited.
    const same = access.endsAt === undefined || (access.endsAt?.getTime() ?? null) === (before ? Date.parse(before) : null);
    const ends = same ? before : this.endDate(access.endsAt, target.name);
    this.tx(() => {
      this.db.prepare("UPDATE principals SET ends_at = ? WHERE id = ?").run(ends, principalId);
      this.holdRoles(principalId, roles);
      for (const g of now) if (!groups.includes(g)) this.leaveGroup(g, principalId);
      for (const g of groups) if (!now.includes(g)) this.joinGroup(g, principalId);
      const as = `${this.describeAccess(roles, groups)}${ends ? `, until ${ends.slice(0, 10)}` : ""}`;
      this.audit(p, "person.role", principalId, `Gave ${target.name} this access: ${as}`, `Gave someone this access: ${as}`);
    });
  }

  private endDate(date: Date | null | undefined, name: string): string | null {
    if (!date) return null;
    if (!(date.getTime() > this.clock().getTime()))
      throw new ContentFlurryError("CF-AUTH003", { name, reason: "the end date has to be today or later" });
    return date.toISOString();
  }

  /**
   * Stop someone for now, or open their account again with the roles they had. Pausing signs them
   * out, so a stolen sign-in doesn't come back with them. Like other ways to stop trouble, pausing
   * doesn't ask for a passkey; opening again gives access, so it does.
   */
  pausePerson(p: Principal, principalId: string, paused: boolean): void {
    const action = paused ? "pause someone's access" : "open someone's access again";
    if (paused) this.require(p, "principals:manage", action);
    else this.requireConfirmed(p, "principals:manage", action);
    const target = this.userRow(principalId);
    this.guardOwner(p, target, target.name);
    const stop = (reason: string) => new ContentFlurryError("CF-AUTH003", { name: target.name, reason });
    if (principalId === p.id) throw stop("you can't pause yourself");
    if (target.role === "owner") throw stop("a site always needs its owner");
    this.tx(() => {
      this.db.prepare("UPDATE principals SET paused_at = ? WHERE id = ?").run(paused ? this.now() : null, principalId);
      if (paused) this.db.prepare("DELETE FROM sessions WHERE principal_id = ?").run(principalId);
      this.audit(
        p,
        "person.pause",
        principalId,
        paused ? `Paused ${target.name}'s access` : `Opened ${target.name}'s access again`,
        paused ? "Paused someone's access" : "Opened someone's access again",
      );
    });
  }

  /** Remove someone: they're signed out everywhere and their links stop working. Their work stays. */
  removePerson(p: Principal, principalId: string): void {
    this.requireConfirmed(p, "principals:manage", "remove people");
    const target = this.userRow(principalId);
    this.guardOwner(p, target, target.name);
    if (principalId === p.id) throw new ContentFlurryError("CF-AUTH003", { name: target.name, reason: "you can't remove yourself" });
    this.tx(() => {
      this.db.prepare("UPDATE principals SET removed_at = ? WHERE id = ?").run(this.now(), principalId);
      this.db.prepare("DELETE FROM sessions WHERE principal_id = ?").run(principalId);
      this.db.prepare("DELETE FROM passkeys WHERE principal_id = ?").run(principalId);
      endKeys(this.db, keysMadeBy(this.db, principalId), this.now());
      this.db.prepare("DELETE FROM shares WHERE principal_id = ?").run(principalId);
      dropViews(this.db, principalId);
      this.db.prepare("DELETE FROM role_holders WHERE holder = ?").run(principalId);
      this.db.prepare("DELETE FROM group_members WHERE principal_id = ?").run(principalId);
      this.db.prepare("UPDATE invites SET used_at = ? WHERE principal_id = ? AND used_at IS NULL").run(this.now(), principalId);
      this.audit(p, "person.remove", principalId, `Removed ${target.name}`, "Removed a person");
    });
  }

  // ---------- saved views ----------

  /** The views of a list that a person has: their own, then the ones shared with everyone. */
  savedViews(p: Principal, type: string): SavedView[] {
    if (p.kind !== "user") return [];
    const rows = this.db
      .prepare("SELECT id, principal_id, name, query, shared FROM saved_views WHERE type = ? AND (principal_id = ? OR shared = 1) ORDER BY shared, id")
      .all(type, p.id) as { id: string; principal_id: string; name: string; query: string; shared: number }[];
    const manages = this.holds(p, "principals:manage");
    return rows.map((r) => ({ id: r.id, name: r.name, query: r.query, shared: r.shared === 1, mine: r.principal_id === p.id || manages }));
  }

  /** Keep a view. One of theirs with the same name is replaced. Opening it never shows more than the list itself would. */
  saveView(p: Principal, type: string, view: { name: string; query: string; shared: boolean }): void {
    this.typeDef(type);
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", { principal: p.name, action: "save a view", permission: "a person's account" });
    this.require(p, `content:read:${type}`, `read ${type}`);
    const name = view.name.replace(/\s+/g, " ").trim().slice(0, 60).trim();
    if (!name) throw new ContentFlurryError("CF-VIEW001");
    this.tx(() => {
      this.db.prepare("DELETE FROM saved_views WHERE type = ? AND principal_id = ? AND name = ?").run(type, p.id, name);
      const { n } = this.db.prepare("SELECT count(*) AS n FROM saved_views WHERE type = ? AND principal_id = ?").get(type, p.id) as { n: number };
      if (n >= mostViews) throw new ContentFlurryError("CF-VIEW002", { most: String(mostViews) });
      this.db
        .prepare("INSERT INTO saved_views (id, principal_id, type, name, query, shared) VALUES (?, ?, ?, ?, ?, ?)")
        .run(uuidv7(), p.id, type, name, view.query.slice(0, 1000), Number(view.shared));
    });
  }

  /** Your own, or a shared one if you manage people. One that's gone already is fine. */
  removeView(p: Principal, id: string): void {
    const row = this.db.prepare("SELECT principal_id, shared FROM saved_views WHERE id = ?").get(id) as { principal_id: string; shared: number } | undefined;
    if (!row) return;
    if (row.principal_id !== p.id) {
      // Someone else's own view isn't anyone's business.
      if (!row.shared) return;
      this.require(p, "principals:manage", "remove a view someone shared");
    }
    this.db.prepare("DELETE FROM saved_views WHERE id = ?").run(id);
  }

  // ---------- a person's own data ----------

  /** Anyone can see their own; only someone who manages people can see another person's. Never an agent. */
  private personRow(p: Principal, id: string, action: string) {
    if (p.kind !== "user" || p.id !== id) this.require(p, "principals:manage", action);
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", { principal: p.name, action, permission: "a person's account" });
    const row = this.db
      .prepare(
        `SELECT id, name, created_at, removed_at, ends_at, paused_at FROM principals WHERE id = ? AND kind = 'user'
         AND id NOT IN (SELECT principal_id FROM erasures)`,
      )
      .get(id) as
      | { id: string; name: string; created_at: string; removed_at: string | null; ends_at: string | null; paused_at: string | null }
      | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "person", id });
    return { ...row, role: this.rolesOf(id)[0] ?? null };
  }

  /** Everything the site holds about a person, and nothing about anyone else. */
  exportPerson(p: Principal, id: string): PersonExport {
    const row = this.personRow(p, id, "download someone's data");
    if (id !== p.id) this.requireConfirmed(p, "principals:manage", "download someone's data");
    const all = <T>(sql: string, ...args: string[]) => this.db.prepare(sql).all(...args) as T[];
    const activity = all<{ at: string; principal_id: string; action: string; target: string; summary: string; ip: string | null }>(
      "SELECT at, principal_id, action, target, summary, ip FROM audit_log WHERE principal_id = ? OR for_id = ? OR target = ? ORDER BY at",
      id,
      id,
      id,
    );
    const documents = all<{ id: string; type: string; status: string; created_at: string; updated_at: string; head: string }>(
      `SELECT id, type, status, created_at, updated_at, COALESCE(draft_version_id, published_version_id) AS head
       FROM documents WHERE created_by = ? ORDER BY created_at`,
      id,
    );
    const data: PersonExport = {
      exportedAt: this.now(),
      account: { id: row.id, name: row.name, publicName: this.publicName(id), roles: this.rolesHeldBy(id).map((r) => this.roleLabel(r)), groups: this.groupsOf(id).map((g) => g.name), createdAt: row.created_at, removedAt: row.removed_at, endsAt: row.ends_at, pausedAt: row.paused_at },
      passkeys: all<{ name: string; created_at: string; last_used_at: string | null }>(
        "SELECT name, created_at, last_used_at FROM passkeys WHERE principal_id = ? ORDER BY created_at",
        id,
      ).map((k) => ({ name: k.name, createdAt: k.created_at, lastUsedAt: k.last_used_at })),
      keys: all<{ name: string; created_at: string; expires_at: string; last_used_at: string | null }>(
        "SELECT p.name, k.created_at, k.expires_at, k.last_used_at FROM api_keys k JOIN principals p ON p.id = k.principal_id WHERE k.made_by = ? ORDER BY k.created_at",
        id,
      ).map((k) => ({ name: k.name, createdAt: k.created_at, expiresAt: k.expires_at, lastUsedAt: k.last_used_at })),
      webhooks: all<{ name: string; url: string; created_at: string }>(
        "SELECT name, url, created_at FROM webhooks WHERE made_by = ? ORDER BY created_at",
        id,
      ).map((w) => ({ name: w.name, url: w.url, createdAt: w.created_at })),
      sessions: all<{ device: string; created_at: string; last_seen_at: string; expires_at: string }>(
        "SELECT device, created_at, last_seen_at, expires_at FROM sessions WHERE principal_id = ? ORDER BY created_at",
        id,
      ).map((s) => ({ device: s.device, createdAt: s.created_at, lastSeenAt: s.last_seen_at, expiresAt: s.expires_at })),
      activity: activity.map((e) => ({
        at: e.at,
        action: e.action,
        // What they did to another person's account is about that person too, so it isn't spelled out.
        summary: e.action.startsWith("person.") && e.target !== id ? "Managed another person's account" : e.summary,
        address: e.principal_id === id ? e.ip : null,
      })),
      documents: documents.map((d) => ({
        id: d.id,
        type: d.type,
        status: d.status,
        createdAt: d.created_at,
        updatedAt: d.updated_at,
        // A download is no way around the fields their role hides.
        data: this.visible(this.fieldsOf(p, { id: d.id, type: d.type, created_by: id }).read, this.versionData(d.head)),
      })),
      edits: all<{ document_id: string; created_at: string }>(
        `SELECT v.document_id, v.created_at FROM versions v JOIN documents d ON d.id = v.document_id
         WHERE v.created_by = ? AND d.created_by != ? ORDER BY v.created_at`,
        id,
        id,
      ).map((v) => ({ documentId: v.document_id, at: v.created_at })),
      images: all<{ id: string; filename: string; alt: string; created_at: string }>(
        "SELECT id, filename, alt, created_at FROM media WHERE created_by = ? ORDER BY created_at",
        id,
      ).map((m) => ({ id: m.id, filename: m.filename, alt: m.alt, createdAt: m.created_at })),
      sharedWithThem: all<{ document_id: string; created_at: string }>(
        "SELECT document_id, created_at FROM shares WHERE principal_id = ? ORDER BY created_at",
        id,
      ).map((r) => ({ documentId: r.document_id, at: r.created_at })),
      savedViews: all<{ type: string; name: string; query: string; shared: number }>(
        "SELECT type, name, query, shared FROM saved_views WHERE principal_id = ? ORDER BY id",
        id,
      ).map((v) => ({ list: v.type, name: v.name, query: v.query, shared: v.shared === 1 })),
    };
    this.audit(p, "person.export", id, p.id === id ? "Downloaded their own data" : "Downloaded a person's data");
    return data;
  }

  /** People who were removed but not yet erased. */
  formerPeople(p: Principal): { id: string; name: string; removedAt: string }[] {
    this.require(p, "principals:manage", "see who was removed");
    const rows = this.db
      .prepare(
        `SELECT id, name, removed_at FROM principals WHERE kind = 'user' AND removed_at IS NOT NULL
         AND id NOT IN (SELECT principal_id FROM erasures) ORDER BY removed_at DESC`,
      )
      .all() as { id: string; name: string; removed_at: string }[];
    return rows.map((r) => ({ id: r.id, name: r.name, removedAt: r.removed_at }));
  }

  /** What a person made here, for choosing what happens to it. */
  personWork(p: Principal, id: string): PersonWork {
    this.require(p, "principals:manage", "see a person's work");
    this.personRow(p, id, "see a person's work");
    const rows = this.db
      .prepare(
        `SELECT id, type, published_version_id AS pub, deleted_at, COALESCE(draft_version_id, published_version_id) AS head
         FROM documents WHERE created_by = ? ORDER BY updated_at DESC`,
      )
      .all(id) as { id: string; type: string; pub: string | null; deleted_at: string | null; head: string }[];
    const images = this.db.prepare("SELECT count(*) AS n FROM media WHERE created_by = ?").get(id) as { n: number };
    return {
      documents: rows.map((r) => {
        const data = this.versionData(r.head);
        return {
          id: r.id,
          type: r.type,
          title: String(data[this.types[r.type]?.title ?? "title"] ?? data.name ?? r.type),
          live: Boolean(r.pub) && !r.deleted_at,
          trashed: Boolean(r.deleted_at),
        };
      }),
      images: images.n,
    };
  }

  /**
   * Erase a person: their name, sign-ins, passkeys and addresses go, and a placeholder stands where
   * their name was. `deleteDocuments` are the items of theirs to delete for good, with the images
   * they uploaded that nothing left uses; everything else stays under the placeholder (D-064).
   * Can't be undone, so AI agents never can, whatever their grants.
   */
  erasePerson(
    p: Principal,
    id: string,
    input: { choice: EraseChoice; deleteDocuments?: readonly string[] },
  ): { placeholder: string; documents: number; images: number } {
    this.requireConfirmed(p, "principals:manage", "erase a person's data");
    const row = this.personRow(p, id, "erase a person's data");
    this.guardOwner(p, row, row.name);
    const stop = (reason: string) => new ContentFlurryError("CF-AUTH005", { name: row.name, reason });
    if (id === p.id || row.role === "owner") throw stop("the owner's account, or your own, can't be erased here");
    if (!["asked", "agreed", "rights"].includes(input.choice)) throw stop("say what happens to their work first");
    const ids = [...new Set(input.choice === "asked" ? (input.deleteDocuments ?? []) : [])];
    const docs = ids.map((docId) => {
      const d = this.db.prepare("SELECT id, type, created_by FROM documents WHERE id = ?").get(docId) as
        | { id: string; type: string; created_by: string }
        | undefined;
      if (!d || d.created_by !== id) throw stop("one of the chosen items isn't theirs");
      return d;
    });
    // Deleting something another page still links to would break that page, so it's the owner's to fix.
    const gone = new Set(ids);
    const users = new Set(ids.flatMap((docId) => this.whereUsed(docId)).filter((u) => !gone.has(u)));
    if (users.size)
      throw stop(`${users.size} other ${users.size === 1 ? "item still links" : "items still link"} to work you chose to delete`);

    const at = this.now();
    let placeholder = "";
    let images: string[] = [];
    // Freed pages are overwritten, so deleted text can't be read back out of the database file.
    this.db.exec("PRAGMA secure_delete = ON");
    try {
      this.tx(() => {
        const n = (this.db.prepare("SELECT count(*) AS n FROM erasures").get() as { n: number }).n;
        placeholder = `Former member ${n + 1}`;
        purgeDocuments(this.db, ids);
        if (input.choice === "asked") images = this.unusedImagesOf(id);
        for (const m of images) this.db.prepare("DELETE FROM media WHERE id = ?").run(m);
        scrubPerson(this.db, id, placeholder, at);
        this.db
          .prepare("INSERT INTO erasures (principal_id, placeholder, at, documents, media) VALUES (?, ?, ?, ?, ?)")
          .run(id, placeholder, at, JSON.stringify(ids), JSON.stringify(images));
        const why = {
          asked: `their work was deleted at their request (${ids.length} items, ${images.length} images)`,
          agreed: "their work stays, with their agreement",
          rights: "their work stays, because the site holds the rights to it",
        }[input.choice];
        this.audit(p, "person.erase", id, `Erased ${placeholder}: ${why}`);
      });
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      this.db.exec("PRAGMA secure_delete = OFF");
    }
    this.removeImageFiles(images);
    for (const d of docs) this.emit(d.type, d.id);
    return { placeholder, documents: ids.length, images: images.length };
  }

  /** Images a person uploaded that no remaining document mentions, in any version. */
  private unusedImagesOf(id: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT m.id FROM media m WHERE m.created_by = ?
         AND NOT EXISTS (SELECT 1 FROM versions v WHERE instr(v.data, m.id) > 0)`,
      )
      .all(id) as { id: string }[];
    return rows.map((r) => r.id);
  }

  private removeImageFiles(ids: readonly string[]): void {
    if (this.mediaDir) for (const id of ids) rmSync(join(this.mediaDir, id), { recursive: true, force: true });
  }

  /** A restored backup can be older than an erasure, so every erasure is applied again. */
  private repeatErasures(): void {
    const rows = this.db.prepare("SELECT principal_id, placeholder, documents, media FROM erasures").all() as {
      principal_id: string;
      placeholder: string;
      documents: string;
      media: string;
    }[];
    for (const r of rows) {
      const images = JSON.parse(r.media) as string[];
      this.tx(() => {
        purgeDocuments(this.db, JSON.parse(r.documents) as string[]);
        for (const m of images) this.db.prepare("DELETE FROM media WHERE id = ?").run(m);
        scrubPerson(this.db, r.principal_id, r.placeholder, this.now());
      });
      this.removeImageFiles(images);
    }
  }

  private insertSession(principalId: string, device: string): string {
    const stopped = this.stoppedPerson(principalId);
    if (stopped)
      throw new ContentFlurryError("CF-AUTH012", {
        name: this.principal({ id: principalId, kind: "user", name: "" }).name,
        reason: stopped === "paused" ? "their access is paused" : "their access has ended",
      });
    const token = randomBytes(32).toString("base64url");
    const now = this.now();
    const expires = new Date(Date.parse(now) + sessionDays * 86_400_000).toISOString();
    this.db
      .prepare(
        "INSERT INTO sessions (id, principal_id, created_at, last_seen_at, expires_at, device, verified_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(hashToken(token), principalId, now, now, expires, device.slice(0, 200), now);
    return token;
  }

  private inviteRow(token: string) {
    if (!token) return undefined;
    const row = this.db
      .prepare("SELECT id, principal_id, name, roles, group_ids, created_by, access_ends_at FROM invites WHERE id = ? AND used_at IS NULL AND expires_at > ?")
      .get(hashToken(token), this.now()) as
      | { id: string; principal_id: string | null; name: string; roles: string; group_ids: string; created_by: string; access_ends_at: string | null }
      | undefined;
    // A link gives what its maker could give, so it ends with their access. Otherwise someone who got
    // into an admin's account could leave links behind that still work after it's closed.
    return row && this.holds(this.knownPerson(row.created_by), "principals:manage") ? row : undefined;
  }

  private userRow(id: string): { id: string; name: string; role: string | null } {
    const row = this.db
      .prepare("SELECT id, name FROM principals WHERE id = ? AND kind = 'user' AND removed_at IS NULL")
      .get(id) as { id: string; name: string } | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "person", id });
    return { ...row, role: this.rolesOf(id)[0] ?? null };
  }

  /** The owner is only changed by the owner, and admins only by the owner. */
  private guardOwner(p: Principal, target: { id: string; role: string | null }, name: string): void {
    if (target.id === p.id) return;
    if (target.role === "owner" || (target.role === "admin" && p.role !== "owner"))
      throw new ContentFlurryError("CF-AUTH003", { name, reason: `only the owner can change ${target.role === "owner" ? "the owner" : "an admin"}` });
  }

  /** Someone's new roles and groups: real ones, at least one, and nothing only the owner can give. */
  private checkAccessChoice(p: Principal, roles: readonly Role[], groups: readonly string[], name: string): void {
    if (!roles.length && !groups.length)
      throw new ContentFlurryError("CF-AUTH003", { name, reason: "they need at least one role or group" });
    for (const role of roles) this.checkRole(p, role, name);
    for (const g of groups) {
      if (!this.db.prepare("SELECT 1 FROM groups WHERE id = ?").get(g)) throw new ContentFlurryError("CF-DOC001", { what: "group", id: g });
      for (const role of this.rolesHeldBy(g)) if (role === "admin") this.checkRole(p, role, name);
    }
  }

  private checkRole(p: Principal, role: Role | undefined, name: string): void {
    const allowed: string[] = ["admin", "editor", "author", "contributor", "viewer"];
    const custom = role?.startsWith("custom:") && Boolean(this.db.prepare("SELECT 1 FROM roles WHERE id = ?").get(role));
    if (!role || (!allowed.includes(role) && !custom))
      throw new ContentFlurryError("CF-AUTH003", { name, reason: "that isn't a role people can be given" });
    if (role === "admin" && p.role !== "owner")
      throw new ContentFlurryError("CF-AUTH003", { name, reason: "only the owner can make someone an admin" });
  }

  /** Change what another principal (usually an agent) may do. Only principals with `principals:manage` can. */
  setGrants(
    p: Principal,
    principalId: string,
    grants: readonly Permission[],
    limits?: {
      /** Keep it within these roles, as a person holding them would be. Null for its usual reach. */
      roles: readonly Role[] | null;
      /** Which of `agentSwitches` are off. */
      off: readonly Permission[];
    },
  ): void {
    this.requireConfirmed(p, "principals:manage", "change what an AI agent is allowed to do");
    if (limits) this.checkLimits(principalId, limits);
    this.tx(() => {
      this.db.prepare("UPDATE principals SET grants = ? WHERE id = ?").run(JSON.stringify(grants), principalId);
      if (limits) {
        this.db
          .prepare("UPDATE principals SET reach = ?, switched_off = ? WHERE id = ?")
          .run(limits.roles ? "roles" : "usual", JSON.stringify(limits.off), principalId);
        this.holdRoles(principalId, limits.roles ?? []);
        const roles = limits.roles ? `Limited to ${this.describeAccess(limits.roles, [])}` : "Not limited to roles";
        this.audit(p, "principal.limits", principalId, `${roles}${limits.off.length ? `; switched off ${limits.off.join(", ")}` : ""}`);
      }
      // Its scheduled publishes were allowed under the old permissions, so they don't carry over.
      this.db.prepare("DELETE FROM schedules WHERE created_by = ?").run(principalId);
      this.audit(p, "principal.grants", principalId, `Set permissions to ${grants.join(", ") || "defaults"}`);
    });
  }

  private checkLimits(principalId: string, limits: { roles: readonly Role[] | null; off: readonly Permission[] }): void {
    const row = this.db.prepare("SELECT name FROM principals WHERE id = ? AND kind = 'agent'").get(principalId) as { name: string } | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "agent", id: principalId });
    const stop = (reason: string) => new ContentFlurryError("CF-AUTH003", { name: row.name, reason });
    if (limits.roles && !limits.roles.length) throw stop("choose at least one role to limit it to");
    for (const role of limits.roles ?? []) {
      const known = isBuiltInRole(role)
        ? role !== "owner" && role !== "admin"
        : this.db.prepare("SELECT 1 FROM roles WHERE id = ?").get(role);
      if (!known) throw stop("that isn't a role it can be limited to");
    }
    if (limits.off.some((o) => !agentSwitches.includes(o))) throw stop("that can't be switched off here");
    if (limits.off.includes("admin:open") && !this.ownerHasPasskey())
      throw stop("add a passkey on your account page before you stop Claude opening the admin, or you could be locked out");
  }

  /** Whether the owner can sign in without a link. */
  ownerHasPasskey(): boolean {
    return Boolean(
      this.db.prepare("SELECT 1 FROM passkeys k JOIN role_holders h ON h.holder = k.principal_id WHERE h.role = 'owner'").get(),
    );
  }

  /**
   * Stop an agent doing anything, or let it carry on with the limits it had. Like other ways to stop
   * trouble, pausing doesn't ask for a passkey; letting it carry on does.
   */
  pauseAgent(p: Principal, principalId: string, paused: boolean): void {
    const action = paused ? "pause an AI agent" : "let an AI agent carry on";
    if (paused) this.require(p, "principals:manage", action);
    else this.requireConfirmed(p, "principals:manage", action);
    this.tx(() => {
      const done = this.db
        .prepare("UPDATE principals SET paused_at = ? WHERE id = ? AND kind = 'agent'")
        .run(paused ? this.now() : null, principalId);
      if (!done.changes) throw new ContentFlurryError("CF-DOC001", { what: "agent", id: principalId });
      if (paused) this.db.prepare("DELETE FROM schedules WHERE created_by = ?").run(principalId);
      this.audit(p, "principal.pause", principalId, paused ? "Paused Claude, and cancelled what it had scheduled" : "Let Claude carry on");
    });
  }

  /** Whether an agent may open the admin signed in as the owner: only when it's the owner it works for. */
  mayOpenAdmin(p: Principal): boolean {
    return p.for !== undefined && this.holds(p, "admin:open") && this.rolesOf(p.for.id)[0] === "owner";
  }

  // ---------- plugins ----------

  /** State of every plugin the site has seen. Anyone who manages principals can see it. */
  plugins(p: Principal): PluginState[] {
    this.require(p, "principals:manage", "see plugins");
    return (this.db.prepare("SELECT * FROM plugins ORDER BY name").all() as unknown as PluginRow[]).map(toPluginState);
  }

  /** Store a complete set of theme files as a new version. It changes nothing until the owner switches to it. */
  proposeTheme(
    p: Principal,
    files: Record<string, string>,
    note: string,
    from: { base?: ThemeBase | undefined; replaces?: string | undefined; source?: PluginSource | undefined } = {},
  ): ThemeVersion {
    this.require(p, "theme:propose", "propose theme changes");
    const id = uuidv7();
    const at = this.now();
    this.tx(() => {
      this.db
        .prepare("INSERT INTO theme_versions (id, files, note, status, created_by, created_at, base, replaces, source) VALUES (?, ?, ?, 'proposed', ?, ?, ?, ?, ?)")
        .run(
          id,
          JSON.stringify(files),
          note,
          p.id,
          at,
          from.base ? JSON.stringify(from.base) : null,
          from.replaces ?? null,
          from.source ? JSON.stringify(from.source) : null,
        );
      this.audit(p, "theme.propose", `theme:${id}`, `Proposed a theme change: ${note}`);
    });
    return {
      id,
      note,
      status: "proposed",
      createdBy: p.id,
      createdAt: at,
      files,
      base: from.base ?? null,
      replaces: from.replaces ?? null,
      source: from.source ?? null,
    };
  }

  /** Theme versions, newest first, without their files. */
  themeVersions(p: Principal): Omit<ThemeVersion, "files" | "base" | "source">[] {
    this.require(p, "theme:propose", "see theme versions");
    const rows = this.db
      .prepare("SELECT id, note, status, created_by, created_at, replaces FROM theme_versions ORDER BY id DESC LIMIT 100")
      .all() as unknown as ThemeRow[];
    return rows.map((r) => ({ id: r.id, note: r.note, status: r.status, createdBy: r.created_by, createdAt: r.created_at, replaces: r.replaces }));
  }

  themeVersion(p: Principal, id: string): ThemeVersion {
    this.require(p, "theme:propose", "see theme versions");
    const row = this.db.prepare("SELECT * FROM theme_versions WHERE id = ?").get(id) as ThemeRow | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "theme version", id });
    return toThemeVersion(row);
  }

  /** The theme version in use, or null for the theme folder named in the config. For the site itself. */
  activeTheme(): ThemeVersion | null {
    const row = this.db.prepare("SELECT * FROM theme_versions WHERE status = 'active'").get() as ThemeRow | undefined;
    return row ? toThemeVersion(row) : null;
  }

  /**
   * Switch the live site to a theme version, or back to the theme folder with `null`. Only the owner
   * can: agents propose, people decide (invariant 9). Earlier versions stay, so this is also the rollback.
   * The first time a version from npm is used, it's someone who manages the site, with their passkey.
   */
  useTheme(p: Principal, id: string | null): void {
    this.require(p, "theme:activate", "switch the site's theme");
    const source = id ? this.themeVersion(p, id).source : null;
    if (source) this.mayUseNpmTheme(p, source);
    this.tx(() => {
      if (source) {
        this.db.prepare("UPDATE npm_themes SET listed = 0 WHERE package = ?").run(source.package);
        this.db.prepare("UPDATE npm_themes SET approved = 1, listed = 1 WHERE package = ? AND version = ?").run(source.package, source.version);
      }
      this.db.prepare("UPDATE theme_versions SET status = 'retired' WHERE status = 'active'").run();
      if (id) this.db.prepare("UPDATE theme_versions SET status = 'active' WHERE id = ?").run(id);
      this.audit(p, "theme.use", `theme:${id ?? "original"}`, id ? `Switched the site to theme version ${id}` : "Switched the site back to its original theme");
      this.notify("site.theme_changed", { version: id });
    });
    for (const listener of this.themeListeners) listener(this.activeTheme());
  }

  /** Called after the owner switches theme versions, with the version now in use (null: the theme folder). */
  onThemeChange(listener: (version: ThemeVersion | null) => void): () => void {
    this.themeListeners.add(listener);
    return () => this.themeListeners.delete(listener);
  }

  /** Refuse now if `p` may not look for themes on npm. Asking npm is for people, never for Claude. */
  mayLookForThemes(p: Principal): void {
    this.peopleManaging(p, "look for themes on npm");
    this.require(p, "theme:propose", "look for themes on npm");
  }

  /**
   * Refuse now, before anything is stored, if `p` may not put this version from npm in use. The first
   * time, it's code from outside that nobody here agreed to yet, so it always asks for a passkey.
   */
  mayUseNpmTheme(p: Principal, source: PluginSource): void {
    this.require(p, "theme:activate", "switch the site's theme");
    const row = this.db.prepare("SELECT approved FROM npm_themes WHERE package = ? AND version = ?").get(source.package, source.version) as
      | { approved: number }
      | undefined;
    if (row?.approved) return;
    this.peopleManaging(p, "use a theme from npm");
    this.confirmed(p, "use a theme from npm");
  }

  /** Remember a version of a theme npm has, so what's used later is what was shown. */
  keepNpmTheme(found: NpmTheme): void {
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO npm_themes (package, version, files, fonts, about, looked_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (package, version) DO UPDATE SET about = excluded.about, looked_at = excluded.looked_at`,
        )
        .run(found.package, found.version, JSON.stringify(found.files), JSON.stringify(found.fonts), JSON.stringify(found.about), this.now());
      // Ones that were only looked at are forgotten after a day, except the newest of a theme the site has.
      const dayAgo = new Date(this.clock().getTime() - 86_400_000).toISOString();
      this.db
        .prepare(
          `DELETE FROM npm_themes AS t WHERE looked_at < ? AND listed = 0
           AND NOT EXISTS (SELECT 1 FROM theme_versions v WHERE v.source IS NOT NULL
             AND json_extract(v.source, '$.package') = t.package AND json_extract(v.source, '$.version') = t.version)
           AND NOT (EXISTS (SELECT 1 FROM npm_themes l WHERE l.package = t.package AND l.listed = 1)
             AND t.looked_at = (SELECT max(looked_at) FROM npm_themes n WHERE n.package = t.package))`,
        )
        .run(dayAgo);
    });
  }

  /** A theme from npm: one version of it, or the one npm had when someone last looked. */
  npmTheme(name: string, version?: string): NpmTheme | null {
    const row = (
      version === undefined
        ? this.db.prepare("SELECT * FROM npm_themes WHERE package = ? ORDER BY looked_at DESC, rowid DESC LIMIT 1").get(name)
        : this.db.prepare("SELECT * FROM npm_themes WHERE package = ? AND version = ?").get(name, version)
    ) as NpmThemeRow | undefined;
    return row ? toNpmTheme(row) : null;
  }

  /** The themes from npm this site has, each in the version it last used. */
  npmThemes(): NpmTheme[] {
    return (this.db.prepare("SELECT * FROM npm_themes WHERE listed = 1 ORDER BY package").all() as unknown as NpmThemeRow[]).map(toNpmTheme);
  }

  /** Take a theme from npm off the Theme page. Its versions and settings stay, so it can come back. */
  removeNpmTheme(p: Principal, name: string): void {
    this.peopleManaging(p, "remove a theme");
    this.require(p, "theme:activate", "remove a theme");
    if (this.activeTheme()?.source?.package === name) throw new ContentFlurryError("CF-THM011", { name });
    this.tx(() => {
      const { changes } = this.db.prepare("UPDATE npm_themes SET listed = 0 WHERE package = ? AND listed = 1").run(name);
      if (changes) this.audit(p, "theme.remove", `theme:${name}`, `Removed the theme ${name}`);
    });
  }

  /** Refuse now, before anything is stored, if `p` may not change plugins or hasn't just confirmed it's them. */
  mayChangePlugins(p: Principal, action: string): void {
    this.requireConfirmed(p, "principals:manage", action);
  }

  /** Store a plugin's complete source as a new version. It changes nothing until the owner switches to it. */
  proposePlugin(
    p: Principal,
    name: string,
    files: Record<string, string>,
    note: string,
    from: { base?: ThemeBase | undefined; replaces?: string | undefined; source?: PluginSource | undefined } = {},
  ): PluginVersion {
    this.require(p, "plugin:propose", "propose plugin changes");
    const id = uuidv7();
    const at = this.now();
    this.tx(() => {
      this.db
        .prepare("INSERT INTO plugin_versions (id, name, files, note, status, created_by, created_at, base, replaces, source) VALUES (?, ?, ?, ?, 'proposed', ?, ?, ?, ?, ?)")
        .run(id, name, JSON.stringify(files), note, p.id, at, from.base ? JSON.stringify(from.base) : null, from.replaces ?? null, from.source ? JSON.stringify(from.source) : null);
      this.audit(p, "plugin.propose", `plugin:${name}`, `Proposed a change to plugin ${name}: ${note}`);
    });
    return { id, name, note, status: "proposed", createdBy: p.id, createdAt: at, files, base: from.base ?? null, replaces: from.replaces ?? null, source: from.source ?? null };
  }

  /** Refuse now if `p` may not look for plugins on npm. Asking npm is for people, never for Claude. */
  mayLookForPlugins(p: Principal): void {
    this.peopleManaging(p, "look for plugins on npm");
  }

  /** Remember the newest version npm has of a plugin, so what's added later is what was shown. */
  keepNpmPlugin(found: NpmPlugin): void {
    // Ones that were only looked at are forgotten after a day.
    const inUse = new Set(this.activePluginVersions().flatMap((v) => v.source?.package ?? []));
    const dayAgo = new Date(this.clock().getTime() - 86_400_000).toISOString();
    const old = this.db.prepare("SELECT package FROM npm_plugins WHERE looked_at < ?").all(dayAgo) as { package: string }[];
    for (const row of old)
      if (!inUse.has(row.package)) this.db.prepare("DELETE FROM npm_plugins WHERE package = ?").run(row.package);
    this.db
      .prepare("INSERT OR REPLACE INTO npm_plugins (package, version, files, about, looked_at) VALUES (?, ?, ?, ?, ?)")
      .run(found.package, found.version, JSON.stringify(found.files), JSON.stringify(found.about), this.now());
  }

  npmPlugin(name: string): (NpmPlugin & { lookedAt: string }) | null {
    const row = this.db.prepare("SELECT * FROM npm_plugins WHERE package = ?").get(name) as
      | { package: string; version: string; files: string; about: string; looked_at: string }
      | undefined;
    return row
      ? {
          package: row.package,
          version: row.version,
          files: JSON.parse(row.files) as NpmPlugin["files"],
          about: JSON.parse(row.about) as NpmPlugin["about"],
          lookedAt: row.looked_at,
        }
      : null;
  }

  /** Whether anything of a type is stored, even when nothing on the site knows the type any more. */
  holdsAny(type: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM documents WHERE type = ? LIMIT 1").get(type));
  }

  /** Plugin versions, newest first, without their files. */
  pluginVersions(p: Principal): Omit<PluginVersion, "files" | "base" | "source">[] {
    this.require(p, "plugin:propose", "see plugin versions");
    const rows = this.db
      .prepare("SELECT id, name, note, status, created_by, created_at, replaces FROM plugin_versions ORDER BY id DESC LIMIT 200")
      .all() as unknown as PluginVersionRow[];
    return rows.map((r) => ({ id: r.id, name: r.name, note: r.note, status: r.status, createdBy: r.created_by, createdAt: r.created_at, replaces: r.replaces }));
  }

  pluginVersion(p: Principal, id: string): PluginVersion {
    this.require(p, "plugin:propose", "see plugin versions");
    const row = this.db.prepare("SELECT * FROM plugin_versions WHERE id = ?").get(id) as PluginVersionRow | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "plugin version", id });
    return toPluginVersion(row);
  }

  /** The versions in use, one per plugin at most. For the site itself, at start. */
  activePluginVersions(): PluginVersion[] {
    const rows = this.db.prepare("SELECT * FROM plugin_versions WHERE status = 'active'").all() as unknown as PluginVersionRow[];
    return rows.map(toPluginVersion);
  }

  /**
   * The last version used of each plugin that isn't on a version now: ones that were removed, and
   * ones back on their folder. For the site itself, which still needs a removed plugin's types to
   * keep what it stored readable for the owner and away from AI agents.
   */
  removedPluginVersions(): PluginVersion[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM plugin_versions WHERE id IN (
           SELECT max(id) FROM plugin_versions WHERE status = 'retired'
             AND name NOT IN (SELECT name FROM plugin_versions WHERE status = 'active') GROUP BY name)`,
      )
      .all() as unknown as PluginVersionRow[];
    return rows.map(toPluginVersion);
  }

  /**
   * Take a plugin off the site. Its versions and what it stored stay; what the owner allowed it is
   * forgotten, so adding it again asks again. Never asks for a passkey, like turning one off.
   */
  async removePlugin(p: Principal, name: string): Promise<void> {
    this.require(p, "principals:manage", "remove plugins");
    this.tx(() => {
      this.db.prepare("UPDATE plugin_versions SET status = 'retired' WHERE status = 'active' AND name = ?").run(name);
      this.db.prepare("DELETE FROM plugins WHERE name = ?").run(name);
      this.db.prepare("DELETE FROM plugin_jobs WHERE plugin = ?").run(name);
      this.db.prepare("DELETE FROM plugin_schedules WHERE plugin = ?").run(name);
      this.db.prepare("DELETE FROM plugin_services WHERE plugin = ?").run(name);
      this.db.prepare("DELETE FROM plugin_calls WHERE plugin = ?").run(name);
      this.audit(p, "plugin.remove", `plugin:${name}`, `Removed plugin ${name}. What it stored is kept`);
    });
    for (const listener of this.pluginListeners) await listener(name, null);
    this.emitTags([`plugin:${name}`, "plugins"]);
  }

  /**
   * Switch a plugin to a version, or back to its folder with `null`. Only someone who manages
   * plugins can (the owner). Earlier versions stay, so this is also the rollback.
   */
  async usePluginVersion(p: Principal, name: string, id: string | null): Promise<void> {
    this.requireConfirmed(p, "principals:manage", "switch plugin versions");
    if (id && this.pluginVersion(p, id).name !== name) {
      throw new ContentFlurryError("CF-DOC001", { what: `version of plugin ${name}`, id });
    }
    this.tx(() => {
      this.db.prepare("UPDATE plugin_versions SET status = 'retired' WHERE status = 'active' AND name = ?").run(name);
      if (id) this.db.prepare("UPDATE plugin_versions SET status = 'active' WHERE id = ?").run(id);
      this.audit(p, "plugin.use", `plugin:${name}`, id ? `Switched plugin ${name} to version ${id}` : `Switched plugin ${name} back to its folder`);
    });
    const version = id ? this.pluginVersion(p, id) : null;
    for (const listener of this.pluginListeners) await listener(name, version);
    // After the swap, so no page is cached with the old version's output.
    this.emitTags([`plugin:${name}`, "plugins"]);
  }

  /** Back up the database and media now. Automatic backups run as the system principal. */
  backup(p: Principal, reason: BackupReason = "manual"): BackupInfo {
    this.require(p, "site:backup", "back up the site");
    const info = createBackup(this.db, this.backupDirs(), reason, this.clock());
    this.audit(p, "site.backup", `backup:${info.name}`, `Backed up the site (${info.documents} documents, ${info.mediaFiles} files)`);
    if (reason !== "manual") pruneBackups(this.backupDirs().backupDir);
    return info;
  }

  /**
   * Bring what's saved in line with the types in the site's settings file: a field that says
   * `renamedFrom` gets what was under its old name, and a value that only needs another shape gets
   * it (D-135). It backs up the site first. Returns how many items changed. Called at start and
   * after a restore, and does nothing when the types are the same as last time.
   */
  fitContent(): number {
    const own = Object.fromEntries(this.ownTypes.map((t) => [t, this.typeDef(t)] as const));
    const shape = JSON.stringify(
      Object.entries(own).map(([t, def]) => [t, Object.entries(def.fields).map(([n, f]) => [n, f.kind, "many" in f && f.many, f.renamedFrom])]),
    );
    const seen = this.db.prepare("SELECT shape FROM fitted_types WHERE id = 1").get() as { shape: string } | undefined;
    if (seen?.shape === shape) return 0;
    const changes = Object.entries(own).flatMap(([t, def]) => outdated(this.db, t, def));
    if (changes.length && this.backupDir) this.backup(fitJob, "before-change");
    const items = new Set(changes.map((c) => c.documentId)).size;
    this.tx(() => {
      for (const { id, documentId, data } of changes) {
        this.db.prepare("UPDATE versions SET data = ? WHERE id = ?").run(JSON.stringify(data), id);
        this.db.prepare("DELETE FROM refs WHERE from_version_id = ?").run(id);
        this.insertRefs(documentId, id, data);
      }
      for (const [t, def] of Object.entries(own)) {
        const names = new Map(renames(def));
        if (names.size) renameInRules(this.db, t, names);
      }
      this.db.prepare("INSERT OR REPLACE INTO fitted_types (id, shape) VALUES (1, ?)").run(shape);
      if (items) this.audit(fitJob, "types.fit", "types", `Moved what ${items} ${items === 1 ? "item" : "items"} had to the content types' new fields`);
    });
    if (items) this.emitTags(["*"]);
    return items;
  }

  /** What's saved and has no place in the site's types any more, for whoever manages the site. */
  misfits(p: Principal): Misfit[] {
    this.peopleManaging(p, "see what doesn't fit the site's content types");
    const own = Object.fromEntries(this.ownTypes.map((t) => [t, this.typeDef(t)] as const));
    return misfits(this.db, own, new Set(Object.keys(this.types)));
  }

  backups(p: Principal): BackupInfo[] {
    this.require(p, "site:backup", "see the site's backups");
    return listBackups(this.backupDirs().backupDir);
  }

  /** Take the daily backup if the newest one is a day old or more. Returns it, or null if none was due. */
  backupIfDue(): BackupInfo | null {
    if (!this.backupDir) return null;
    try {
      const last = listBackups(this.backupDir)[0]?.createdAt;
      if (last && this.clock().getTime() - Date.parse(last) < 86_400_000) return null;
      const info = this.backup(backupJob, "daily");
      this.backupFailing = false;
      return info;
    } catch (err) {
      // It's tried again every hour, so only the first failure is worth a message.
      if (!this.backupFailing) {
        this.notify("site.backup_failed", {});
        this.tellOwner("problem", {
          subject: "The daily backup didn't work",
          text: "Your site couldn't make today's backup. It tries again every hour. Open Backups to make one yourself and see what's wrong.",
          path: "/admin/backups",
        });
      }
      this.backupFailing = true;
      throw err;
    }
  }

  /**
   * Put the site back as it was in a backup. A backup of the current state is taken first, so a
   * restore can itself be undone. Never available to AI agents, whatever their grants.
   */
  async restore(p: Principal, name: string): Promise<BackupInfo> {
    this.requireConfirmed(p, "site:restore", "restore a backup");
    const safety = this.backup(p, "before-restore");
    const pluginsBefore = new Set(this.activePluginVersions().map((v) => v.name));
    restoreBackup(this.db, this.backupDirs(), name);
    // What was in the trash back then gets its full time again, instead of going within the hour.
    this.db.prepare("UPDATE documents SET deleted_at = ? WHERE deleted_at IS NOT NULL").run(this.now());
    this.prefixes = null;
    this.repeatErasures();
    this.settleOldMedia();
    this.setPluginTypes(Object.fromEntries(this.pluginDefs));
    this.fitContent();
    this.db.exec("DELETE FROM search");
    this.indexAll();
    this.audit(p, "site.restore", `backup:${name}`, `Restored the backup from ${name}; the state before is backup ${safety.name}`);
    for (const listener of this.themeListeners) listener(this.activeTheme());
    const active = this.activePluginVersions();
    for (const name of new Set([...pluginsBefore, ...active.map((v) => v.name)])) {
      const version = active.find((v) => v.name === name) ?? null;
      for (const listener of this.pluginListeners) await listener(name, version);
    }
    this.emitTags(["*"]);
    return safety;
  }

  // ---------- new versions of ContentFlurry (D-098) ----------

  /** Whether the site looks for new versions, and what it found last. */
  updateCheck(p: Principal): UpdateCheck {
    this.peopleManaging(p, "see updates");
    const row = this.db.prepare("SELECT wanted, checked_at, latest, problem FROM update_check WHERE id = 1").get() as
      | { wanted: number | null; checked_at: string | null; latest: string | null; problem: string | null }
      | undefined;
    return {
      wanted: row?.wanted == null ? null : row.wanted === 1,
      checkedAt: row?.checked_at ?? null,
      latest: row?.latest ? (JSON.parse(row.latest) as NewRelease) : null,
      problem: row?.problem ?? null,
    };
  }

  setUpdateCheck(p: Principal, wanted: boolean): void {
    this.peopleManaging(p, "choose whether to check for new versions");
    this.tx(() => {
      this.db
        .prepare("INSERT INTO update_check (id, wanted) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET wanted = excluded.wanted")
        .run(wanted ? 1 : 0);
      this.audit(p, "updates.check", "updates", wanted ? "Turned on checking for new versions" : "Turned off checking for new versions");
    });
  }

  /** Whether this person may install `version`, which has to be the one npm last offered. */
  mayUpdate(p: Principal, version: string, running: string): void {
    this.peopleManaging(p, "update ContentFlurry");
    this.require(p, "site:backup", "update ContentFlurry");
    this.confirmed(p, "update ContentFlurry");
    const latest = this.updateCheck(p).latest;
    if (latest?.version !== version || !olderVersion(running, version))
      throw new ContentFlurryError("CF-UPD003", { reason: `ContentFlurry ${version} isn't the newest version this site knows of` });
    if (latest.node && olderVersion(process.versions.node, latest.node))
      throw new ContentFlurryError("CF-UPD003", { reason: `it needs Node.js ${latest.node} or newer, and this server has ${process.versions.node}` });
    this.audit(p, "updates.install", "updates", `Started the update from ContentFlurry ${running} to ${version}`);
  }

  /** When the site last looked (0 for never), or null if nobody asked it to. For the site itself. */
  updateCheckDue(): number | null {
    const row = this.db.prepare("SELECT wanted, checked_at FROM update_check WHERE id = 1").get() as
      | { wanted: number | null; checked_at: string | null }
      | undefined;
    if (row?.wanted !== 1) return null;
    return row.checked_at ? Date.parse(row.checked_at) : 0;
  }

  /** Remember what a look found. After one that didn't work, what was found before stays. */
  keepUpdateCheck(found: NewRelease | { problem: string }): void {
    const save = (set: string, ...values: (string | null)[]) => {
      this.db.exec("INSERT OR IGNORE INTO update_check (id) VALUES (1)");
      this.db.prepare(`UPDATE update_check SET ${set} WHERE id = 1`).run(...values);
    };
    if ("problem" in found) save("problem = ?", found.problem);
    else save("latest = ?, checked_at = ?, problem = NULL", JSON.stringify(found), this.now());
  }

  // ---------- content delivery network (D-129) ----------

  private cdnRow() {
    return this.db.prepare("SELECT zone, token, problem FROM cdn_settings WHERE id = 1").get() as { zone: string; token: string; problem: string | null } | undefined;
  }

  /** People who manage the site, and only once they've confirmed it's them. */
  mayChangeCdn(p: Principal): void {
    this.peopleManaging(p, "set up Cloudflare");
    this.confirmed(p, "set up Cloudflare");
  }

  /** How Cloudflare is set up, without the token, or null while it's off. */
  cdn(p: Principal): { zone: string; problem: string | null } | null {
    this.peopleManaging(p, "see how Cloudflare is set up");
    const row = this.cdnRow();
    return row ? { zone: row.zone, problem: row.problem } : null;
  }

  /** What to try before saving. An empty token means the saved one, which only ever goes to Cloudflare. */
  cdnToTry(p: Principal, siteSecret: string, input: CdnAccount): CdnAccount {
    this.mayChangeCdn(p);
    const stop = (reason: string) => new ContentFlurryError("CF-CDN001", { reason });
    const zone = input.zone.trim().toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(zone)) throw stop("the Zone ID has 32 characters, only numbers and the letters a to f");
    const row = this.cdnRow();
    const token = input.token.trim() || (row && openPassword(siteSecret, row.token, "cdn-token")) || "";
    if (!token) throw stop(row ? "paste the token again, because the saved one can't be read" : "it needs the token");
    if (!/^[\w-]{20,200}$/.test(token)) throw stop("that isn't a whole token. It has only letters, numbers, dashes and underscores");
    return { zone, token };
  }

  saveCdn(p: Principal, siteSecret: string, input: CdnAccount): void {
    const { zone, token } = this.cdnToTry(p, siteSecret, input);
    const before = this.cdnRow();
    this.tx(() => {
      this.db.prepare("INSERT OR REPLACE INTO cdn_settings (id, zone, token) VALUES (1, ?, ?)").run(zone, sealPassword(siteSecret, token, "cdn-token"));
      this.audit(p, "cdn.save", "cdn", before ? "Changed how Cloudflare is set up" : "Let Cloudflare keep copies of pages");
    });
  }

  removeCdn(p: Principal): void {
    this.peopleManaging(p, "turn Cloudflare off");
    this.tx(() => {
      this.db.exec("DELETE FROM cdn_settings");
      this.audit(p, "cdn.remove", "cdn", "Stopped letting Cloudflare keep copies of pages");
    });
  }

  /** Whether pages may be kept by Cloudflare. Asked for every page, so it doesn't open the token. */
  cdnOn(): boolean {
    return this.cdnRow() !== undefined;
  }

  /** For telling Cloudflare what changed only, never for a page. */
  cdnAccount(siteSecret: string): CdnAccount | { problem: string } | null {
    const row = this.cdnRow();
    if (!row) return null;
    const token = openPassword(siteSecret, row.token, "cdn-token");
    return token === null ? { problem: "The saved token can't be read, because the site's secret changed. Paste it again" } : { zone: row.zone, token };
  }

  /** Why Cloudflare couldn't be told about a change, or null once it was. */
  recordCdnProblem(problem: string | null): void {
    this.db.prepare("UPDATE cdn_settings SET problem = ? WHERE id = 1 AND problem IS NOT ?").run(problem, problem);
  }

  // ---------- backups off the server (D-093) ----------

  private offsiteRow() {
    return this.db.prepare("SELECT * FROM offsite_settings WHERE id = 1").get() as
      | {
          endpoint: string;
          region: string;
          bucket: string;
          access_key: string;
          secret_key: string;
          folder: string;
          recipient: string | null;
          pending_recipient: string | null;
          sent_name: string | null;
          sent_at: string | null;
          problem: string | null;
        }
      | undefined;
  }

  /** People who manage the site, and only once they've confirmed it's them. */
  mayChangeOffsite(p: Principal): void {
    this.peopleManaging(p, "set up backups off the server");
    this.confirmed(p, "set up backups off the server");
  }

  /** How backups off the server are set up, without any key that opens something, or null. */
  offsite(p: Principal): OffsiteSettings | null {
    this.peopleManaging(p, "see where backups go");
    return this.readOffsite();
  }

  private readOffsite(): OffsiteSettings | null {
    const row = this.offsiteRow();
    return row
      ? {
          endpoint: row.endpoint,
          region: row.region,
          bucket: row.bucket,
          accessKey: row.access_key,
          folder: row.folder,
          on: row.recipient !== null,
          sentName: row.sent_name,
          sentAt: row.sent_at,
          problem: row.problem,
        }
      : null;
  }

  /**
   * The account to try before saving: what was typed, with the saved secret key if none was. A saved
   * key is only ever used at the address it was typed for.
   */
  offsiteToTry(p: Principal, siteSecret: string, input: NewOffsiteSettings): Required<NewOffsiteSettings> {
    this.mayChangeOffsite(p);
    const next = checkOffsite(input);
    if (next.secretKey) return next;
    const before = this.offsiteRow();
    const saved = before?.endpoint === next.endpoint && before.access_key === next.accessKey ? openPassword(siteSecret, before.secret_key, "offsite-key") : null;
    if (!saved)
      throw new ContentFlurryError("CF-BAK001", {
        reason: before ? "type the secret key again, because the storage's address or the key's ID changed" : "it needs the key's secret",
      });
    return { ...next, secretKey: saved };
  }

  /** Choose where backups go, or change it. In new storage the site starts a new folder and sends everything again. */
  saveOffsite(p: Principal, siteSecret: string, input: NewOffsiteSettings, label: string): void {
    const next = this.offsiteToTry(p, siteSecret, input);
    const before = this.offsiteRow();
    const samePlace = before?.endpoint === next.endpoint && before.bucket === next.bucket;
    const sealed = sealPassword(siteSecret, next.secretKey, "offsite-key");
    this.tx(() => {
      if (samePlace)
        this.db
          .prepare("UPDATE offsite_settings SET region = ?, access_key = ?, secret_key = ?, problem = NULL WHERE id = 1")
          .run(next.region, next.accessKey, sealed);
      else {
        this.db.exec("DELETE FROM offsite_files");
        this.db
          .prepare(
            "INSERT OR REPLACE INTO offsite_settings (id, endpoint, region, bucket, access_key, secret_key, folder, recipient) VALUES (1, ?, ?, ?, ?, ?, ?, ?)",
          )
          .run(next.endpoint, next.region, next.bucket, next.accessKey, sealed, newOffsiteFolder(label), before?.recipient ?? null);
      }
      this.audit(p, "offsite.save", "offsite", `${before ? "Changed where" : "Chose where"} backups off the server go: ${next.bucket} at ${new URL(next.endpoint).host}`);
    });
  }

  /**
   * Make a recovery key, to show once. Only the half that locks is kept, and it isn't used until the
   * owner types the other half back, which shows they saved it.
   */
  newRecoveryKey(p: Principal): string {
    this.mayChangeOffsite(p);
    if (!this.offsiteRow()) throw new ContentFlurryError("CF-BAK001", { reason: "choose where they go first" });
    const keys: AgeKeys = newAgeKeys();
    this.db.prepare("UPDATE offsite_settings SET pending_recipient = ? WHERE id = 1").run(keys.recipient);
    return keys.identity;
  }

  /**
   * Start using the new recovery key, or with `own` one they already have, from earlier backups or
   * another site. With a different key, everything is sent again to a new folder.
   */
  confirmRecoveryKey(p: Principal, typed: string, label: string, own = false): void {
    this.mayChangeOffsite(p);
    const row = this.offsiteRow();
    const recipient = recipientOf(typed);
    if (own && !recipient)
      throw new ContentFlurryError("CF-BAK001", { reason: "that isn't a recovery key. It starts with AGE-SECRET-KEY-1" });
    if (own && !row) throw new ContentFlurryError("CF-BAK001", { reason: "choose where they go first" });
    if (!row || !recipient || (!own && recipient !== row.pending_recipient))
      throw new ContentFlurryError("CF-BAK001", { reason: "that isn't the recovery key you were just shown" });
    // The key in use already: nothing has to be sent again.
    if (recipient === row.recipient) {
      this.db.exec("UPDATE offsite_settings SET pending_recipient = NULL WHERE id = 1");
      return;
    }
    this.tx(() => {
      this.db.exec("DELETE FROM offsite_files");
      this.db
        .prepare("UPDATE offsite_settings SET recipient = ?, pending_recipient = NULL, folder = ?, sent_name = NULL, sent_at = NULL, problem = NULL WHERE id = 1")
        .run(recipient, row.recipient ? newOffsiteFolder(label) : row.folder);
      this.audit(p, "offsite.key", "offsite", `${row.recipient ? "Changed" : "Saved"} the recovery key for backups off the server`);
    });
  }

  /** Stop sending backups. What's already in storage stays there. */
  removeOffsite(p: Principal): void {
    this.mayChangeOffsite(p);
    this.tx(() => {
      this.db.exec("DELETE FROM offsite_settings; DELETE FROM offsite_files");
      this.audit(p, "offsite.remove", "offsite", "Stopped sending backups off the server");
    });
  }

  /** The storage account, with its key. For the sender only, never for a page. */
  offsiteAccount(siteSecret: string): OffsiteAccount | { problem: string } | null {
    const row = this.offsiteRow();
    const settings = this.readOffsite();
    if (!row || !settings) return null;
    const secretKey = openPassword(siteSecret, row.secret_key, "offsite-key");
    return secretKey === null
      ? { problem: "The saved key can't be read, because the site's secret changed. Type it again" }
      : { ...settings, secretKey, recipient: row.recipient };
  }

  /** The newest backup, if it hasn't been sent yet, and the images already there. For the sender only. */
  offsiteJob(): { name: string; dir: string; files: Map<string, OffsiteFile> } | null {
    const row = this.offsiteRow();
    if (!row?.recipient || !this.backupDir) return null;
    const newest = listBackups(this.backupDir).find((b) => b.reason !== "before-restore");
    if (!newest || (row.sent_name !== null && newest.name <= row.sent_name)) return null;
    const files = this.db.prepare("SELECT path, object, size, sha256 FROM offsite_files").all() as unknown as OffsiteFile[];
    return { name: newest.name, dir: backupPath(this.backupDir, newest.name), files: new Map(files.map((f) => [f.path, f])) };
  }

  /** An image arrived. Remembered at once, so a sending that's cut off carries on where it was. */
  recordOffsiteFile(folder: string, file: OffsiteFile, backup: string): void {
    if (this.offsiteRow()?.folder !== folder) return;
    this.db
      .prepare("INSERT OR REPLACE INTO offsite_files (path, object, size, sha256, last_in) VALUES (?, ?, ?, ?, ?)")
      .run(file.path, file.object, file.size, file.sha256, backup);
  }

  /** A whole backup arrived, with these images in it. */
  recordOffsite(folder: string, name: string, paths: readonly string[]): void {
    if (this.offsiteRow()?.folder !== folder) return;
    this.tx(() => {
      const mark = this.db.prepare("UPDATE offsite_files SET last_in = ? WHERE path = ?");
      for (const path of paths) mark.run(name, path);
      this.db.prepare("UPDATE offsite_settings SET sent_name = ?, sent_at = ?, problem = NULL WHERE id = 1").run(name, this.now());
    });
  }

  /** Sending didn't work. It's tried again every hour, so the owner hears only the first time. */
  recordOffsiteProblem(problem: string): void {
    const row = this.offsiteRow();
    if (!row) return;
    this.db.prepare("UPDATE offsite_settings SET problem = ? WHERE id = 1").run(problem);
    if (row.problem || !row.recipient) return;
    this.notify("site.backup_failed", {});
    this.tellOwner("problem", {
      subject: "A backup couldn't be sent off your server",
      text: `${problem}. Your site tries again every hour, and still keeps its own backups. Open Backups to check the settings.`,
      path: "/admin/backups",
    });
  }

  /** Images in storage that no backup from `oldest` on has in it, and forgetting one that was removed. */
  unusedOffsiteFiles(oldest: string): OffsiteFile[] {
    return this.db.prepare("SELECT path, object, size, sha256 FROM offsite_files WHERE last_in < ?").all(oldest) as unknown as OffsiteFile[];
  }

  forgetOffsiteFile(object: string): void {
    this.db.prepare("DELETE FROM offsite_files WHERE object = ?").run(object);
  }

  /** Where a backup fetched from storage goes, for someone who may restore it. */
  backupFolder(p: Principal): { backupDir: string; mediaDir: string | undefined } {
    this.requireConfirmed(p, "site:restore", "restore a backup");
    return this.backupDirs();
  }

  private backupDirs(): { backupDir: string; mediaDir: string | undefined } {
    if (!this.backupDir) throw new Error("This site has no backup folder configured.");
    return { backupDir: this.backupDir, mediaDir: this.mediaDir };
  }

  // ---------- what has to be right before publishing (D-112) ----------

  private readonly siteUrl: string | undefined;

  /** The rules that are on, by type. Anyone who writes may know them; they're shown beside a draft. */
  publishRules(): Record<string, PublishRule[]> {
    const rows = this.db.prepare("SELECT type, rule FROM publish_rules").all() as { type: string; rule: PublishRule }[];
    const on: Record<string, PublishRule[]> = {};
    for (const [type, def] of Object.entries(this.types)) {
      // In the order they're shown. A rule about a field that's gone counts for nothing.
      const rules = rulesFor(def).filter((rule) => rows.some((r) => r.type === type && r.rule === rule));
      if (rules.length) on[type] = rules;
    }
    return on;
  }

  /** Whether this person may choose the rules. Only people can, never an agent, a key or a plugin. */
  maySetPublishRules(p: Principal): boolean {
    return p.kind === "user" && this.holds(p, "principals:manage");
  }

  private requireRules(p: Principal): void {
    if (!this.maySetPublishRules(p)) this.refuse(p, "site", "choose what has to be right before publishing", "only people who manage the site can");
  }

  /** Choose the rules for the types named. They count from the next time something is published. */
  setPublishRules(p: Principal, wanted: Record<string, readonly string[]>): void {
    this.requireRules(p);
    const before = this.publishRules();
    this.tx(() => {
      for (const [type, rules] of Object.entries(wanted)) {
        const next = rulesFor(this.typeDef(type)).filter((rule) => rules.includes(rule));
        const now = before[type] ?? [];
        const added = next.filter((rule) => !now.includes(rule));
        const dropped = now.filter((rule) => !next.includes(rule));
        if (!added.length && !dropped.length) continue;
        this.db.prepare("DELETE FROM publish_rules WHERE type = ?").run(type);
        for (const rule of next) this.db.prepare("INSERT INTO publish_rules (type, rule) VALUES (?, ?)").run(type, rule);
        const said = [added.length ? `now has to have: ${added.join(", ")}` : "", dropped.length ? `no longer has to have: ${dropped.join(", ")}` : ""];
        this.audit(p, "publish-rules.set", `type:${type}`, `Before publishing, every ${type} ${said.filter(Boolean).join("; ")}`);
      }
    });
  }

  /** What this draft still needs before it can be published. */
  unmetRules(p: Principal, id: string): UnmetRule[] {
    const row = this.row(id);
    this.require(p, `content:readDrafts:${row.type}`, `see drafts of this ${row.type}`, row);
    return row.draft_version_id ? this.unmetIn(row.type, this.versionData(row.draft_version_id)) : [];
  }

  private unmetIn(type: string, data: Data): UnmetRule[] {
    const own = this.savedRules()
      .filter((r) => r.type === type && r.on && !r.broken)
      .flatMap((r) => ownRuleFixes(r, data, { types: this.types, nameOf: this.liveName, live: this.liveData }))
      .map((fix) => ({ rule: "own" as const, fix }));
    return [...unmetRules(this, { type, data }, this.publishRules()[type] ?? [], this.siteUrl), ...own];
  }

  /**
   * What everyone may know an item as. These words reach whoever publishes, Claude included, so
   * something that isn't live, or is only for members, isn't named.
   */
  private readonly liveName: NameOf = (type, id) => {
    const row = this.db
      .prepare("SELECT v.data FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.id = ? AND d.type = ? AND d.audience = 'everyone' AND d.deleted_at IS NULL")
      .get(id, type) as { data: string } | undefined;
    return row && oneLine(textOf((JSON.parse(row.data) as Data)[this.titleOf(type)]), 80);
  };

  /** Only for checking a rule; what's in it is never shown. */
  private readonly liveData = (type: string, id: string): Data | undefined => {
    const row = this.db
      .prepare("SELECT v.data FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.id = ? AND d.type = ? AND d.deleted_at IS NULL")
      .get(id, type) as { data: string } | undefined;
    return row && (JSON.parse(row.data) as Data);
  };

  private ruleIdeas: () => { plugin: string; name: string; rule: OwnRule }[] = () => [];

  /** The plugin host says which rules the plugins that are on would like. */
  setRuleIdeas(ideas: () => { plugin: string; name: string; rule: OwnRule }[]): void {
    this.ruleIdeas = ideas;
  }

  private savedRules(): (SavedRule & { origin: string | null })[] {
    const rows = this.db.prepare("SELECT id, rule, is_on, origin, waiting FROM own_rules ORDER BY rowid").all() as
      { id: string; rule: string; is_on: number; origin: string | null; waiting: number }[];
    return rows.map((row) => {
      const rule = JSON.parse(row.rule) as OwnRule;
      return {
        ...rule,
        id: row.id,
        on: row.is_on === 1,
        waiting: row.waiting === 1,
        origin: row.origin,
        from: row.origin?.startsWith("plugin:") ? (row.origin.split(":")[1] ?? null) : row.origin,
        // A rule about something that's gone could never be met, so it counts for nothing and says so.
        broken: ownRuleProblem(rule, this.types, this.roleTypes()),
      };
    });
  }

  /**
   * The rules people on this site put together, and what's suggested to them (D-114, D-115). What a
   * plugin would like isn't stored until it's decided, so it goes when the plugin does.
   */
  ownRules(p: Principal): SavedRule[] {
    this.requireRules(p);
    const saved = this.savedRules();
    const allowed = this.roleTypes();
    const ideas = this.ruleIdeas().flatMap(({ plugin, name, rule }): SavedRule[] => {
      const id = `plugin:${plugin}:${name}`;
      // One about content this site doesn't have is of no use here.
      if (saved.some((r) => r.origin === id) || ownRuleProblem(rule, this.types, allowed, true)) return [];
      return [{ ...cleanRule(rule), id, on: false, waiting: true, from: plugin, broken: ownRuleProblem(rule, this.types, allowed) }];
    });
    return [...saved.map(({ origin: _, ...r }) => r), ...ideas];
  }

  private ownRule(p: Principal, id: string): SavedRule {
    const rule = this.ownRules(p).find((r) => r.id === id);
    if (!rule) throw new ContentFlurryError("CF-DOC001", { what: "rule", id });
    return rule;
  }

  private putRule(rule: OwnRule, id: string | undefined, state: { on: boolean; waiting?: boolean; origin?: string | null }): string {
    const idea = id?.startsWith("plugin:") ? id : null;
    const key = id && !idea ? id : uuidv7();
    this.db
      .prepare(
        `INSERT INTO own_rules (id, rule, is_on, waiting, origin) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET rule = excluded.rule, is_on = excluded.is_on, waiting = excluded.waiting`,
      )
      .run(key, JSON.stringify(cleanRule(rule)), state.on ? 1 : 0, state.waiting ? 1 : 0, idea ?? state.origin ?? null);
    return key;
  }

  /** Save a rule, new, changed or suggested, and turn it on. */
  saveOwnRule(p: Principal, rule: OwnRule, id?: string): string {
    this.requireRules(p);
    if (id) this.ownRule(p, id);
    const reason =
      ownRuleProblem(rule, this.types, this.roleTypes()) ??
      (!id && this.savedRules().length >= 100 ? "a site can have 100 of these" : null);
    if (reason) throw new ContentFlurryError("CF-DOC013", { reason });
    let key = "";
    this.tx(() => {
      key = this.putRule(rule, id, { on: true });
      this.audit(p, "own-rule.save", `type:${rule.type}`, `${id ? "Changed" : "Made"} a rule for publishing every ${rule.type}`);
    });
    return key;
  }

  /** Turn a rule on or off, or delete it. Turning a suggestion off turns it down. */
  setOwnRule(p: Principal, id: string, to: "on" | "off" | "deleted"): void {
    const rule = this.ownRule(p, id);
    if (to === "on" && rule.broken) throw new ContentFlurryError("CF-DOC013", { reason: rule.broken });
    this.tx(() => {
      if (to === "deleted") this.db.prepare("DELETE FROM own_rules WHERE id = ?").run(id);
      else this.putRule(rule, id, { on: to === "on" });
      this.audit(p, "own-rule.set", `type:${rule.type}`, `${to === "deleted" ? "Deleted" : `Turned ${to}`} a rule for publishing every ${rule.type}`);
    });
  }

  /**
   * An agent suggests a rule. It counts for nothing until someone who manages the site turns it on.
   * The answer is the rule in our words, so the agent can check it says what was meant.
   */
  suggestOwnRule(p: Principal, rule: OwnRule): { id: string; says: string; state: "waiting" | "on" | "off" } {
    const reason = ownRuleProblem(rule, this.types, this.roleTypes(), true);
    if (reason) throw new ContentFlurryError("CF-DOC013", { reason });
    this.require(p, `content:write:${rule.type}`, `suggest a rule for every ${rule.type}`);
    const clean = cleanRule(rule);
    const says = ruleSentence(clean, { types: this.types, nameOf: this.liveName });
    const now = this.savedRules();
    const same = now.find((r) => JSON.stringify(cleanRule(r)) === JSON.stringify(clean));
    if (same) return { id: same.id, says, state: same.waiting ? "waiting" : same.on ? "on" : "off" };
    if (now.filter((r) => r.waiting).length >= 20 || now.length >= 100)
      throw new ContentFlurryError("CF-DOC013", { reason: "there are too many already. Ask the owner to decide about those first" });
    let id = "";
    this.tx(() => {
      id = this.putRule(clean, undefined, { on: false, waiting: true, origin: "agent" });
      this.audit(p, "own-rule.suggest", `type:${rule.type}`, `Suggested a rule for publishing every ${rule.type}`);
    });
    return { id, says, state: "waiting" };
  }

  // ---------- plugins that check before publishing (D-111, D-113) ----------

  private publishCheck: (item: PublishItem, ahead: boolean) => PublishVerdict[] = () => [];

  /** The plugin host runs the checks of plugins that are on and approved to do so. */
  setPublishCheck(check: (item: PublishItem, ahead: boolean) => PublishVerdict[]): void {
    this.publishCheck = check;
  }

  /** Only what has a page of its own, not the site's settings or design. */
  private askPlugins(row: DocRow, data: Data, path: string | null, ahead = false): PublishVerdict[] {
    if (!this.typeDef(row.type).route || this.privateTypes.has(row.type)) return [];
    return this.publishCheck({ id: row.id, type: row.type, path, live: Boolean(row.published_version_id), data }, ahead);
  }

  /** What plugins would say if this draft were published now. */
  publishWarnings(p: Principal, id: string): PublishVerdict[] {
    const row = this.row(id);
    this.require(p, `content:readDrafts:${row.type}`, `see drafts of this ${row.type}`, row);
    if (!row.draft_version_id) return [];
    return this.askPlugins(row, this.versionData(row.draft_version_id), null, true).filter((s) => s.reasons.length);
  }

  /** Nobody was there to read it, so the owner hears afterwards. */
  private warnedOnSchedule(id: string, title: string, said: string): void {
    this.audit(scheduler, "content.schedule.warned", id, `Published on schedule with a warning: ${said}`);
    this.tellOwner("problem", {
      subject: `“${title}” went live on schedule with a warning`,
      text: `${said} It's on your site now.`,
      path: `/admin/edit/${id}`,
    });
  }

  private checkFailed(plugin: string, problem: string): void {
    const first = !this.db.prepare("SELECT 1 FROM plugin_jobs WHERE plugin = ? AND next_at IS NULL").get(plugin);
    this.queueJob({ plugin, kind: "check", name: "publish", data: {}, depth: 0 }, problem.slice(0, 500));
    if (first)
      this.tellOwner("problem", {
        subject: `The ${oneLine(plugin, 60)} plugin couldn't check something before it was published`,
        text: "It was published without that check. Open Plugins to see what went wrong.",
        path: "/admin/plugins",
      });
  }

  /**
   * What didn't go live at its time, or did with a plugin's warning (`live`), and hasn't been changed
   * or published since. A warning is only worth showing for a week.
   */
  scheduleTroubles(p: Principal): { id: string; type: string; title: string; why: string; live: boolean }[] {
    const week = new Date(Date.parse(this.now()) - 7 * 86_400_000).toISOString();
    const since = new Date(Date.parse(this.now()) - 30 * 86_400_000).toISOString();
    const rows = this.db
      .prepare(
        `SELECT d.id, a.summary FROM audit_log a JOIN documents d ON d.id = a.target
         WHERE a.at >= d.updated_at AND d.deleted_at IS NULL
           AND ((a.action = 'content.schedule.skip' AND a.at > ? AND d.draft_version_id IS NOT NULL)
             OR (a.action = 'content.schedule.warned' AND a.at > ? AND d.draft_version_id IS NULL AND d.published_version_id IS NOT NULL))
           AND NOT EXISTS (SELECT 1 FROM schedules s WHERE s.document_id = d.id)
         GROUP BY d.id HAVING a.rowid = max(a.rowid) ORDER BY a.rowid DESC LIMIT 20`,
      )
      .all(since, week) as { id: string; summary: string }[];
    return rows.flatMap(({ id, summary }) => {
      const row = this.row(id);
      if (!this.holds(p, `content:readDrafts:${row.type}`, row)) return [];
      const live = !row.draft_version_id;
      const data = this.versionData((row.draft_version_id ?? row.published_version_id) as string);
      return [{ id, type: row.type, live, title: textOf(data[this.titleOf(row.type)]) || "(untitled)", why: summary.replace(/^[^:]*: /, "") }];
    });
  }

  // ---------- what plugins do by themselves (D-109) ----------

  private pluginsHearing: (event: string, type: string | null) => string[] = () => [];
  private cause: { plugin: string; depth: number } | null = null;

  /** The plugin host says which plugins are on and approved to hear about something. */
  setPluginsHearing(hearing: (event: string, type: string | null) => string[]): void {
    this.pluginsHearing = hearing;
  }

  /** Whatever `run` changes is the work of `plugin`, `depth` steps into a chain of plugins. */
  causedBy<T>(plugin: string, depth: number, run: () => T): T {
    const before = this.cause;
    this.cause = { plugin, depth };
    try {
      return run();
    } finally {
      this.cause = before;
    }
  }

  /** Inside the transaction that makes the change, like `notify`. A plugin isn't told of its own changes. */
  private tellPlugins(event: string, type: string | null, data: Record<string, unknown>): void {
    if (Object.hasOwn(pluginEvents, event)) this.tellHearing(event, type, data);
  }

  /** A plugin tells the others something. Its name goes in front, so none can speak for another. */
  pluginSays(p: Principal, event: string, data: Record<string, unknown>): void {
    if (p.kind !== "plugin") throw new ContentFlurryError("CF-AUTH001", { principal: p.name, action: "send a plugin's event", permission: "to be a plugin" });
    this.tx(() => this.tellHearing(`${p.name}:${event}`, null, data));
  }

  private tellHearing(event: string, type: string | null, data: Record<string, unknown>): void {
    const depth = this.cause ? this.cause.depth + 1 : 0;
    for (const plugin of this.pluginsHearing(event, type)) {
      if (plugin === this.cause?.plugin) continue;
      const looping = depth > maxChain;
      this.queueJob({ plugin, kind: "event", name: event, data, depth }, looping ? "Plugins kept setting each other off, so your site stopped them" : null);
    }
  }

  private queueJob(job: Pick<PluginJob, "plugin" | "kind" | "name" | "data" | "depth">, problem: string | null = null): void {
    const at = this.now();
    this.db
      .prepare("INSERT INTO plugin_jobs (id, plugin, kind, name, data, at, depth, next_at, problem) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(uuidv7(), job.plugin, job.kind, job.name, JSON.stringify(job.data), at, job.depth, problem ? null : at, problem);
  }

  /**
   * Queue what's due of the schedules of plugins that are on. One that came round while the site or
   * the plugin was off: the site catches up once, a plugin that was off doesn't.
   */
  runPluginSchedules(wanted: readonly { plugin: string; name: string; schedule: PluginSchedule }[]): void {
    const known = this.db.prepare("SELECT plugin, name, rule, next_at FROM plugin_schedules").all() as { plugin: string; name: string; rule: string; next_at: string }[];
    if (!wanted.length && !known.length) return;
    const site = this.db
      .prepare("SELECT json_extract(v.data, '$.timezone') AS zone FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.type = 'site' AND d.deleted_at IS NULL LIMIT 1")
      .get() as { zone: unknown } | undefined;
    const zone = isTimeZone(site?.zone) ? site.zone : (Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC");
    const now = this.now();
    const left = new Map(known.map((k) => [`${k.plugin} ${k.name}`, k]));
    for (const { plugin, name, schedule } of wanted) {
      const rule = JSON.stringify([schedule, zone]);
      const before = left.get(`${plugin} ${name}`);
      left.delete(`${plugin} ${name}`);
      const due = before?.rule === rule && before.next_at <= now;
      if (before?.rule === rule && !due) continue;
      this.tx(() => {
        // Another program running the same site may have got here first.
        if (due && !this.db.prepare("SELECT 1 FROM plugin_schedules WHERE plugin = ? AND name = ? AND next_at = ?").get(plugin, name, before.next_at)) return;
        this.db
          .prepare("INSERT INTO plugin_schedules (plugin, name, rule, next_at) VALUES (?, ?, ?, ?) ON CONFLICT (plugin, name) DO UPDATE SET rule = excluded.rule, next_at = excluded.next_at")
          .run(plugin, name, rule, nextRun(schedule, now, zone));
        // One that's still waiting or being tried again does for this time too.
        if (due && !this.db.prepare("SELECT 1 FROM plugin_jobs WHERE plugin = ? AND kind = 'schedule' AND name = ? AND next_at IS NOT NULL").get(plugin, name))
          this.queueJob({ plugin, kind: "schedule", name, data: {}, depth: 0 });
      });
    }
    for (const gone of left.values()) this.db.prepare("DELETE FROM plugin_schedules WHERE plugin = ? AND name = ?").run(gone.plugin, gone.name);
  }

  /** When each schedule of a plugin comes round next. */
  pluginNextRuns(p: Principal, plugin: string): { name: string; at: string }[] {
    this.require(p, "principals:manage", "see plugins");
    return this.db.prepare("SELECT name, next_at AS at FROM plugin_schedules WHERE plugin = ? ORDER BY next_at").all(plugin) as { name: string; at: string }[];
  }

  /**
   * Take the next job of one of these plugins. Taking it counts as a try and puts the next one two
   * minutes ahead, so a job that brings the whole site down isn't tried forever.
   */
  takePluginJob(plugins: readonly string[]): PluginJob | null {
    const now = this.now();
    // One statement, so two programs running the same site never take the same job.
    const take = this.db.prepare(
      `UPDATE plugin_jobs SET attempts = attempts + 1, next_at = ? WHERE id = (
         SELECT id FROM plugin_jobs WHERE next_at <= ? AND plugin IN (SELECT value FROM json_each(?)) ORDER BY next_at, rowid LIMIT 1
       ) RETURNING id, plugin, kind, name, at, data, depth, attempts`,
    );
    for (;;) {
      const row = take.get(new Date(Date.parse(now) + 120_000).toISOString(), now, JSON.stringify(plugins)) as
        | (Omit<PluginJob, "data"> & { data: string; attempts: number })
        | undefined;
      if (!row) return null;
      const { attempts, ...job } = row;
      if (attempts <= jobRetries.length + 1) return { ...job, data: JSON.parse(job.data) as Data };
      this.finishPluginJob(row.id, "The site stopped while it was running");
    }
  }

  /** Note how a job went. One that failed is tried again later, until it's given up on. Returns whether it was. */
  finishPluginJob(id: string, problem: string | null): boolean {
    const row = this.db.prepare("SELECT plugin, attempts FROM plugin_jobs WHERE id = ?").get(id) as { plugin: string; attempts: number } | undefined;
    if (!row) return false;
    if (problem === null) {
      this.db.prepare("DELETE FROM plugin_jobs WHERE id = ?").run(id);
      return false;
    }
    const wait = jobRetries[row.attempts - 1];
    const next = wait === undefined ? null : new Date(Date.parse(this.now()) + wait * 1000).toISOString();
    this.tx(() => {
      const first = !this.db.prepare("SELECT 1 FROM plugin_jobs WHERE plugin = ? AND next_at IS NULL").get(row.plugin);
      this.db.prepare("UPDATE plugin_jobs SET next_at = ?, problem = ? WHERE id = ?").run(next, problem.slice(0, 500), id);
      if (!next && first)
        this.tellOwner("problem", {
          subject: `The ${oneLine(row.plugin, 60)} plugin couldn't finish something`,
          text: "It tried four times. The rest of your site is fine. Open Plugins to see what went wrong, and to try again.",
          path: "/admin/plugins",
        });
    });
    return next === null;
  }

  /** What plugins gave up on, for each plugin. */
  pluginProblems(p: Principal): PluginProblem[] {
    this.require(p, "principals:manage", "see plugins");
    // SQLite takes `problem` from the row with the highest `at`.
    return this.db
      .prepare("SELECT plugin, count(*) AS count, max(at) AS last, problem FROM plugin_jobs WHERE next_at IS NULL GROUP BY plugin ORDER BY plugin")
      .all() as unknown as PluginProblem[];
  }

  /** Try what a plugin gave up on once more, or forget about it. */
  settlePluginProblems(p: Principal, plugin: string, again: boolean): void {
    this.require(p, "principals:manage", "manage plugins");
    this.tx(() => {
      // A check belongs to the moment something was published, so there's nothing to try again.
      if (again) this.db.prepare("DELETE FROM plugin_jobs WHERE plugin = ? AND kind = 'check'").run(plugin);
      const { changes } = again
        ? this.db.prepare("UPDATE plugin_jobs SET next_at = ?, attempts = 0, depth = 0 WHERE plugin = ? AND next_at IS NULL").run(this.now(), plugin)
        : this.db.prepare("DELETE FROM plugin_jobs WHERE plugin = ? AND next_at IS NULL").run(plugin);
      if (changes) this.audit(p, "plugin.retry", `plugin:${plugin}`, `${again ? "Tried again" : "Dismissed"} what plugin ${plugin} couldn't finish`);
    });
  }

  prunePluginJobs(): number {
    const cutoff = new Date(Date.parse(this.now()) - keepJobDays * 86_400_000).toISOString();
    return Number(this.db.prepare("DELETE FROM plugin_jobs WHERE at < ?").run(cutoff).changes);
  }

  /** Called after the owner switches a plugin's version (null: back to its folder). */
  onPluginVersionChange(listener: (name: string, version: PluginVersion | null) => void | Promise<void>): () => void {
    this.pluginListeners.add(listener);
    return () => this.pluginListeners.delete(listener);
  }

  /** State of one plugin, for the plugin host (a system principal). New plugins start pending. */
  pluginState(name: string): PluginState {
    const row = this.db.prepare("SELECT * FROM plugins WHERE name = ?").get(name) as PluginRow | undefined;
    if (row) return toPluginState(row);
    this.db
      .prepare("INSERT INTO plugins (name, status, updated_at) VALUES (?, 'pending', ?)")
      .run(name, this.now());
    return { name, status: "pending", approved: [], failures: 0, lastError: null };
  }

  /** Whether the owner has a plugin turned on, for telling whoever writes. Says nothing else about it. */
  pluginIsOn(name: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM plugins WHERE name = ? AND status = 'active'").get(name));
  }

  /**
   * The owner approves exactly the permissions they saw. The plugin's principal gets them as grants,
   * so the broker checks every call the plugin makes against what the owner approved.
   */
  approvePlugin(p: Principal, name: string, permissions: readonly Permission[]): void {
    this.requireConfirmed(p, "principals:manage", "approve plugins");
    this.pluginState(name);
    this.tx(() => {
      this.db
        .prepare("UPDATE plugins SET status = 'active', approved = ?, failures = 0, last_error = NULL, updated_at = ? WHERE name = ?")
        .run(JSON.stringify(permissions), this.now(), name);
      this.audit(p, "plugin.approve", `plugin:${name}`, `Approved plugin ${name}: ${permissions.join(", ") || "no permissions"}`);
    });
    this.emitTags([`plugin:${name}`]);
  }

  /** What the owner chose for a plugin's settings. The plugin host fills in the defaults. */
  pluginSettings(name: string): Record<string, unknown> {
    const row = this.db.prepare("SELECT settings FROM plugin_settings WHERE name = ?").get(name) as { settings: string } | undefined;
    return row ? (JSON.parse(row.settings) as Record<string, unknown>) : {};
  }

  /** Store the owner's choices, checked by the plugin host. They show on the site straight away. */
  setPluginSettings(p: Principal, name: string, settings: Record<string, unknown>): void {
    this.require(p, "principals:manage", "change a plugin's settings");
    this.confirmBefore(p, ["content:publish:site"], "change a plugin's settings");
    const before = this.pluginSettings(name);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(settings)])].filter(
      (key) => JSON.stringify(before[key]) !== JSON.stringify(settings[key]),
    );
    if (!changed.length) return;
    this.tx(() => {
      this.db
        .prepare("INSERT INTO plugin_settings (name, settings, updated_at) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET settings = excluded.settings, updated_at = excluded.updated_at")
        .run(name, JSON.stringify(settings), this.now());
      this.audit(p, "plugin.settings", `plugin:${name}`, `Changed settings of plugin ${name}: ${changed.join(", ")}`);
    });
    this.emitTags([`plugin:${name}`]);
  }

  /** Where the owner put plugins' pieces. One that isn't here is where its plugin puts it. */
  pluginPlaces(): PluginPlace[] {
    return this.db.prepare("SELECT plugin, slot, place, position FROM plugin_places ORDER BY position, plugin, slot").all() as unknown as PluginPlace[];
  }

  /** Put pieces somewhere, checked by the plugin host. It shows on the site straight away. */
  setPluginPlaces(p: Principal, pieces: readonly PluginPlace[], summary: string): void {
    this.require(p, "principals:manage", "choose where plugins show");
    this.confirmBefore(p, ["content:publish:site"], "choose where plugins show");
    this.tx(() => {
      const put = this.db.prepare(
        "INSERT INTO plugin_places (plugin, slot, place, position) VALUES (?, ?, ?, ?) ON CONFLICT (plugin, slot) DO UPDATE SET place = excluded.place, position = excluded.position",
      );
      for (const x of pieces) put.run(x.plugin, x.slot, x.place, x.position);
      this.audit(p, "plugin.places", "plugin-places", summary);
    });
    this.emitTags(["plugins"]);
  }

  // ---------- outside services plugins contact (D-117) ----------

  /** Which addresses the owner filled in, and whether there's a key. Never the key itself. */
  pluginServices(p: Principal, plugin: string): { service: string; host: string; hasKey: boolean }[] {
    this.require(p, "principals:manage", "see plugins");
    const rows = this.db.prepare("SELECT service, host, secret_key FROM plugin_services WHERE plugin = ?").all(plugin) as { service: string; host: string; secret_key: string | null }[];
    return rows.map((r) => ({ service: r.service, host: r.host, hasKey: r.secret_key !== null }));
  }

  /** Save where a service is and its key. Without a key, the one for the same address stays. */
  savePluginService(p: Principal, siteSecret: string, plugin: string, service: string, input: { host: string; key?: string }): void {
    this.requireConfirmed(p, "principals:manage", "change which services a plugin contacts");
    this.peopleManaging(p, "change which services a plugin contacts");
    if (serviceHost(input.host) !== input.host) throw new Error("The address wasn't checked first.");
    const before = this.db.prepare("SELECT host, secret_key FROM plugin_services WHERE plugin = ? AND service = ?").get(plugin, service) as { host: string; secret_key: string | null } | undefined;
    const same = before?.host === input.host;
    if (same && !input.key) return;
    // A key never follows to another address, or changing the address would give it away.
    const sealed = input.key ? sealPassword(siteSecret, input.key, "plugin-key") : null;
    this.tx(() => {
      this.db.prepare("INSERT OR REPLACE INTO plugin_services (plugin, service, host, secret_key) VALUES (?, ?, ?, ?)").run(plugin, service, input.host, sealed);
      this.audit(p, "plugin.service", `plugin:${plugin}`, `Set ${input.host}${input.key ? " and its key" : ""} for plugin ${plugin}`);
    });
  }

  /** For the plugin host, which adds the key to a request. The key is null when there's none it can open. */
  pluginServiceAccount(siteSecret: string, plugin: string, service: string): { host: string; key: string | null } | null {
    const row = this.db.prepare("SELECT host, secret_key FROM plugin_services WHERE plugin = ? AND service = ?").get(plugin, service) as { host: string; secret_key: string | null } | undefined;
    return row ? { host: row.host, key: row.secret_key && openPassword(siteSecret, row.secret_key, "plugin-key") } : null;
  }

  /** Note a request before it goes out. Null when the plugin has made all it may this hour. */
  startPluginCall(call: { plugin: string; service: string; host: string; method: string }): string | null {
    const hourAgo = new Date(Date.parse(this.now()) - 3_600_000).toISOString();
    const { n } = this.db.prepare("SELECT count(*) AS n FROM plugin_calls WHERE plugin = ? AND at > ?").get(call.plugin, hourAgo) as { n: number };
    if (n >= maxPluginCalls) return null;
    const id = uuidv7();
    this.db.prepare("INSERT INTO plugin_calls (id, plugin, service, host, method, at) VALUES (?, ?, ?, ?, ?, ?)").run(id, call.plugin, call.service, call.host, call.method, this.now());
    return id;
  }

  finishPluginCall(id: string, result: { took: number; status?: number; problem?: string }): void {
    this.db.prepare("UPDATE plugin_calls SET status = ?, problem = ?, took = ? WHERE id = ?").run(result.status ?? null, result.problem ?? null, result.took, id);
  }

  /** The latest requests a plugin made, newest first. */
  pluginCalls(p: Principal, plugin: string, limit = 50): PluginCall[] {
    this.require(p, "principals:manage", "see plugins");
    return this.db.prepare("SELECT service, host, method, at, status, problem, took FROM plugin_calls WHERE plugin = ? ORDER BY at DESC, rowid DESC LIMIT ?").all(plugin, limit) as unknown as PluginCall[];
  }

  prunePluginCalls(): number {
    const cutoff = new Date(Date.parse(this.now()) - keepCallDays * 86_400_000).toISOString();
    return Number(this.db.prepare("DELETE FROM plugin_calls WHERE at < ?").run(cutoff).changes);
  }

  disablePlugin(p: Principal, name: string, reason: string | null = null): void {
    if (p.kind !== "system") this.require(p, "principals:manage", "turn off plugins");
    this.pluginState(name);
    this.tx(() => {
      this.db
        .prepare("UPDATE plugins SET status = 'disabled', last_error = COALESCE(?, last_error), updated_at = ? WHERE name = ?")
        .run(reason, this.now(), name);
      // While it's off it misses what happens, so nothing from now runs when it's back on.
      this.db.prepare("DELETE FROM plugin_jobs WHERE plugin = ? AND next_at IS NOT NULL").run(name);
      this.db.prepare("DELETE FROM plugin_schedules WHERE plugin = ?").run(name);
      this.audit(p, "plugin.disable", `plugin:${name}`, reason ? `Turned off plugin ${name}: ${reason}` : `Turned off plugin ${name}`);
      if (p.kind === "system")
        this.tellOwner("problem", {
          subject: `The ${oneLine(name, 60)} plugin turned itself off`,
          text: "It failed several times in a row, so your site turned it off. The rest of your site is fine. Open Plugins to see why and turn it back on.",
          path: "/admin/plugins",
        });
    });
    this.emitTags([`plugin:${name}`]);
  }

  /** Count a failed plugin call; returns the number of failures in a row. */
  recordPluginFailure(name: string, error: string): number {
    this.pluginState(name);
    this.db
      .prepare("UPDATE plugins SET failures = failures + 1, last_error = ?, updated_at = ? WHERE name = ?")
      .run(error.slice(0, 500), this.now(), name);
    return this.pluginState(name).failures;
  }

  recordPluginSuccess(name: string): void {
    this.db.prepare("UPDATE plugins SET failures = 0 WHERE name = ? AND failures > 0").run(name);
  }

  // ---------- reads ----------

  get(p: Principal, id: string, options: { draft?: boolean } = {}): Doc {
    const row = this.row(id);
    if (options.draft) {
      this.require(p, `content:readDrafts:${row.type}`, `see drafts of this ${row.type}`, row);
      return this.view(p, this.load(id, "head"));
    }
    this.require(p, `content:read:${row.type}`, `read ${row.type}`);
    // The same answer for one that isn't live and one that only members can open.
    if (!row.published_version_id || !this.opens(p, row)) throw new ContentFlurryError("CF-DOC001", { what: row.type, id });
    return this.view(p, this.load(id, "published"));
  }

  /**
   * Whether `p` sees live pages that only members can open: signed-in members do, and so do the
   * people who work here and the AI agents that help them. Everything else (the public site, keys
   * for outside tools, plugins) has to be allowed to see drafts. Anything new is refused by default.
   */
  private seesMembersOnly(p: Principal, type: string, doc?: Origin): boolean {
    if (p.members || p.kind === "user" || (p.kind === "agent" && !p.id.startsWith(keyIdPrefix))) return true;
    return this.holds(p, `content:readDrafts:${type}`, doc);
  }

  private opens(p: Principal, row: DocRow): boolean {
    return row.audience === "everyone" || this.seesMembersOnly(p, row.type, row);
  }

  history(p: Principal, id: string): VersionInfo[] {
    const row = this.row(id);
    this.require(p, `content:readDrafts:${row.type}`, `see the history of this ${row.type}`, row);
    const head = row.draft_version_id ?? row.published_version_id;
    const rows = this.db
      .prepare(
        "SELECT id, created_by, created_at, message FROM versions WHERE document_id = ? ORDER BY rowid DESC",
      )
      .all(id) as { id: string; created_by: string; created_at: string; message: string | null }[];
    return rows.map((v) => ({
      id: v.id,
      createdBy: v.created_by,
      createdAt: v.created_at,
      message: v.message,
      published: v.id === row.published_version_id,
      current: v.id === head,
    }));
  }

  /** One version's fields, for comparing versions. Needs the same permission as the history. */
  versionContent(p: Principal, id: string, versionId: string): Data {
    const row = this.row(id);
    this.require(p, `content:readDrafts:${row.type}`, `see the history of this ${row.type}`, row);
    return this.visible(this.fieldsOf(p, row).read, this.versionData(versionId, id));
  }

  query(p: Principal, type: string, options: QueryOptions = {}): Doc[] {
    const def = this.typeDef(type);
    const scope = options.drafts ? this.requireDrafts(p, type) : null;
    if (!scope) this.require(p, `content:read:${type}`, `read ${type}`);
    const version = options.drafts ? "COALESCE(d.draft_version_id, d.published_version_id)" : "d.published_version_id";
    const params: (string | number)[] = [type, options.locale ?? this.defaultLocale];
    const clauses = ["d.type = ?", "d.locale = ?", "d.deleted_at IS NULL", `${version} IS NOT NULL`];
    if (scope) {
      clauses.push(scope.sql);
      params.push(...scope.params);
    } else if (!this.seesMembersOnly(p, type)) clauses.push("d.audience = 'everyone'");
    for (const [field, value] of Object.entries(options.where ?? {})) {
      // One of them is enough, such as a post in this category and others.
      if (Object.hasOwn(def.fields, field) && def.fields[field]?.kind === "reference") {
        clauses.push("EXISTS (SELECT 1 FROM refs r WHERE r.to_id = ? AND r.from_version_id = v.id AND r.field_path = ?)");
        params.push(String(value), field);
      } else {
        clauses.push(`${this.indexedColumn(def, type, field)} = ?`);
        params.push(typeof value === "boolean" ? Number(value) : value);
      }
      if (!this.sees(p, type, field)) clauses.push("0");
    }
    let order = "d.created_at DESC";
    if (options.orderBy && this.sees(p, type, options.orderBy[0])) {
      const [field, dir] = options.orderBy;
      const way = dir === "asc" ? "ASC" : "DESC";
      // Something that went live before dates were filled in goes by when it was made.
      const column = this.indexedColumn(def, type, field);
      order = `${field === dateField ? `COALESCE(${column}, d.created_at)` : column} ${way}, d.id ${way}`;
    }
    if (options.after !== undefined) {
      // Ids are in the order they were made, to the millisecond, and never change, so nothing is skipped or repeated
      // when items are added or edited between two steps.
      order = "d.id DESC";
      if (options.after) {
        clauses.push("d.id < ?");
        params.push(options.after);
      }
    }
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
    const rows = this.db
      .prepare(
        `SELECT d.id FROM documents d JOIN versions v ON v.id = ${version}
         WHERE ${clauses.join(" AND ")} ORDER BY ${order} LIMIT ${limit}`,
      )
      .all(...params) as { id: string }[];
    return rows.map((r) => this.view(p, this.load(r.id, options.drafts ? "head" : "published")));
  }

  /** Whose an item is: the author chosen on it, or else whoever made it. For a query with `d` and `v`. */
  private authorSql(p: Principal, type: string): string {
    const f = this.sees(p, type, "author") ? this.types[type]?.fields.author : undefined;
    return f?.kind === "reference" && !f.many ? "COALESCE(json_extract(v.data, '$.author'), d.created_by)" : "d.created_by";
  }

  /** Everyone who is the author of something of this type, drafts included, by name. */
  authors(p: Principal, type: string): { id: string; name: string }[] {
    this.typeDef(type);
    const scope = this.requireDrafts(p, type);
    const rows = this.db
      .prepare(
        `SELECT DISTINCT ${this.authorSql(p, type)} AS id FROM documents d
         JOIN versions v ON v.id = COALESCE(d.draft_version_id, d.published_version_id)
         WHERE d.type = ? AND d.deleted_at IS NULL AND ${scope.sql}`,
      )
      .all(type, ...scope.params) as { id: string }[];
    return rows.map(({ id }) => ({ id, name: this.authorName(p, id) })).sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * The name to show for whoever wrote something. Anyone signed in can see the names of the people
   * they work with; agents get the id. Someone erased shows as their placeholder.
   */
  authorName(p: Principal, id: string): string {
    if (p.kind !== "user") return id;
    const person = this.db.prepare("SELECT name FROM principals WHERE id = ?").get(id) as { name: string } | undefined;
    if (person) return person.name;
    const row = this.db
      .prepare(
        "SELECT type FROM documents WHERE id = ?",
      )
      .get(id) as { type: string } | undefined;
    return (row && this.choices(p, row.type, [id])[0]?.name) ?? "Unknown";
  }

  /**
   * The items of a type `p` can pick from, by name, newest first: drafts they may see by their
   * latest title, and otherwise what's live. `ids` narrows it to those.
   */
  choices(p: Principal, type: string, ids?: readonly string[], limit = 1000): { id: string; name: string }[] {
    const def = this.typeDef(type);
    const scope = this.draftScope(p, type) ?? { sql: "1 = 0", params: [] };
    const live = !this.holds(p, `content:read:${type}`)
      ? "NULL"
      : this.seesMembersOnly(p, type)
        ? "d.published_version_id"
        : "CASE WHEN d.audience = 'everyone' THEN d.published_version_id END";
    const version = `CASE WHEN ${scope.sql} THEN COALESCE(d.draft_version_id, d.published_version_id) ELSE ${live} END`;
    const rows = this.db
      .prepare(
        `SELECT d.id, v.data FROM documents d JOIN versions v ON v.id = ${version}
         WHERE d.type = ? AND d.deleted_at IS NULL AND ${ids ? "d.id IN (SELECT value FROM json_each(?))" : "d.locale = ?"}
         ORDER BY d.created_at DESC LIMIT ${Math.min(Math.max(limit, 1), 1000)}`,
      )
      .all(...scope.params, type, ids ? JSON.stringify(ids) : this.defaultLocale) as { id: string; data: string }[];
    return rows.map((r) => {
      const data = JSON.parse(r.data) as Data;
      return { id: r.id, name: String(data[def.title ?? "title"] ?? data.name ?? r.id) };
    });
  }

  // ---------- sharing ----------

  /**
   * Who an item can be shared with, and whether it is. Someone can be given an item when their role
   * says "Shared with them" for its type; `can` lists what that lets them do. Anyone it's already
   * shared with is listed even if their role no longer allows it, so it can be undone. Give a type
   * for an item that isn't saved yet. `null` when `p` can't share it.
   */
  sharing(
    p: Principal,
    item: { id: string } | { type: string },
  ): { id: string; name: string; shared: boolean; can: string[] }[] | null {
    const id = "id" in item ? item.id : "";
    const row = "id" in item ? this.row(item.id) : { type: item.type, created_by: p.id };
    if (!this.mayShare(p, row)) return null;
    const shared = new Set(
      (this.db.prepare("SELECT principal_id FROM shares WHERE document_id = ?").all(id) as { principal_id: string }[]).map(
        (r) => r.principal_id,
      ),
    );
    const people = this.db
      .prepare("SELECT id, name FROM principals WHERE kind = 'user' AND removed_at IS NULL AND id != ? ORDER BY name")
      .all(row.created_by) as { id: string; name: string }[];
    return people
      .map((person) => {
        const them = this.principal({ id: person.id, kind: "user", name: person.name });
        const verbs = ["readDrafts", "write", "publish", "delete"].filter((verb) => {
          const wanted = `content:${verb}:${row.type}`;
          const reaches = (shared: boolean) =>
            this.decide(them, wanted, false, shared).allowed ||
            this.rulesFor(them, row, { own: false, shared }).some((r) => ruleAllows(r, verb));
          return !reaches(false) && reaches(true);
        });
        return { ...person, shared: shared.has(person.id), can: verbs };
      })
      .filter((person) => person.shared || person.can.length);
  }

  /** Share an item with exactly these people. Their roles decide what they can do with it. */
  share(p: Principal, id: string, people: readonly string[]): void {
    const row = this.row(id);
    const options = this.sharing(p, { id });
    if (!options)
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: `share this ${row.type}`,
        permission: `content:write:${row.type}`,
      });
    const wanted = new Set(people);
    this.tx(() => {
      let changed = false;
      for (const person of options) {
        if (wanted.has(person.id) === person.shared) continue;
        changed = true;
        if (person.shared) this.db.prepare("DELETE FROM shares WHERE document_id = ? AND principal_id = ?").run(id, person.id);
        else
          this.db
            .prepare("INSERT INTO shares (document_id, principal_id, created_by, created_at) VALUES (?, ?, ?, ?)")
            .run(id, person.id, p.id, this.now());
      }
      if (!changed) return;
      // By count, not name: the activity log outlives the people in it.
      const n = options.filter((o) => wanted.has(o.id)).length;
      this.audit(
        p,
        "content.share",
        id,
        n ? `Shared this ${row.type} with ${n} ${n === 1 ? "person" : "people"}` : `Stopped sharing this ${row.type}`,
      );
    });
  }

  /**
   * Whether `p` may do this to an item, so a page can leave out what would be refused. Give a type
   * for an item that isn't saved yet. The action itself checks again.
   */
  may(p: Principal, verb: "create" | "readDrafts" | "write" | "publish" | "delete", item: { id: string } | { type: string }): boolean {
    const row = "id" in item ? this.row(item.id) : undefined;
    const it: Origin & { type: string } = row ?? { ...originOf(p), type: "type" in item ? item.type : "" };
    if (verb === "create") {
      const opens = (q: Principal): boolean =>
        (q.limits ?? []).every(opens) &&
        (this.plainAlone(q, `content:write:${it.type}`, it) ||
          this.rulesFor(q, it).some((r) => covers(r.edit, this.titleOf(it.type))));
      return opens(p);
    }
    return this.holds(p, `content:${verb}:${it.type}`, it) && (verb !== "publish" || !row || this.othersWaiting(p, row) === null);
  }

  /** The fields of an item, or of a new one of a type, that `p` can see and change. */
  fieldAccess(p: Principal, item: { id: string } | { type: string }): FieldAccess {
    return this.fieldsOf(p, "id" in item ? this.row(item.id) : { type: item.type, ...originOf(p) });
  }

  /** Whether `p` can see a field on every item they can open, so a list can show it or filter by it. */
  sees(p: Principal, type: string, field: string): boolean {
    if (field === this.titleOf(type) || field === "slug" || this.holdsPlain(p, `content:readDrafts:${type}`)) return true;
    if (p.limits?.length) return p.limits.every((limit) => this.sees(limit, type, field));
    return this.typeRules(p, type).every((r) => covers(r.read, field) || covers(r.edit, field));
  }

  /** The people and agents whose access can be checked. */
  accessSubjects(p: Principal): { id: string; name: string; kind: "user" | "agent"; roles: Role[] }[] {
    this.require(p, "principals:manage", "check what people can do");
    const rows = this.db
      .prepare("SELECT id, name, kind FROM principals WHERE kind IN ('user', 'agent') AND removed_at IS NULL ORDER BY kind DESC, name")
      .all() as { id: string; name: string; kind: "user" | "agent" }[];
    return rows.map((r) => ({ ...r, roles: r.kind === "user" ? this.rolesOf(r.id) : [] }));
  }

  /**
   * What someone, or anyone with a role or in a group, can do with an item. It asks the same question as the
   * action itself, so it can't disagree with what really happens, and it changes nothing.
   */
  checkAccess(p: Principal, who: { id: string } | { role: Role } | { group: string }, itemId: string): AccessCheck {
    this.require(p, "principals:manage", "check what people can do");
    const subject = "id" in who ? this.accessSubjects(p).find((s) => s.id === who.id) : undefined;
    if ("id" in who && !subject) throw new ContentFlurryError("CF-DOC001", { what: "person", id: who.id });
    if ("role" in who && !isBuiltInRole(who.role) && !this.customRoles(p).some((r) => r.id === who.role))
      throw new ContentFlurryError("CF-DOC001", { what: "role", id: who.role });
    const group = "group" in who ? this.groups(p).find((g) => g.id === who.group) : undefined;
    if ("group" in who && !group) throw new ContentFlurryError("CF-DOC001", { what: "group", id: who.group });
    // A role or group is checked as someone who holds it and hasn't made or been given this item.
    const them: Principal =
      "id" in who
        ? this.principal({ id: who.id, kind: "user", name: "" })
        : {
            id: "",
            kind: "user",
            name: "",
            ...this.withRoles("role" in who ? [who.role] : (group?.roles ?? [])),
          };
    const stopped = subject?.kind === "user" ? this.stoppedPerson(subject.id) : null;
    const row = this.row(itemId);
    const doc = this.load(itemId, "head");
    const mine = owns(them, row);
    const shared = !mine && this.isShared(row.id, them.id);
    const privateForAgent = them.kind === "agent" && this.privateTypes.has(row.type);
    const checks = (["read", "readDrafts", "write", "publish", "delete"] as const).map((verb) => {
      const permission = `content:${verb}:${row.type}`;
      const waiting = verb === "publish" && this.holds(them, permission, row) && this.othersWaiting(them, row) !== null;
      const allowed = this.holds(them, permission, row) && !waiting && (verb !== "read" || this.opens(them, row));
      const applying = new Set(this.rulesFor(them, row));
      const rules = this.typeRules(them, row.type)
        .filter((r) => verb !== "read" && ruleAllows(r, verb))
        .map((rule) => ({ rule, applies: applying.has(rule) }));
      const roles = them.roles ?? [];
      const from =
        allowed && roles.length > 1
          ? roles.filter((r) => this.holds({ id: them.id, kind: them.kind, name: them.name, ...this.withRoles([r]) }, permission, row))
          : [];
      const limit = allowed ? undefined : this.limitOn(them, permission, row);
      return { verb, allowed, rules, ...(limit ? { limit } : {}), ...(from.length ? { from } : {}), ...(waiting ? { othersWaiting: true } : {}), ...(this.isSensitive(permission) ? { asks: true } : {}), reach: privateForAgent ? (allowed ? "all" : "none") : this.decide(them, permission, mine, shared).reach };
    });
    const write = checks[2] as Decision;
    const opens = checks.some((check) => check.allowed && (check.verb === "readDrafts" || (check.verb === "read" && row.published_version_id)));
    const access = this.fieldsOf(them, row);
    const edits = write.allowed ? access.edit : [];
    return {
      who: subject
        ? { name: subject.name, kind: subject.kind, ...(subject.id.startsWith(keyIdPrefix) ? { key: true as const } : {}), roles: subject.roles, ...(stopped ? { stopped } : {}) }
        : { name: "", kind: "user", roles: [...(them.roles ?? [])], ...(group ? { group: group.name } : {}) },
      item: {
        id: row.id,
        type: row.type,
        name: String(doc.data[this.types[row.type]?.title ?? "title"] ?? doc.data.name ?? row.slug ?? row.id),
        live: row.published_version_id !== null,
        madeBy: row.created_by,
      },
      mine,
      shared,
      can: [...checks, { verb: "share" as const, allowed: this.mayShare(them, row), reach: write.reach, rules: [] }],
      fields: Object.keys(this.types[row.type]?.fields ?? {}).map((name) => ({
        name,
        access: !opens && !write.allowed ? "hidden" : covers(edits, name) ? "edit" : covers(access.read, name) ? "read" : "hidden",
      })),
    };
  }

  /**
   * What roles and groups add up to for each kind of content, so a choice can be looked at before it's
   * saved. It asks the same question as the action itself and changes nothing.
   */
  accessSummary(p: Principal, choice: { roles: readonly Role[]; groups?: readonly string[] }): AccessSummary {
    this.require(p, "principals:manage", "check what people can do");
    const fromGroups = this.groups(p).flatMap((g) => (choice.groups?.includes(g.id) ? g.roles : []));
    const roles = [...new Set([...choice.roles, ...fromGroups])];
    const them: Principal = { id: "", kind: "user", name: "", ...this.withRoles(roles) };
    const reach = (verb: string, type: string) => this.decide(them, `content:${verb}:${type}`).reach;
    return {
      roles,
      everything: can(them, "principals:manage"),
      types: this.roleTypes().map((type) => ({
        type,
        readDrafts: reach("readDrafts", type),
        write: reach("write", type),
        publish: reach("publish", type),
        delete: reach("delete", type),
        rules: this.typeRules(them, type),
      })),
      also: ["media:write", "redirects:write", "content:rawHtml", "members:manage"].filter((perm) => can(them, perm)),
    };
  }

  /** Sharing is for people, and for whoever the item belongs to: a share can't be passed on. */
  private mayShare(p: Principal, row: { type: string; created_by: string }): boolean {
    return (
      p.kind === "user" &&
      this.roleTypes().includes(row.type) &&
      (this.holdsPlain(p, `content:write:${row.type}`, { created_by: row.created_by }) ||
        // Someone limited to some fields or items can pass on only what they made.
        (row.created_by === p.id && this.holds(p, `content:write:${row.type}`, { created_by: row.created_by })))
    );
  }

  /**
   * A page of documents for the admin's lists: drafts included, searched by title or slug,
   * filtered by where they stand, newest change first unless sorted otherwise.
   */
  browse(
    p: Principal,
    type: string,
    options: {
      search?: string;
      status?: "draft" | "live" | "changes" | "scheduled" | "unpublished";
      /** Only items linked to this id through the named field (such as `categories`), or to nothing ("none"). */
      linked?: Record<string, string>;
      /** Only items by this author: an id from `authors`. */
      author?: string;
      sort?: "updated" | "created" | "title";
      page?: number;
      pageSize?: number;
      locale?: string;
    } = {},
  ): { docs: Doc[]; total: number; scheduled: Set<string> } {
    const def = this.typeDef(type);
    const scope = this.requireDrafts(p, type);
    const titleField = def.title ?? "title";
    const head = "COALESCE(d.draft_version_id, d.published_version_id)";
    const clauses = ["d.type = ?", "d.locale = ?", "d.deleted_at IS NULL", `${head} IS NOT NULL`, scope.sql];
    const params: (string | number)[] = [type, options.locale ?? this.defaultLocale, ...scope.params];
    const search = options.search?.trim();
    if (search) {
      const like = `%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      clauses.push(`(json_extract(v.data, ?) LIKE ? ESCAPE '\\' OR d.slug LIKE ? ESCAPE '\\')`);
      params.push(`$.${titleField}`, like, like);
    }
    for (const [field, id] of Object.entries(options.linked ?? {})) {
      const f = Object.hasOwn(def.fields, field) ? def.fields[field] : undefined;
      if (f?.kind !== "reference") continue;
      // Filtering by a hidden field would give away what's in it.
      if (!this.sees(p, type, field)) clauses.push("0");
      // One link is stored as an id and several as a list; json_each reads both.
      const links = "SELECT 1 FROM json_each(v.data, ?) WHERE value";
      if (id === "none") {
        clauses.push(`NOT EXISTS (${links} IS NOT NULL)`);
        params.push(`$."${field}"`);
      } else {
        clauses.push(`EXISTS (${links} = ?)`);
        params.push(`$."${field}"`, id);
      }
    }
    if (options.author) {
      clauses.push(`${this.authorSql(p, type)} = ?`);
      params.push(options.author);
    }
    const scheduledIds = "SELECT document_id FROM schedules";
    switch (options.status) {
      case "draft":
        clauses.push("d.published_version_id IS NULL", `d.id NOT IN (${scheduledIds})`);
        break;
      case "live":
        clauses.push("d.published_version_id IS NOT NULL AND d.draft_version_id IS NULL");
        break;
      case "changes":
        clauses.push("d.published_version_id IS NOT NULL AND d.draft_version_id IS NOT NULL");
        break;
      case "scheduled":
        clauses.push(`d.id IN (${scheduledIds})`);
        break;
      case "unpublished":
        clauses.push("d.status = 'archived'");
        break;
    }
    const order =
      options.sort === "title"
        ? `lower(json_extract(v.data, '$.${titleField.replace(/[^\w]/g, "")}')) ASC, d.id`
        : options.sort === "created"
          ? "d.created_at DESC, d.id"
          : "d.updated_at DESC, d.id";
    const pageSize = Math.min(Math.max(options.pageSize ?? 50, 1), 1000);
    const pageNo = Math.max(options.page ?? 1, 1);
    const from = `FROM documents d JOIN versions v ON v.id = ${head} WHERE ${clauses.join(" AND ")}`;
    const total = (this.db.prepare(`SELECT count(*) AS n ${from}`).get(...params) as { n: number }).n;
    const rows = this.db
      .prepare(`SELECT d.id ${from} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(pageNo - 1) * pageSize}`)
      .all(...params) as { id: string }[];
    const scheduled = new Set(
      (this.db.prepare(`${scheduledIds} WHERE document_id IN (SELECT value FROM json_each(?))`).all(
        JSON.stringify(rows.map((r) => r.id)),
      ) as { document_id: string }[]).map((r) => r.document_id),
    );
    return { docs: rows.map((r) => this.view(p, this.load(r.id, "head"))), total, scheduled };
  }

  /** Everything a plugin collected in one of its types, to take somewhere else. Kept in the activity log. */
  exportCollected(p: Principal, type: string): Doc[] {
    if (!this.privateTypes.has(type)) throw new ContentFlurryError("CF-DOC005", { type, known: [...this.privateTypes].join(", ") });
    const docs: Doc[] = [];
    for (let page = 1; ; page++) {
      const found = this.browse(p, type, { sort: "created", page, pageSize: 1000 });
      docs.push(...found.docs);
      if (!found.docs.length || docs.length >= found.total) break;
    }
    this.audit(p, "content.export", `type:${type}`, `Downloaded ${docs.length} of ${type}`);
    return docs;
  }

  /**
   * Drafts someone has to look at before they go live: written by Claude, a plugin, or a person
   * who can't publish what they wrote, and not already scheduled. Newest first, only types `p` can
   * see drafts of, and never agents' private types.
   */
  needsReview(p: Principal, limit = 20): { docs: { doc: Doc; by: string }[]; total: number } {
    // Plugin data (such as subscribers) isn't content to review.
    const types = Object.keys(this.types).filter(
      (t) => !this.privateTypes.has(t) && this.allowed(p, `content:readDrafts:${t}`),
    );
    if (!types.length) return { docs: [], total: 0 };
    const people = this.db.prepare("SELECT id FROM principals WHERE kind = 'user' AND removed_at IS NULL").all() as { id: string }[];
    const cannot = people.flatMap(({ id }) => {
      // Their roles, even while they're paused: what they left waiting still needs a look.
      const them: Principal = { id, kind: "user", name: "", ...this.withRoles(this.rolesOf(id)) };
      const own = { created_by: id };
      return types
        .filter((t) => this.holds(them, `content:write:${t}`, own) && !this.holds(them, `content:publish:${t}`, own))
        .map((t) => `${id} ${t}`);
    });
    const from = `FROM documents d JOIN versions v ON v.id = d.draft_version_id
      WHERE d.deleted_at IS NULL AND d.type IN (SELECT value FROM json_each(?))
        AND d.id NOT IN (SELECT document_id FROM schedules)
        AND (v.created_by LIKE 'agent:%' OR v.created_by LIKE 'plugin:%' OR
          v.created_by || ' ' || d.type IN (SELECT value FROM json_each(?)))`;
    const args = [JSON.stringify(types), JSON.stringify(cannot)];
    const total = (this.db.prepare(`SELECT count(*) AS n ${from}`).get(...args) as { n: number }).n;
    const rows = this.db
      .prepare(`SELECT d.id, v.created_by ${from} ORDER BY v.created_at DESC LIMIT ${Math.min(Math.max(limit, 1), 100)}`)
      .all(...args) as { id: string; created_by: string }[];
    return {
      docs: rows.map((r) => ({
        doc: this.view(p, this.load(r.id, "head")),
        by: r.created_by.startsWith("agent:") && !r.created_by.startsWith(keyIdPrefix) ? "Claude" : r.created_by.startsWith("plugin:") ? `the ${r.created_by.slice(7)} plugin` : this.authorName(p, r.created_by),
      })),
      total,
    };
  }

  /** The soonest scheduled publishes `p` can see. */
  upcoming(p: Principal, limit = 5): { doc: Doc; at: string }[] {
    const rows = this.db
      .prepare("SELECT document_id, publish_at FROM schedules ORDER BY publish_at LIMIT 100")
      .all() as { document_id: string; publish_at: string }[];
    const out: { doc: Doc; at: string }[] = [];
    for (const r of rows) {
      const doc = this.load(r.document_id, "head");
      if (this.privateTypes.has(doc.type) || !this.holds(p, `content:readDrafts:${doc.type}`, this.row(r.document_id))) continue;
      out.push({ doc: this.view(p, doc), at: r.publish_at });
      if (out.length >= limit) break;
    }
    return out;
  }

  /** How many versions of each document are kept. */
  get versionLimit(): number {
    return this.keepVersions;
  }

  bySlug(p: Principal, type: string, slug: string, locale?: string): Doc | null {
    return this.query(p, type, { where: { slug }, limit: 1, ...(locale ? { locale } : {}) })[0] ?? null;
  }

  /** Resolve a public URL path to a published document or a redirect. */
  resolvePath(p: Principal, path: string, locale = this.defaultLocale): PathMatch {
    const route = this.db
      .prepare("SELECT document_id FROM routes WHERE path = ? AND locale = ?")
      .get(path, locale) as { document_id: string } | undefined;
    if (route && !this.opens(p, this.row(route.document_id))) return { kind: "private" };
    if (route) return { kind: "document", doc: this.get(p, route.document_id) };
    const redirect = this.db
      .prepare("SELECT to_path, status FROM redirects WHERE from_path = ? AND locale = ?")
      .get(path, locale) as { to_path: string; status: number } | undefined;
    return redirect ? { kind: "redirect", to: redirect.to_path, status: redirect.status } : { kind: "none" };
  }

  /** Ids of live documents whose current version references `id`. */
  whereUsed(id: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT d.id FROM refs r JOIN documents d ON d.id = r.from_document_id
         WHERE r.to_id = ? AND d.deleted_at IS NULL
           AND r.from_version_id IN (d.published_version_id, d.draft_version_id)`,
      )
      .all(id) as { id: string }[];
    return rows.map((r) => r.id);
  }

  auditLog(p: Principal, limit = 100): ActivityEntry[] {
    return this.activity(p, { limit }).entries;
  }

  /**
   * Recent errors with their stack traces, newest first: for the owner only, not admins or agents,
   * because a trace shows how the server is laid out. `null` when this site doesn't keep them.
   */
  errors(p: Principal): ErrorEntry[] | null {
    this.requireOwner(p, "see errors");
    return this.errorLog?.list() ?? null;
  }

  clearErrors(p: Principal): void {
    this.requireOwner(p, "clear errors");
    this.errorLog?.clear();
    this.audit(p, "errors.clear", "errors", "Cleared the list of errors");
  }

  /** Whether `p` has an Errors page to open. */
  hasErrors(p: Principal): boolean {
    return Boolean(this.errorLog) && p.kind === "user" && p.role === "owner";
  }

  private requireOwner(p: Principal, action: string): void {
    if (p.kind === "user" && p.role === "owner") return;
    this.recordSecurity({ action: "request.denied", principalId: p.id, target: "site:errors", summary: `Not allowed to ${action}` });
    throw new ContentFlurryError("CF-AUTH001", { principal: p.name, action, permission: "site:errors" });
  }

  /**
   * The activity log, newest first, filtered by person, kind and dates. "security" is sign-ins,
   * sign-outs and refused requests; "changes" is everything people and agents did to the site.
   */
  activity(
    p: Principal,
    filter: { principalId?: string; kind?: "security" | "changes"; since?: string; until?: string; limit?: number; offset?: number } = {},
  ): { entries: ActivityEntry[]; total: number } {
    this.require(p, "audit:read", "read the audit log");
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (filter.principalId) {
      where.push("(principal_id = ? OR for_id = ? OR target = ?)");
      args.push(filter.principalId, filter.principalId, filter.principalId);
    }
    const security = "(action LIKE 'signin%' OR action = 'signout' OR action LIKE 'request.%' OR action = 'person.signOut')";
    if (filter.kind === "security") where.push(security);
    if (filter.kind === "changes") where.push(`NOT ${security}`);
    if (filter.since) {
      where.push("at >= ?");
      args.push(filter.since);
    }
    if (filter.until) {
      where.push("at < ?");
      args.push(filter.until);
    }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = (this.db.prepare(`SELECT count(*) AS n FROM audit_log ${clause}`).get(...args) as { n: number }).n;
    const rows = this.db
      .prepare(`SELECT at, principal_id, for_id, action, target, summary, ip FROM audit_log ${clause} ORDER BY at DESC, rowid DESC LIMIT ? OFFSET ?`)
      .all(...args, Math.min(filter.limit ?? 100, 10_000), filter.offset ?? 0) as {
      at: string;
      principal_id: string;
      for_id: string | null;
      action: string;
      target: string;
      summary: string;
      ip: string | null;
    }[];
    return {
      total,
      entries: rows.map((r) => ({
        at: r.at,
        principalId: r.principal_id,
        ...(r.for_id ? { forId: r.for_id } : {}),
        action: r.action,
        target: r.target,
        summary: r.summary,
        ip: r.ip,
      })),
    };
  }

  // ---------- internals ----------

  /** A type whose address the owner can change. Others come back as they are. */
  private addressed(type: string, def: TypeDef): TypeDef {
    const usual = def.kind === "collection" && type !== "page" ? prefixOf(def.route) : null;
    if (usual === null) {
      this.usualPrefixes.delete(type);
      return def;
    }
    this.usualPrefixes.set(type, usual);
    // Read through, so every part of the site follows the owner's choice as soon as it's made.
    return Object.defineProperty({ ...def }, "route", {
      enumerable: true,
      get: () => routeUnder(this.chosenPrefixes().get(type) ?? usual),
    });
  }

  /**
   * Add or update the types plugins own, after a plugin loads or the owner switches its version. One
   * without a `route` is private, also to agents. One with a `route` is content like any other (D-140).
   * A plugin can't replace a built-in or config type. Returns the types that had to stay private.
   */
  setPluginTypes(types: Record<string, TypeDef>): string[] {
    const kept: string[] = [];
    for (const [name, def] of Object.entries(types)) {
      if (name in this.types && !this.pluginDefs.has(name)) {
        throw new Error(`A plugin can't redefine the type ${name}.`);
      }
      const open = Boolean(def.route) && this.opensType(name);
      if (def.route && !open) kept.push(name);
      const { route: _, ...hidden } = def;
      this.pluginDefs.set(name, def);
      this.types[name] = this.addressed(name, open ? def : hidden);
      if (open) this.privateTypes.delete(name);
      else {
        this.privateTypes.add(name);
        this.closeType(name);
      }
      this.validators.delete(name);
    }
    return kept;
  }

  /**
   * Whether a plugin's type can have pages. What was stored while it was private may be about people,
   * so a later version of the plugin can't put it on the site.
   */
  private opensType(name: string): boolean {
    if (this.db.prepare("SELECT 1 FROM open_plugin_types WHERE type = ?").get(name)) return true;
    if (this.holdsAny(name)) return false;
    this.db.prepare("INSERT INTO open_plugin_types (type) VALUES (?)").run(name);
    return true;
  }

  /** A type that had pages and no longer does: nothing of it stays reachable. */
  private closeType(name: string): void {
    if (!this.db.prepare("DELETE FROM open_plugin_types WHERE type = ?").run(name).changes) return;
    this.tx(() => {
      this.db.prepare("DELETE FROM routes WHERE document_id IN (SELECT id FROM documents WHERE type = ?)").run(name);
      this.db.prepare("DELETE FROM search WHERE type = ?").run(name);
    });
    this.emitTags(["routes", "search", `type:${name}`]);
  }

  /** Whether a type holds people's personal data (a plugin's), kept away from AI agents by default. */
  isPrivateType(type: string): boolean {
    return this.privateTypes.has(type);
  }

  /** Whether an AI agent may see this type at all (see `privateTypes`). */
  agentMaySee(p: Principal, type: string): boolean {
    if (p.kind !== "agent") return true;
    if (this.beyondKeys(p, type)) return false;
    if (p.paused || (p.limits ?? []).some((limit) => !this.holds(limit, `content:read:${type}`))) return false;
    if (!this.privateTypes.has(type)) return true;
    return (p.grants ?? []).some((g) => g.startsWith("content:") && g.endsWith(`:${type}`));
  }

  /** The same check as `require`, as a yes or no. */
  private allowed(p: Principal, permission: Permission): boolean {
    return this.holds(p, permission);
  }

  /** Whether `p` has a permission, for everything of its kind or for one document. */
  private holds(p: Principal, permission: Permission, doc?: Origin): boolean {
    return this.holdsAlone(p, permission, doc) && this.limitsOn(p, permission).every((limit) => this.holds(limit, permission, doc));
  }

  /**
   * Whose access an agent has to stay within for this. The roles it's limited to are about content;
   * whether it may suggest theme or plugin changes has its own switch.
   */
  private limitsOn(p: Principal, permission: Permission): readonly Principal[] {
    // Only `principal` fills in the limits, so one that skipped it is a mistake, not a way round them.
    if (p.for && !p.limits) throw new Error("An agent working for someone has to come from broker.principal().");
    const limits = p.limits ?? [];
    return ownSwitches.includes(permission) ? limits.filter((limit) => limit.id !== p.id) : limits;
  }

  /** Which of an agent's limits stops it doing something it could otherwise do. */
  private limitOn(p: Principal, permission: Permission, doc?: Origin): "paused" | "reach" | "person" | undefined {
    if (p.kind !== "agent") return undefined;
    if (p.paused) return "paused";
    if (!this.holdsAlone(p, permission, doc)) return undefined;
    const limit = this.limitsOn(p, permission).find((l) => !this.holds(l, permission, doc));
    return limit && (limit.id === p.id ? "reach" : "person");
  }

  /** `holds`, without an agent's limits. */
  private holdsAlone(p: Principal, permission: Permission, doc?: Origin): boolean {
    // Nobody is there to confirm, so a sensitive action isn't open to them whatever they were granted.
    if ((p.kind === "agent" || p.kind === "plugin") && this.isSensitive(permission)) return false;
    const [area, verb, type] = permission.split(":");
    if (area === "content" && type && this.beyondKeys(p, type)) return false;
    if (this.plainAlone(p, permission, doc)) return true;
    if (!doc || area !== "content" || !verb || !type) return false;
    return this.rulesFor(p, { ...doc, type }).some((r) => ruleAllows(r, verb));
  }

  /** Outside tools only reach what a role can be given: not the site's settings, its design or what plugins keep. */
  private beyondKeys(p: Principal, type: string): boolean {
    return p.id.startsWith(keyIdPrefix) && type !== "*" && !this.roleTypes().includes(type);
  }

  /** The "Some" rules a person's role has for a type. */
  private typeRules(p: Principal, type: string): RoleRule[] {
    if (p.kind !== "user" || !p.roleRules?.length || !this.roleTypes().includes(type)) return [];
    return p.roleRules.filter((r) => r.type === type);
  }

  /**
   * The "Some" rules that cover an item as it is now, or as `data`. For one that isn't saved yet,
   * the conditions are left for when it is.
   */
  private rulesFor(
    p: Principal,
    item: Origin & { type: string },
    as: { data?: Data; own?: boolean; shared?: boolean } = {},
  ): RoleRule[] {
    const rules = this.typeRules(p, item.type);
    if (!rules.length) return [];
    const own = as.own ?? owns(p, item);
    const shared = as.shared ?? Boolean(item.id && this.isShared(item.id, p.id));
    const data = as.data ?? (item.id ? this.headData(item.id) : null);
    return rules.filter(
      (r) =>
        (r.reach === "all" || own || (r.reach === "shared" && shared)) &&
        (!data || meets(r.where, data, this.types[item.type])),
    );
  }

  private headData(id: string): Data {
    // Rules also decide about what's in the trash.
    const row = this.db.prepare("SELECT COALESCE(draft_version_id, published_version_id) AS head FROM documents WHERE id = ?").get(id) as
      | { head: string | null }
      | undefined;
    return row?.head ? this.versionData(row.head) : {};
  }

  private titleOf(type: string): string {
    return this.types[type]?.title ?? "title";
  }

  /** Fields someone can see and change on an item. Plain permissions cover them all. */
  private fieldsOf(p: Principal, item: Origin & { type: string }): FieldAccess {
    if (p.limits?.length) {
      const within = p.limits.map((limit) => this.fieldsOf(limit, item));
      const shared = (lists: ("all" | string[])[]) =>
        lists.reduce((a, b) => (a === "all" ? b : b === "all" ? a : a.filter((field) => b.includes(field))), "all");
      return { read: shared(within.map((w) => w.read)), edit: shared(within.map((w) => w.edit)) };
    }
    if (!this.typeRules(p, item.type).length) return { read: "all", edit: "all" };
    const full = (verb: string) => this.holdsPlain(p, `content:${verb}:${item.type}`, item);
    const rules = this.rulesFor(p, item);
    const union = (lists: ("all" | string[])[]) =>
      lists.includes("all") ? ("all" as const) : [...new Set(lists.flat())];
    const edit = full("write") ? "all" : union(rules.map((r) => r.edit));
    const read = edit === "all" || full("readDrafts") ? "all" : union([[this.titleOf(item.type), "slug"], edit, ...rules.map((r) => r.read)]);
    return { read, edit };
  }

  /** A document with only the fields `p` can see. Everything that leaves the broker goes through here. */
  private view(p: Principal, doc: Doc): Doc {
    if (![p, ...(p.limits ?? [])].some((q) => this.typeRules(q, doc.type).length)) return doc;
    const { read } = this.fieldsOf(p, this.row(doc.id));
    return { ...doc, data: this.visible(read, doc.data) };
  }

  private visible(read: FieldAccess["read"], data: Data): Data {
    return read === "all" ? data : Object.fromEntries(Object.entries(data).filter(([name]) => read.includes(name)));
  }

  /** The fields that differ between two versions. */
  private changed(type: string, a: Data, b: Data): string[] {
    const fields = this.types[type]?.fields ?? {};
    return Object.keys(fields).filter((k) => !sameData({ [k]: a[k] }, { [k]: b[k] }, fields));
  }

  private refuse(p: Principal, type: string, action: string, reason: string): never {
    this.recordSecurity({ action: "request.denied", principalId: p.id, forId: p.for?.id, target: `content:write:${type}`, summary: `Not allowed to ${action}` });
    throw new ContentFlurryError("CF-AUTH007", { principal: p.name, action, reason });
  }

  /**
   * A change by someone whose role opens only some fields or items. Each changed field needs a rule
   * that opens it and covers the item both before and after, so a change can't pull an item into
   * reach or push it out.
   */
  private checkEdit(p: Principal, row: DocRow, before: Data, after: Data, sent: readonly string[] = [], actor = p): void {
    if (p.kind === "agent") {
      for (const limit of p.limits ?? [])
        if (!this.holdsPlain(limit, `content:write:${row.type}`, row)) this.checkEdit(limit, row, before, after, sent, actor);
      return;
    }
    const action = `save this ${row.type}`;
    const { read } = this.fieldsOf(p, row);
    const rules = this.rulesFor(p, row);
    // Two rules mean "or", so a change may leave one as long as another opens the same field.
    const then = this.rulesFor(p, row, { data: after });
    const opening = (field: string) => rules.filter((r) => covers(r.edit, field));
    const label = (field: string) => `“${this.types[row.type]?.fields[field]?.label ?? field}”`;
    // Refused even when nothing changed, or sending guesses would reveal what a hidden field holds.
    if (sent.some((field) => !covers(read, field) && !opening(field).length))
      this.refuse(actor, row.type, action, "it includes a field your role doesn't open");
    for (const field of this.changed(row.type, before, after)) {
      const open = opening(field);
      if (!open.length)
        this.refuse(actor, row.type, action, covers(read, field) ? `your role can't change ${label(field)}` : "it changes a field your role doesn't open");
      if (!then.some((r) => covers(r.edit, field)))
        this.refuse(actor, row.type, action, `changing ${label(field)} would take it outside what your role covers`);
    }
  }

  /** A new item by someone whose role opens only some fields or items. */
  private checkCreate(p: Principal, type: string, data: Data, actor = p): void {
    const action = `create this ${type}`;
    const own = { type, ...originOf(actor) };
    if (p.kind === "agent") {
      for (const limit of p.limits ?? [])
        if (!this.holdsPlain(limit, `content:write:${type}`, own)) this.checkCreate(limit, type, data, actor);
      return;
    }
    const possible = this.rulesFor(p, own);
    const now = this.rulesFor(p, own, { data });
    // Without a title nobody could tell it apart, so a role that can't write one can't start items.
    for (const field of new Set([this.titleOf(type), ...this.changed(type, {}, data)])) {
      if (!possible.some((r) => covers(r.edit, field))) this.refuse(actor, type, action, "it needs a field your role doesn't open");
      if (!now.some((r) => covers(r.edit, field)))
        this.refuse(actor, type, action, `it isn't one your role covers yet${conditionFields(possible, this.types[type])}`);
    }
  }

  /**
   * Publishing puts every waiting change live. Someone whose role opens only some fields can't
   * publish another person's changes to the rest. Says what's in the way, or null.
   */
  private othersWaiting(p: Principal, row: DocRow): string | null {
    for (const limit of p.limits ?? []) {
      const reason = this.othersWaiting(limit, row);
      if (reason) return reason;
    }
    if (!row.draft_version_id || !this.typeRules(p, row.type).length) return null;
    const { read, edit } = this.fieldsOf(p, row);
    const writes = this.typeRules(p, row.type).some((r) => ruleAllows(r, "write"));
    const open = writes || edit === "all" ? edit : read;
    const live = row.published_version_id ? this.versionData(row.published_version_id) : {};
    const others = this.changed(row.type, live, this.versionData(row.draft_version_id)).filter((field) => !covers(open, field));
    return others.length ? "it has changes waiting in fields your role doesn't open, so someone who can change those has to publish it" : null;
  }

  private checkWaiting(p: Principal, row: DocRow): void {
    const reason = this.othersWaiting(p, row);
    if (reason) this.refuse(p, row.type, `publish this ${row.type}`, reason);
  }

  /** `holds`, from the role's plain permissions alone: everything about the item, or nothing. */
  private holdsPlain(p: Principal, permission: Permission, doc?: Origin): boolean {
    return this.plainAlone(p, permission, doc) && this.limitsOn(p, permission).every((limit) => this.holdsPlain(limit, permission, doc));
  }

  private plainAlone(p: Principal, permission: Permission, doc?: Origin): boolean {
    const [area, verb, target] = permission.split(":");
    // What a plugin keeps about people isn't part of "all content": a role, agent or other plugin
    // needs it by name. People who manage the site have it, since they chose the plugin.
    if (area === "content" && target !== undefined && this.privateTypes.has(target)) {
      const named = (p.grants ?? []).includes(`content:${verb}:${target}`);
      if (p.kind === "agent" || p.kind === "plugin") return !p.paused && named;
      if (p.kind === "user" && !named && !this.decide(p, "principals:manage", false).allowed) return false;
    }
    const own = doc !== undefined && owns(p, doc);
    if (this.decide(p, permission, own).allowed) return true;
    // Only look for a share when it could matter.
    return Boolean(doc?.id && this.decide(p, permission, false, true).allowed && this.isShared(doc.id, p.id));
  }

  private isShared(documentId: string, principalId: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM shares WHERE document_id = ? AND principal_id = ?").get(documentId, principalId));
  }

  /**
   * Which drafts of a type `p` may see, as a condition on `documents d` for a list: all of them, or
   * only their own, or also those shared with them. `null` when none. A type with a single document
   * (the site's settings, the design) isn't anyone's own, so it needs the full permission.
   */
  private draftScope(p: Principal, type: string): { sql: string; params: string[] } | null {
    const permission = `content:readDrafts:${type}`;
    if (this.holds(p, permission)) return { sql: "1 = 1", params: [] };
    if (p.limits?.length) {
      const within = [this.draftScope({ ...p, limits: [] }, type), ...p.limits.map((limit) => this.draftScope(limit, type))];
      const scopes = within.flatMap((scope) => (scope ? [scope] : []));
      if (scopes.length < within.length) return null;
      return { sql: `(${scopes.map((scope) => scope.sql).join(" AND ")})`, params: scopes.flatMap((scope) => scope.params) };
    }
    if (this.types[type]?.kind === "singleton" || !this.holds(p, permission, originOf(p))) return null;
    const reaching = (reach: "all" | "shared" | "own") =>
      reach === "shared"
        ? { sql: "(d.created_by = ? OR d.agent_id = ? OR d.id IN (SELECT document_id FROM shares WHERE principal_id = ?))", params: [p.id, p.id, p.id] }
        : reach === "own"
          ? { sql: "(d.created_by = ? OR d.agent_id = ?)", params: [p.id, p.id] }
          : { sql: "1 = 1", params: [] };
    const plain = this.decide(p, permission, true).reach;
    const parts = plain === "none" ? [] : [reaching(plain)];
    for (const rule of this.typeRules(p, type)) {
      const { sql, params } = reaching(rule.reach);
      parts.push({
        sql: `(${sql} AND cf_meets(?, ?, (SELECT data FROM versions WHERE id = COALESCE(d.draft_version_id, d.published_version_id))))`,
        params: [...params, type, JSON.stringify(rule.where)],
      });
    }
    return { sql: `(${parts.map((part) => part.sql).join(" OR ")})`, params: parts.flatMap((part) => part.params) };
  }

  /** `draftScope`, refusing someone who may see none. */
  private requireDrafts(p: Principal, type: string): { sql: string; params: string[] } {
    const scope = this.draftScope(p, type);
    if (!scope) this.require(p, `content:readDrafts:${type}`, `see ${type} drafts`);
    return scope ?? { sql: "1 = 0", params: [] };
  }

  private require(p: Principal, permission: Permission, action: string, doc?: Origin): void {
    if (!this.holds(p, permission, doc)) {
      const unattended = (p.kind === "agent" || p.kind === "plugin") && this.isSensitive(permission);
      this.recordSecurity({ action: "request.denied", principalId: p.id, forId: p.for?.id, target: permission, summary: `Not allowed to ${action}` });
      if (unattended) throw new ContentFlurryError("CF-AUTH009", { principal: p.name, action });
      const limit = this.limitOn(p, permission, doc);
      if (p.id.startsWith(keyIdPrefix))
        throw new ContentFlurryError("CF-API002", {
          principal: p.name,
          action,
          reason: limit === "person" ? "the person who made it can't do that either" : limit === "paused" ? "it has ended" : "it isn't something this key allows",
        });
      if (limit)
        throw new ContentFlurryError("CF-AUTH011", {
          principal: p.name,
          action,
          reason: {
            paused: "it's paused",
            reach: "it's outside the roles Claude is limited to on this site",
            person: "the person it's working for can't do that either",
          }[limit],
        });
      const [area, , type] = permission.split(":");
      if (area === "content" && type && this.roleTypes().includes(type) && !this.typeChoice(type))
        throw new ContentFlurryError("CF-AUTH006", { principal: p.name, action, type });
      throw new ContentFlurryError("CF-AUTH001", { principal: p.name, action, permission });
    }
    if (this.isSensitive(permission)) this.confirmed(p, action);
  }

  /**
   * For changes to who has access, what code runs, or that can't be taken back: allowed, and the
   * person proved who they are in the last few minutes. It's checked here, with the permission, so
   * no page or route can forget it. Taking access away from a session or a plugin doesn't ask, so
   * stopping trouble is never slower.
   */
  private requireConfirmed(p: Principal, permission: Permission, action: string): void {
    this.require(p, permission, action);
    this.confirmed(p, action);
  }

  private confirmed(p: Principal, action: string): void {
    if (this.confirmChanges && p.confirmed === false) throw new ContentFlurryError("CF-AUTH008", { action });
  }

  /** Whether the owner or an admin chose to ask for a passkey before this. */
  private isSensitive(permission: Permission): boolean {
    if (!/^(content:(publish|delete):|theme:activate$)/.test(permission)) return false;
    return Boolean(this.db.prepare("SELECT 1 FROM sensitive_actions WHERE action = ?").get(permission));
  }

  /**
   * The actions that can be made to ask for a passkey: publishing and trashing each kind of content,
   * changing the design or site settings, and switching the theme. Changes to people, roles,
   * plugins, Claude and backups always ask, and aren't here, so nobody can turn that off.
   */
  sensitiveActions(p: Principal): { action: Permission; asks: boolean }[] {
    this.require(p, "principals:manage", "see which actions ask for a passkey");
    const singletons = Object.keys(this.types).filter((t) => this.types[t]?.kind === "singleton" && !this.privateTypes.has(t));
    return [
      ...this.roleTypes().flatMap((t) => [`content:publish:${t}`, `content:delete:${t}`]),
      ...singletons.map((t) => `content:publish:${t}`),
      "theme:activate",
    ].map((action) => ({ action, asks: this.isSensitive(action) }));
  }

  /**
   * Choose which of those ask for a passkey. An action that does is for people only: Claude and
   * plugins can't confirm, so they leave it to someone who can.
   */
  setSensitiveActions(p: Principal, actions: readonly Permission[]): void {
    this.requireConfirmed(p, "roles:manage", "choose which actions ask for a passkey");
    const now = this.sensitiveActions(p);
    const unknown = actions.find((a) => !now.some((n) => n.action === a));
    if (unknown) throw new ContentFlurryError("CF-DOC001", { what: "action", id: unknown });
    const on = now.filter((n) => !n.asks && actions.includes(n.action)).map((n) => n.action);
    const off = now.filter((n) => n.asks && !actions.includes(n.action)).map((n) => n.action);
    if (!on.length && !off.length) return;
    this.tx(() => {
      for (const a of on) this.db.prepare("INSERT INTO sensitive_actions (action, decided_at) VALUES (?, ?)").run(a, this.now());
      for (const a of off) this.db.prepare("DELETE FROM sensitive_actions WHERE action = ?").run(a);
      this.audit(
        p,
        "roles.sensitive",
        "sensitive-actions",
        [on.length && `Ask for a passkey before ${on.join(", ")}`, off.length && `No longer ask before ${off.join(", ")}`].filter(Boolean).join(". "),
      );
    });
  }

  /**
   * Stop now if any of these would ask for a passkey partway through, for work done in several
   * steps. Without it, the first steps would be saved and the last one refused.
   */
  confirmBefore(p: Principal, permissions: readonly Permission[], action: string): void {
    if (permissions.some((x) => this.isSensitive(x))) this.confirmed(p, action);
  }

  private typeDef(type: string): TypeDef {
    const def = this.types[type];
    if (!def) throw new ContentFlurryError("CF-DOC005", { type, known: Object.keys(this.types).join(", ") });
    return def;
  }

  /** HTML blocks already in a document may stay or go; adding or changing one takes a permission. */
  private checkHtml(p: Principal, before: Data, after: Data): void {
    const had = new Set(htmlBlocksIn(before));
    if (htmlBlocksIn(after).some((html) => !had.has(html))) {
      this.require(p, "content:rawHtml", "add or change an HTML block");
    }
  }

  /** Only what the type has a field for today. */
  private known(type: string, data: Data): Data {
    const fields = this.types[type]?.fields ?? {};
    return Object.fromEntries(Object.entries(data).filter(([k]) => Object.hasOwn(fields, k)));
  }

  private validate(type: string, data: Data, mode: "draft" | "full"): Data {
    let v = this.validators.get(type);
    if (!v) {
      const full = typeToZod(this.typeDef(type));
      v = { full, draft: full.partial() };
      this.validators.set(type, v);
    }
    const result = (mode === "full" ? v.full : v.draft).safeParse(data);
    if (result.success) return result.data as Data;
    const issues = result.error.issues
      .map((i) => `${i.path.join(".") || "(fields)"}: ${i.message}`)
      .join("; ");
    throw new ContentFlurryError("CF-DOC002", { type, issues });
  }

  private indexedColumn(def: TypeDef, type: string, field: string): string {
    const f = def.fields[field];
    if (!f || !(f.indexed || f.unique)) throw new ContentFlurryError("CF-QRY001", { field, type });
    // Field names are checked against the schema above, so interpolating them is safe.
    return field === "slug" ? "d.slug" : `json_extract(v.data, '$.${field}')`;
  }

  private row(id: string): DocRow {
    const row = this.db.prepare("SELECT * FROM documents WHERE id = ? AND deleted_at IS NULL").get(id) as
      | DocRow
      | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "document", id });
    return row;
  }

  private load(id: string, which: "head" | "published"): Doc {
    const row = this.row(id);
    const versionId =
      which === "published" ? row.published_version_id : (row.draft_version_id ?? row.published_version_id);
    if (!versionId) throw new ContentFlurryError("CF-DOC001", { what: row.type, id });
    return {
      id: row.id,
      type: row.type,
      locale: row.locale,
      status: row.status,
      audience: row.audience,
      slug: row.slug,
      versionId,
      data: this.versionData(versionId),
      publishedVersionId: row.published_version_id,
      draftVersionId: row.draft_version_id,
      createdBy: row.created_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mediaById(id: string): Media {
    const row = this.db
      .prepare("SELECT id, filename, mime, size, width, height, alt, caption, created_at, variants, focus_x, focus_y, folder, open, deleted_at FROM media WHERE id = ?")
      .get(id) as MediaRow | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "image", id });
    const widths = row.variants ? (JSON.parse(row.variants) as number[]) : [];
    return {
      id: row.id,
      filename: row.filename,
      mime: row.mime,
      size: row.size,
      width: row.width,
      height: row.height,
      alt: row.alt,
      caption: row.caption,
      url: `/media/${row.id}/${row.filename}`,
      widths,
      srcset:
        widths.length && row.width
          ? [
              ...widths.map((w) => `/media/${row.id}/${sizedName(w)} ${w}w`),
              `/media/${row.id}/${row.filename} ${row.width}w`,
            ].join(", ")
          : "",
      focus: { x: row.focus_x, y: row.focus_y },
      folder: row.folder,
      open: row.open !== 0,
      createdAt: row.created_at,
      deletedAt: row.deleted_at,
    };
  }

  private versionData(versionId: string, documentId?: string): Data {
    const row = this.db.prepare("SELECT document_id, data FROM versions WHERE id = ?").get(versionId) as
      | { document_id: string; data: string }
      | undefined;
    if (!row || (documentId && row.document_id !== documentId)) {
      throw new ContentFlurryError("CF-DOC001", { what: "version", id: versionId });
    }
    return JSON.parse(row.data) as Data;
  }

  private versionCreatedAt(versionId: string): string {
    const row = this.db.prepare("SELECT created_at FROM versions WHERE id = ?").get(versionId) as { created_at: string };
    return row.created_at;
  }

  private insertVersion(
    versionId: string,
    documentId: string,
    data: Data,
    p: Principal,
    now: string,
    message: string | null,
    parent: string | null,
  ): void {
    this.db
      .prepare(
        `INSERT INTO versions (id, document_id, data, created_by, created_at, message, parent_version_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(versionId, documentId, JSON.stringify(data), p.id, now, message, parent);
    this.insertRefs(documentId, versionId, data);
    this.pruneVersions(documentId);
  }

  private insertRefs(documentId: string, versionId: string, data: Data): void {
    const def = this.typeDef(this.row(documentId).type);
    const insertRef = this.db.prepare(
      "INSERT INTO refs (from_document_id, from_version_id, field_path, to_id) VALUES (?, ?, ?, ?)",
    );
    for (const [name, field] of Object.entries(def.fields)) {
      if (field.kind !== "reference" && field.kind !== "media") continue;
      const value = data[name];
      for (const to of Array.isArray(value) ? value : value ? [value] : []) {
        insertRef.run(documentId, versionId, name, String(to));
      }
    }
  }

  /**
   * Keep a document's newest `keepVersions` versions. The live version, the draft and a scheduled
   * version are always kept, whatever their age, so pruning never changes what's on the site.
   */
  private pruneVersions(documentId: string): void {
    const old = this.db
      .prepare(
        `SELECT v.id FROM versions v JOIN documents d ON d.id = v.document_id
         WHERE v.document_id = ?
           AND v.id IS NOT d.published_version_id AND v.id IS NOT d.draft_version_id
           AND v.id NOT IN (SELECT version_id FROM schedules WHERE document_id = ?)
           AND v.rowid NOT IN (SELECT rowid FROM versions WHERE document_id = ? ORDER BY rowid DESC LIMIT ?)`,
      )
      .all(documentId, documentId, documentId, this.keepVersions) as { id: string }[];
    const dropRefs = this.db.prepare("DELETE FROM refs WHERE from_version_id = ?");
    const dropVersion = this.db.prepare("DELETE FROM versions WHERE id = ?");
    for (const { id } of old) {
      dropRefs.run(id);
      dropVersion.run(id);
    }
  }

  /** Apply the version limit to every document, e.g. after it's lowered or on the upgrade that adds it. */
  pruneAllVersions(): number {
    const before = (this.db.prepare("SELECT count(*) AS n FROM versions").get() as { n: number }).n;
    const ids = this.db.prepare("SELECT id FROM documents").all() as { id: string }[];
    this.tx(() => {
      for (const { id } of ids) this.pruneVersions(id);
    });
    return before - (this.db.prepare("SELECT count(*) AS n FROM versions").get() as { n: number }).n;
  }

  /**
   * `logged` is what the server log says when the summary names a person: that log leaves the site
   * (to the host, or an auditor's tools), where erasing someone can't reach. The ids are there too.
   */
  private audit(p: Principal, action: string, target: string, summary: string, logged = summary): void {
    const at = this.now();
    this.db
      .prepare("INSERT INTO audit_log (id, at, principal_id, for_id, action, target, summary) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(uuidv7(), at, p.id, p.for?.id ?? null, action, target, summary);
    this.announce({ at, principalId: p.id, ...(p.for ? { forId: p.for.id } : {}), action, target, summary: logged, ip: null });
  }

  // Entries written inside a transaction are announced only once it commits, so the log never
  // shows a change that was rolled back.
  private pendingActivity: ActivityEntry[] | null = null;
  private announce(entry: ActivityEntry): void {
    if (!this.onActivity) return;
    if (this.pendingActivity) this.pendingActivity.push(entry);
    else this.safeAnnounce(entry);
  }
  private safeAnnounce(entry: ActivityEntry): void {
    try {
      this.onActivity?.(entry);
    } catch {
      // Logging must never stop a save.
    }
  }

  private tx(fn: () => void): void {
    this.db.exec("BEGIN IMMEDIATE");
    this.pendingActivity = [];
    try {
      fn();
      this.db.exec("COMMIT");
      const done = this.pendingActivity;
      this.pendingActivity = null;
      for (const entry of done) this.safeAnnounce(entry);
    } catch (err) {
      this.pendingActivity = null;
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  private emit(type: string, id: string): void {
    this.liveMedia = null;
    this.tx(() => {
      const before = this.nameFound(id);
      this.index(id);
      if (this.nameFound(id) !== before) this.renameLinked(id);
    });
    // Routes and redirects may have changed too, so path lookups are tagged `routes`.
    this.emitTags([`doc:${id}`, `type:${type}`, "routes", "search"]);
  }

  /** Keep a document's search entry in step with its published version (none if it isn't live). */
  private index(id: string): void {
    this.db.prepare("DELETE FROM search WHERE doc_id = ?").run(id);
    const row = this.db
      .prepare("SELECT type, locale FROM documents WHERE id = ? AND deleted_at IS NULL AND published_version_id IS NOT NULL")
      .get(id) as { type: string; locale: string } | undefined;
    const def = row ? this.types[row.type] : undefined;
    if (!row || !def?.route) return;
    const doc = this.load(id, "published");
    const title = String(doc.data[def.title ?? "title"] ?? "");
    const body = Object.entries(def.fields)
      .filter(([name, f]) => (f.kind === "text" || f.kind === "richText") && name !== (def.title ?? "title"))
      .map(([name]) => textOf(doc.data[name]))
      .join("\n");
    this.db
      .prepare("INSERT INTO search (doc_id, type, locale, title, body, names) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, row.type, row.locale, textOf(title), body, this.namesLinked(id));
  }

  private nameFound(id: string): string | null {
    const row = this.db.prepare("SELECT title FROM search WHERE doc_id = ?").get(id) as { title: string } | undefined;
    return row?.title ?? null;
  }

  /** Pages are found by the names of what they link to, so a new name reaches the pages that use it. */
  private renameLinked(id: string): void {
    const pages = this.db
      .prepare(
        `SELECT s.rowid AS row, s.doc_id AS id FROM search s WHERE s.doc_id IN (
           SELECT d.id FROM refs r JOIN documents d ON d.published_version_id = r.from_version_id WHERE r.to_id = ?)`,
      )
      .all(id) as { row: number; id: string }[];
    const update = this.db.prepare("UPDATE search SET names = ? WHERE rowid = ?");
    for (const page of pages) update.run(this.namesLinked(page.id), page.row);
  }

  /** The names of what a live page links to, such as its categories. Only ones with a public page of their own. */
  private namesLinked(id: string): string {
    const linked = this.db
      .prepare(
        `SELECT DISTINCT t.id, t.type FROM documents d
         JOIN refs r ON r.from_version_id = d.published_version_id
         JOIN documents t ON t.id = r.to_id
         WHERE d.id = ? AND t.deleted_at IS NULL AND t.published_version_id IS NOT NULL
           AND (t.audience = 'everyone' OR d.audience = 'members')`,
      )
      .all(id) as { id: string; type: string }[];
    return linked
      .filter((t) => this.types[t.type]?.route && !this.privateTypes.has(t.type))
      .map((t) => textOf(this.load(t.id, "published").data[this.titleOf(t.type)]))
      .join("\n");
  }

  /**
   * The same words with likely typos put right, for when nothing matched. A word is changed only if
   * the site never uses it, to the closest one that it does use (the most common of those).
   */
  private corrected(words: readonly string[], openOnly: boolean): string[] {
    this.db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS temp.typed USING fts5(word, tokenize = 'porter unicode61 remove_diacritics 2');
      CREATE VIRTUAL TABLE IF NOT EXISTS temp.typed_words USING fts5vocab(temp, typed, row);
      CREATE VIRTUAL TABLE IF NOT EXISTS temp.search_places USING fts5vocab(main, search, instance);
    `);
    // The index holds stems ("walk" for "walking"), so the typed word is cut down the same way first.
    const stem = (word: string) => {
      this.db.exec("DELETE FROM temp.typed");
      this.db.prepare("INSERT INTO temp.typed (word) VALUES (?)").run(word);
      return (this.db.prepare("SELECT term FROM temp.typed_words").get() as { term: string } | undefined)?.term ?? word;
    };
    // A word that's only on pages for members counts as unknown to everyone else, or how a typo is
    // put right would tell them it's there.
    const onOpenPage = `EXISTS (SELECT 1 FROM temp.search_places s JOIN search x ON x.rowid = s.doc
      JOIN documents d ON d.id = x.doc_id WHERE s.term = w.term AND d.audience = 'everyone')`;
    const some = openOnly && this.db.prepare("SELECT 1 FROM documents WHERE audience = 'members' LIMIT 1").get();
    const known = this.db.prepare(
      `SELECT 1 FROM search_words w WHERE w.term >= ?1 AND w.term < ?1 || char(1114111)${some ? ` AND ${onOpenPage}` : ""} LIMIT 1`,
    );
    const onOpen = this.db.prepare(`SELECT 1 FROM search_words w WHERE w.term = ? AND ${onOpenPage}`);
    const typos = words.flatMap((word, at) => {
      const typed = stem(word);
      const max = forgiven(word);
      return max && !known.get(typed) ? [{ at, typed, max, term: word, far: max + 1, doc: 0 }] : [];
    });
    if (!typos.length) return [...words];
    // One pass over the site's words, however many were mistyped: anyone can ask for this.
    for (const { term, doc } of this.db.prepare("SELECT term, doc FROM search_words").iterate() as Iterable<{ term: string; doc: number }>)
      for (const t of typos) {
        if (Math.abs(term.length - t.typed.length) > t.max) continue;
        const far = slips(t.typed, term, t.max);
        if (far <= t.max && (far < t.far || (far === t.far && doc > t.doc)) && (!some || onOpen.get(term))) Object.assign(t, { term, far, doc });
      }
    const put = new Map(typos.map((t) => [t.at, t.term]));
    return words.map((word, at) => put.get(at) ?? word);
  }

  /** Index everything published. Runs when the index is empty, e.g. after the upgrade that adds it. */
  private indexAll(): void {
    const ids = this.db
      .prepare("SELECT id FROM documents WHERE deleted_at IS NULL AND published_version_id IS NOT NULL")
      .all() as { id: string }[];
    this.tx(() => {
      for (const { id } of ids) this.index(id);
    });
  }

  /**
   * Search published pages that have an address, best matches first. Each result has a short
   * snippet with matches between `matchStart` and `matchEnd`. Types the principal can't read, and
   * private types for agents, are left out rather than refused.
   *
   * When no page has every word, typos are forgiven, then pages with only some of the words count.
   * Those results are marked `close`, so whoever shows them can say so.
   */
  search(
    p: Principal,
    input: string,
    options: { types?: string[]; limit?: number; locale?: string } = {},
  ): { doc: Doc; snippet: string; close: boolean }[] {
    const match = ftsQuery(input);
    if (!match) return [];
    const types = (options.types ?? Object.keys(this.types)).filter(
      (t) => this.types[t]?.route && this.holds(p, `content:read:${t}`) && this.agentMaySee(p, t),
    );
    if (!types.length) return [];
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 200);
    const open = types.filter((t) => !this.seesMembersOnly(p, t));
    // Types where they only see what's open to everyone.
    const closed = open.length
      ? ` AND NOT (type IN (${open.map(() => "?").join(",")}) AND doc_id IN (SELECT id FROM documents WHERE audience = 'members'))`
      : "";
    const find = (query: string, words: readonly string[], close: boolean) => {
    const rows = this.db
      .prepare(
        `SELECT doc_id, snippet(search, -1, ?, ?, '…', 24) AS snippet FROM search
         WHERE search MATCH ? AND locale = ? AND type IN (${types.map(() => "?").join(",")})${closed}
         ORDER BY bm25(search, 0.0, 0.0, 0.0, 10.0, 1.0, 3.0) LIMIT ${limit}`,
      )
      .all(matchStart, matchEnd, query, options.locale ?? this.defaultLocale, ...types, ...open) as {
      doc_id: string;
      snippet: string;
    }[];
    return rows.flatMap((r) => {
      const doc = this.load(r.doc_id, "published");
      if (this.fieldsOf(p, this.row(r.doc_id)).read === "all") return [{ doc, snippet: r.snippet.trim(), close }];
      // The match could be in a field they can't see, so only a match in the title counts.
      const title = String(doc.data[this.titleOf(doc.type)] ?? "").toLowerCase();
      return words.every((word) => title.includes(word.toLowerCase())) ? [{ doc: this.view(p, doc), snippet: "", close }] : [];
    });
    };
    const typed = wordsOf(input);
    const exact = find(match, typed, false);
    if (exact.length) return exact;
    const words = this.corrected(typed, open.length > 0);
    const all = find(ftsQuery(words.join(" ")) ?? match, words, true);
    if (all.length || words.length === 1) return all;
    // Little words are on every page, so they only count when there's nothing longer.
    const longer = words.filter((w) => w.length > 3);
    const some = longer.length ? longer : words;
    return find(some.map((w) => `"${w}"`).join(" OR "), words, true);
  }

  private emitTags(tags: string[]): void {
    this.liveMedia = null;
    for (const listener of this.listeners) listener(tags);
  }

  private now(): string {
    return this.clock().toISOString();
  }
}

/** A rule for the activity log. It names the fields compared, never the values, which can be private. */
function ruleSummary(r: RoleRule): string {
  const list = (fields: "all" | string[]) => (fields === "all" ? "all fields" : fields.join(", ") || "none");
  const also = [r.publish && "publish", r.delete && "delete"].filter(Boolean).join(", ");
  const when = r.where.length ? `, when ${r.where.map((c) => `${c.field} ${c.op}`).join(" and ")}` : "";
  return `${r.type} (${r.reach}${when}), read ${list(r.read)}, edit ${list(r.edit)}${also ? `, ${also}` : ""}`;
}

/** Says which fields decide what a role covers, so someone knows what to fill in. */
function conditionFields(rules: readonly RoleRule[], def: TypeDef | undefined): string {
  const names = [...new Set(rules.flatMap((r) => r.where.map((c) => c.field)))].map((f) => `“${def?.fields[f]?.label ?? f}”`);
  return names.length ? ` (check ${names.join(" and ")})` : "";
}

function slugOf(def: TypeDef, data: Data): string | null {
  return def.fields.slug && typeof data.slug === "string" ? data.slug : null;
}

/** What comes before the slug in a pattern like `/blog/:slug`, or null when it's another shape. */
function prefixOf(route: string | undefined): string | null {
  return route?.match(/^\/(?:([^:]+)\/)?:slug$/) ? route.slice(1, -":slug".length).replace(/\/$/, "") : null;
}

const routeUnder = (prefix: string) => (prefix ? `/${prefix}/:slug` : "/:slug");

/** First parts of an address the server answers itself. */
const reservedPrefixes = ["admin", "account", "api", "feed", "media", "rss", "search"];

/** What's wrong with a prefix, in a few words, or null. */
export function prefixProblem(prefix: string): string | null {
  if (!prefix) return null;
  if (prefix.length > 60 || !/^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*){0,2}$/.test(prefix))
    return "use small letters, numbers and dashes, with at most three parts";
  if (reservedPrefixes.includes(prefix.split("/")[0] as string)) return "ContentFlurry uses that address itself";
  return null;
}

function buildPath(pattern: string, data: Data): string {
  let path = pattern;
  for (const param of routeParams(pattern)) {
    path = path.replace(`:${param}`, encodeURIComponent(String(data[param] ?? "")));
  }
  return path;
}

/** Identify an image by its bytes, never by name or claimed type. SVG is refused: it can carry scripts. */
export function sniffImage(b: Uint8Array): string | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...b.subarray(start, end));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && /^avi[fs]$/.test(ascii(8, 12))) return "image/avif";
  return null;
}

const extensions: Record<string, string[]> = {
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/gif": ["gif"],
  "image/webp": ["webp"],
  "image/avif": ["avif"],
};

function safeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const clean = base
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+\./g, ".")
    .replace(/^[.-]+|-+$/g, "")
    .slice(-100);
  return clean || "image";
}

/** The served type comes from the extension, so it must match the sniffed type. */
function withExtension(name: string, mime: string): string {
  const allowed = extensions[mime] as string[];
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1) : "";
  if (allowed.includes(ext)) return name;
  return `${dot > 0 ? name.slice(0, dot) : name}.${allowed[0]}`;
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
  /** Null for versions made before this was kept. */
  base: ThemeBase | null;
  /** The version this one updated, to go back to. */
  replaces: string | null;
  /** The npm package it came from, also when Claude changed it since. */
  source: PluginSource | null;
}

interface NpmThemeRow {
  package: string;
  version: string;
  files: string;
  fonts: string;
  about: string;
}

const toNpmTheme = (r: NpmThemeRow): NpmTheme => ({
  package: r.package,
  version: r.version,
  files: JSON.parse(r.files) as NpmTheme["files"],
  fonts: JSON.parse(r.fonts) as NpmTheme["fonts"],
  about: JSON.parse(r.about) as NpmTheme["about"],
});

interface ThemeRow {
  base: string | null;
  replaces: string | null;
  source: string | null;
  id: string;
  files: string;
  note: string;
  status: ThemeVersion["status"];
  created_by: string;
  created_at: string;
}

function toThemeVersion(r: ThemeRow): ThemeVersion {
  return {
    id: r.id,
    note: r.note,
    status: r.status,
    createdBy: r.created_by,
    createdAt: r.created_at,
    files: JSON.parse(r.files) as Record<string, string>,
    base: r.base ? (JSON.parse(r.base) as ThemeBase) : null,
    replaces: r.replaces ?? null,
    source: r.source ? (JSON.parse(r.source) as PluginSource) : null,
  };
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

interface PluginVersionRow extends ThemeRow {
  name: string;
}

function toPluginVersion(r: PluginVersionRow): PluginVersion {
  return { ...toThemeVersion(r), name: r.name };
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

interface PluginRow {
  name: string;
  status: PluginState["status"];
  approved: string;
  failures: number;
  last_error: string | null;
}

function toPluginState(r: PluginRow): PluginState {
  return {
    name: r.name,
    status: r.status,
    approved: JSON.parse(r.approved) as Permission[],
    failures: r.failures,
    lastError: r.last_error,
  };
}
