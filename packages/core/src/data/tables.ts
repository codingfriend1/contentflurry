import type { Sentence } from "../access/role.ts";
import type { OwnRule } from "../content/own-rules.ts";
import {
  choice,
  json,
  number,
  type Row,
  type Table,
  table,
  text,
  time,
  yesNo,
} from "../query/table.ts";
import type { ThemeBase } from "./broker/types.ts";
import type { MemberMail } from "./members.ts";
import type { NpmPlugin, NpmTheme } from "./updates.ts";

/*
 * Every table of the site's database (see ../query/README.md). Each says what it keeps about people,
 * which fills the Privacy page, and what restoring a backup does with it.
 */

// People, agents and plugins -------------------------------------------------------------------------

/** Everyone who can do something here, except members. */
const principals = table({
  about: "accounts",
  restore: "keep",
  columns: {
    id: text().key(),
    kind: choice("user", "agent", "plugin", "system").about("nothing"),
    name: text(),
    /** The name shown on the site, when they chose one (D-138). */
    publicName: text().optional(),
    createdAt: time(),
    pausedAt: time().optional(),
    endsAt: time().optional(),
    removedAt: time().optional(),
  },
});

const sessions = table({
  about: "signIns",
  restore: "never",
  index: ["principalId"],
  columns: {
    id: text().key(),
    principalId: text(),
    createdAt: time(),
    lastSeenAt: time(),
    /** When they last proved who they are, which sensitive changes need. */
    verifiedAt: time().optional(),
    expiresAt: time(),
    device: text().default(""),
  },
});

const passkeys = table({
  about: "passkeys",
  restore: "keep",
  index: ["principalId"],
  columns: {
    id: text().key(),
    principalId: text(),
    publicKey: text(),
    counter: number().default(0),
    transports: json<string[]>().default([]),
    name: text(),
    createdAt: time(),
    lastUsedAt: time().optional(),
  },
});

const invites = table({
  about: "invites",
  restore: "never",
  columns: {
    id: text().key(),
    principalId: text().optional(),
    name: text(),
    roles: json<string[]>().default([]),
    groupIds: json<string[]>().default([]),
    createdBy: text(),
    createdAt: time(),
    expiresAt: time(),
    usedAt: time().optional(),
    /** When the access it gives ends, which is not when the invite does. */
    accessEndsAt: time().optional(),
  },
});

/**
 * Keys for outside tools. Each is an agent with its own way in: only the key's hash is kept, with who
 * made it, because it can never do more than they can.
 */
const apiKeys = table({
  about: "apiKeys",
  restore: "never",
  index: ["madeBy"],
  columns: {
    id: text().key(),
    principalId: text().unique(),
    hint: text(),
    madeBy: text(),
    createdAt: time(),
    expiresAt: time(),
    lastUsedAt: time().optional(),
    /** Whether it may publish, where its roles allow. */
    publishes: yesNo().default(false),
  },
});

/** People who were erased, by id only, so restoring an older backup erases them again. */
const erasures = table({
  about: "erasures",
  restore: "keep",
  columns: {
    principalId: text().key(),
    placeholder: text(),
    at: time(),
    documents: json<string[]>().default([]),
    media: json<string[]>().default([]),
  },
});

// Who may do what ------------------------------------------------------------------------------------

/** Every role except Owner and Manager, as a list of sentences (see ../access/role.ts). */
const roles = table({
  about: "nothing",
  restore: "keep",
  columns: {
    id: text().key(),
    name: text(),
    description: text().default(""),
    sentences: json<Sentence[]>(),
    createdAt: time(),
    updatedAt: time(),
  },
});

const groups = table({
  about: "nothing",
  restore: "keep",
  columns: {
    id: text().key(),
    name: text(),
    description: text().default(""),
    createdAt: time(),
    updatedAt: time(),
  },
});

const groupMembers = table({
  about: "accounts",
  restore: "keep",
  index: ["principalId"],
  columns: { groupId: text().key(), principalId: text().key(), addedAt: time() },
});

/** A holder is a person, an agent or a group, so there's one list of who has which role. */
const roleHolders = table({
  about: "accounts",
  restore: "keep",
  columns: { holder: text().key(), role: text().key() },
});

/** Who an item is shared with. What they may do with it comes from their roles. */
const shares = table({
  about: "shares",
  restore: "keep",
  index: ["principalId"],
  columns: {
    documentId: text().key(),
    principalId: text().key(),
    createdBy: text(),
    createdAt: time(),
  },
});

/** Actions someone chose to ask for a passkey before, beyond the ones that always do. */
const sensitiveActions = table({
  about: "nothing",
  restore: "keep",
  columns: { action: text().key(), decidedAt: time() },
});

const auditLog = table({
  about: "activity",
  restore: "replace",
  index: ["at", ["principalId", "at"]],
  columns: {
    id: text().key().about("nothing"),
    at: time(),
    principalId: text(),
    /** The person an agent was working for. */
    forId: text().optional(),
    action: text(),
    target: text(),
    summary: text(),
    /** Where a sign-in or refused request came from, shortened (see shortIp). */
    ip: text().optional(),
  },
});

// Content --------------------------------------------------------------------------------------------

/**
 * An agent makes items for the person it works for: createdBy is the person, agentId the agent.
 * The audience isn't part of a version, so restoring an old one can't open a private page.
 */
const documents = table({
  about: "nothing",
  restore: "replace",
  index: [["type", "locale", "deletedAt"]],
  sql: [
    "CREATE UNIQUE INDEX documents_slug ON documents (type, locale, slug) WHERE slug IS NOT NULL AND deleted_at IS NULL",
  ],
  columns: {
    id: text().key(),
    type: text(),
    locale: text(),
    status: choice("draft", "published", "published_with_changes", "archived"),
    slug: text().optional(),
    audience: choice("everyone", "members").default("everyone"),
    publishedVersionId: text().optional(),
    draftVersionId: text().optional(),
    createdBy: text().about("authorship"),
    agentId: text().optional(),
    createdAt: time(),
    updatedAt: time(),
    deletedAt: time().optional(),
  },
});

const versions = table({
  about: "nothing",
  restore: "replace",
  index: [["documentId", "createdAt"]],
  columns: {
    id: text().key(),
    documentId: text().partOf("documents"),
    data: json<Record<string, unknown>>().about("writing"),
    createdBy: text().about("authorship"),
    createdAt: time(),
    message: text().optional().about("writing"),
    parentVersionId: text().optional(),
  },
});

/** What a version links to: other items and images. */
const refs = table({
  about: "nothing",
  restore: "replace",
  index: ["toId", "fromVersionId"],
  columns: {
    fromDocumentId: text(),
    fromVersionId: text(),
    fieldPath: text(),
    toId: text(),
  },
});

const schedules = table({
  about: "nothing",
  restore: "replace",
  index: ["publishAt"],
  columns: {
    documentId: text().key().partOf("documents"),
    versionId: text(),
    publishAt: time(),
    createdBy: text().about("authorship"),
    createdAt: time(),
  },
});

const routes = table({
  about: "nothing",
  restore: "replace",
  columns: { path: text().key(), locale: text().key(), documentId: text() },
});

const redirects = table({
  about: "nothing",
  restore: "replace",
  columns: {
    fromPath: text().key(),
    locale: text().key(),
    toPath: text(),
    status: number().default(301),
  },
});

/** Where the owner chose each kind of page to live, such as posts under "articles". */
const addresses = table({
  about: "nothing",
  restore: "replace",
  columns: { type: text().key(), prefix: text() },
});

/** The content types as they were when everything saved was last brought in line with them (D-135). */
const fittedTypes = table({
  about: "nothing",
  restore: "replace",
  columns: { id: number().key(), shape: text() },
});

const imports = table({
  about: "nothing",
  restore: "replace",
  columns: { source: text().key(), externalId: text().key(), localId: text() },
});

/** Searches and filters someone kept for a list (D-133). */
const savedViews = table({
  about: "nothing",
  restore: "keep",
  columns: {
    id: text().key(),
    principalId: text().about("savedViews"),
    type: text(),
    name: text().about("savedViews"),
    query: text().about("savedViews"),
    shared: yesNo(),
  },
});

/** What has to be right before something is published (D-112). */
const publishRules = table({
  about: "nothing",
  restore: "replace",
  columns: { type: text().key(), rule: text().key() },
});

/** Rules the owner puts together (D-114). */
const ownRules = table({
  about: "nothing",
  restore: "replace",
  columns: {
    id: text().key(),
    rule: json<OwnRule>(),
    isOn: yesNo(),
    /** Who suggested it: "agent", or "plugin:<name>:<rule>" (D-115). */
    origin: text().optional(),
    waiting: yesNo().default(false),
  },
});

// Images ---------------------------------------------------------------------------------------------

const media = table({
  about: "nothing",
  restore: "replace",
  columns: {
    id: text().key(),
    filename: text().about("writing"),
    mime: text(),
    size: number(),
    width: number().optional(),
    height: number().optional(),
    alt: text().default("").about("writing"),
    caption: text().default("").about("writing"),
    /** A folder is only a name, so an empty one is gone (D-132). */
    folder: text().default("").about("writing"),
    /** The part that stays in view where a design crops it, in percent (D-131). */
    focusX: number().default(50),
    focusY: number().default(50),
    /** Whether anyone with its address can open it, used on a live page or not. */
    open: yesNo(),
    hash: text().unique(),
    /** Widths of its resized copies. Empty until they've been tried. */
    variants: json<number[]>().optional(),
    createdBy: text().about("authorship"),
    createdAt: time(),
    deletedAt: time().optional(),
  },
});

// Themes and plugins ---------------------------------------------------------------------------------

const version = {
  id: text().key(),
  files: json<Record<string, string>>(),
  note: text(),
  status: choice("proposed", "active", "retired"),
  createdBy: text().about("authorship"),
  createdAt: time(),
  /** What it was made from, as it was then, so a newer one can be told apart from changes made here. */
  base: json<ThemeBase>().optional(),
  /** The version an update took the place of. */
  replaces: text().optional(),
  /** Its npm package. */
  source: json<{ package: string; version: string }>().optional(),
};
const themeVersions = table({
  about: "nothing",
  restore: "replace",
  sql: [
    "CREATE UNIQUE INDEX theme_versions_active ON theme_versions (status) WHERE status = 'active'",
  ],
  columns: version,
});
const pluginVersions = table({
  about: "nothing",
  restore: "replace",
  sql: [
    "CREATE UNIQUE INDEX plugin_versions_active ON plugin_versions (name) WHERE status = 'active'",
  ],
  columns: { ...version, name: text() },
});

/** What npm last had of each package someone looked at, so what's added is what was shown (D-105). */
const npmPlugins = table({
  about: "nothing",
  restore: "replace",
  columns: {
    package: text().key(),
    version: text(),
    files: json<NpmPlugin["files"]>(),
    about: json<NpmPlugin["about"]>(),
    lookedAt: time(),
  },
});

/**
 * The same for themes (D-121). Versions of a theme point here for their fonts, so a row stays while
 * one does.
 */
const npmThemes = table({
  about: "nothing",
  restore: "replace",
  columns: {
    package: text().key(),
    version: text().key(),
    files: json<NpmTheme["files"]>(),
    fonts: json<NpmTheme["fonts"]>(),
    about: json<NpmTheme["about"]>(),
    lookedAt: time(),
    /** Someone chose to run this version. */
    approved: yesNo().default(false),
    /** The version the Theme page offers. */
    listed: yesNo().default(false),
  },
});

const plugins = table({
  about: "nothing",
  restore: "replace",
  columns: {
    name: text().key(),
    status: choice("pending", "active", "disabled"),
    approved: json<readonly string[]>().default([]),
    failures: number().default(0),
    lastError: text().optional(),
    updatedAt: time(),
  },
});

/** Its own table, so it outlasts removing the plugin (D-103). */
const pluginSettings = table({
  about: "nothing",
  restore: "replace",
  columns: { name: text().key(), settings: json<Record<string, unknown>>(), updatedAt: time() },
});

/** Where the owner wants each plugin's pieces (D-122). */
const pluginPlaces = table({
  about: "nothing",
  restore: "replace",
  columns: {
    plugin: text().key(),
    /** Where the plugin puts a piece by itself, which says which one it is. */
    slot: text().key(),
    /** Empty for one that's hidden. */
    place: text(),
    position: number(),
  },
});

/** Types of plugins that have had pages from the start, so one that stored things in private can't get them (D-140). */
const openPluginTypes = table({
  about: "nothing",
  restore: "replace",
  columns: { type: text().key() },
});

/**
 * What plugins do by themselves (D-109). A job that worked is deleted, and one without nextAt is one
 * the plugin gave up on.
 */
const pluginJobs = table({
  about: "nothing",
  restore: "never",
  sql: ["CREATE INDEX plugin_jobs_due ON plugin_jobs (next_at) WHERE next_at IS NOT NULL"],
  columns: {
    id: text().key(),
    plugin: text(),
    kind: text(),
    name: text(),
    data: json<unknown>().about("pluginMessages"),
    at: time(),
    depth: number(),
    attempts: number().default(0),
    nextAt: time().optional(),
    problem: text().optional().about("pluginMessages"),
  },
});

const pluginSchedules = table({
  about: "nothing",
  restore: "never",
  columns: {
    plugin: text().key(),
    name: text().key(),
    /** The schedule nextAt was worked out from. */
    rule: text(),
    nextAt: time(),
  },
});

/** Outside services plugins contact (D-117): the address, and the owner's key, locked. */
const pluginServices = table({
  about: "nothing",
  restore: "keep",
  columns: {
    plugin: text().key(),
    service: text().key(),
    host: text(),
    secretKey: text().optional(),
  },
});

const pluginCalls = table({
  about: "nothing",
  restore: "never",
  index: [["plugin", "at"]],
  columns: {
    id: text().key(),
    plugin: text(),
    service: text(),
    host: text(),
    method: text(),
    at: time(),
    status: number().optional(),
    problem: text().optional(),
    took: number().optional(),
  },
});

// Members and comments -------------------------------------------------------------------------------

/**
 * Visitors with an account on the public site, apart from the people who run it (D-087). Codes and
 * sign-ins are stored as hashes.
 */
const memberSettings = table({
  about: "nothing",
  restore: "members",
  columns: {
    id: number().key(),
    joinBy: choice("anyone", "added"),
    helpAddress: text(),
    waitDays: number(),
  },
});

const members = table({
  about: "members",
  restore: "members",
  columns: {
    id: text().key(),
    email: text().unique(),
    /** Whether they can sign in with a code by email. */
    codes: yesNo().default(true),
    addedAt: time(),
    joinedAt: time().optional(),
    bannedAt: time().optional(),
  },
});

const memberPasskeys = table({
  about: "memberSignIns",
  restore: "members",
  index: ["memberId"],
  columns: {
    id: text().key(),
    memberId: text(),
    publicKey: text(),
    counter: number(),
    transports: json<string[]>(),
    name: text(),
    createdAt: time(),
    lastUsedAt: time().optional(),
  },
});

const memberSessions = table({
  about: "memberSignIns",
  restore: "never",
  index: ["memberId"],
  columns: {
    id: text().key(),
    memberId: text(),
    device: text(),
    createdAt: time(),
    lastSeenAt: time(),
    verifiedAt: time(),
    expiresAt: time(),
  },
});

const memberCodes = table({
  about: "memberMail",
  restore: "never",
  columns: {
    id: text().key(),
    purpose: text().about("nothing"),
    email: text(),
    memberId: text().optional(),
    code: text(),
    tries: number().about("nothing"),
    expiresAt: time().about("nothing"),
  },
});

const memberHelp = table({
  about: "members",
  restore: "members",
  columns: { memberId: text().key(), askedAt: time(), readyAt: time(), byMember: yesNo() },
});

const memberMail = table({
  about: "nothing",
  restore: "never",
  columns: {
    id: text().key(),
    email: text().about("memberMail"),
    kind: text(),
    data: json<MemberMail["data"]>().about("memberMail"),
    at: time(),
    attempts: number(),
    nextAt: time(),
  },
});

const commentSettings = table({
  about: "nothing",
  restore: "members",
  columns: { id: number().key(), types: json<string[]>(), approve: choice("first", "every") },
});

/**
 * Comments by members, and answers from people who run the site (D-137). parentId can point to one
 * that's gone: a page then shows that there was one.
 */
const comments = table({
  about: "comments",
  restore: "members",
  index: [["documentId", "status"], "memberId"],
  columns: {
    id: text().key(),
    documentId: text().about("nothing"),
    parentId: text().optional(),
    memberId: text().optional(),
    principalId: text().optional(),
    staff: yesNo(),
    /** What they were to the page. */
    staffRole: choice("author", "editor", "team").optional().about("nothing"),
    name: text(),
    body: text(),
    status: choice("waiting", "shown", "removed").about("nothing"),
    at: time(),
    removedAt: time().optional().about("nothing"),
  },
});

const commentsClosed = table({
  about: "nothing",
  restore: "members",
  columns: { documentId: text().key() },
});

// Outside services -----------------------------------------------------------------------------------

const webhooks = table({
  about: "nothing",
  restore: "keep",
  columns: {
    id: text().key(),
    name: text().about("webhooks"),
    url: text().about("webhooks"),
    events: json<string[]>(),
    madeBy: text().about("webhooks"),
    createdAt: time().about("webhooks"),
    stopped: text().optional(),
  },
});

/**
 * A message is saved with the change it's about and sent afterwards, so a restart in between doesn't
 * lose it. nextAt is empty once it's done with.
 */
const webhookDeliveries = table({
  about: "nothing",
  restore: "never",
  index: ["webhookId"],
  sql: [
    "CREATE INDEX webhook_deliveries_due ON webhook_deliveries (next_at) WHERE next_at IS NOT NULL",
  ],
  columns: {
    id: text().key(),
    webhookId: text(),
    event: text(),
    data: json<unknown>(),
    at: time(),
    status: choice("waiting", "sent", "failed"),
    attempts: number(),
    nextAt: time().optional(),
    sentAt: time().optional(),
    problem: text().optional(),
  },
});

/** The account the site sends email through, its password locked. nextAt is when it may try again. */
const mailSettings = table({
  about: "nothing",
  restore: "keep",
  columns: {
    id: number().key(),
    host: text(),
    port: number(),
    username: text().about("mailSettings"),
    password: text().about("mailSettings"),
    fromAddress: text().about("mailSettings"),
    fromName: text().about("mailSettings"),
    notifyTo: text().about("mailSettings"),
    topics: json<string[]>(),
    problem: text().optional(),
    sentAt: time().optional(),
    attempts: number().default(0),
    nextAt: time().optional(),
  },
});

/** Messages to the owner that haven't gone out yet. */
const mailWaiting = table({
  about: "nothing",
  restore: "never",
  columns: {
    id: text().key(),
    topic: text(),
    subject: text().about("mailWaiting"),
    text: text().about("mailWaiting"),
    path: text(),
    at: time(),
  },
});

/** The content delivery network in front of the site (D-129), its token locked. */
const cdnSettings = table({
  about: "nothing",
  restore: "keep",
  columns: {
    id: number().key(),
    zone: text(),
    token: text().about("cdnToken"),
    problem: text().optional(),
  },
});

/** Backups kept off the server: where they go, and the key that locks them, never the one that opens them. */
const offsiteSettings = table({
  about: "nothing",
  restore: "never",
  columns: {
    id: number().key(),
    endpoint: text(),
    region: text(),
    bucket: text(),
    accessKey: text().about("offsite"),
    secretKey: text().about("offsite"),
    folder: text(),
    recipient: text().optional(),
    pendingRecipient: text().optional(),
    sentName: text().optional(),
    sentAt: time().optional(),
    problem: text().optional(),
  },
});

/** The images already there, with the newest backup each is in. */
const offsiteFiles = table({
  about: "nothing",
  restore: "never",
  columns: {
    path: text().key().about("offsite"),
    object: text(),
    size: number(),
    sha256: text(),
    lastIn: text(),
  },
});

/** Looking for new versions of ContentFlurry (D-098). */
const updateCheck = table({
  about: "nothing",
  restore: "keep",
  columns: {
    id: number().key(),
    /** Empty until someone has chosen. */
    wanted: yesNo().optional(),
    checkedAt: time().optional(),
    latest: text().optional(),
    problem: text().optional(),
  },
});

export const tables = {
  principals,
  sessions,
  passkeys,
  invites,
  apiKeys,
  erasures,
  roles,
  groups,
  groupMembers,
  roleHolders,
  shares,
  sensitiveActions,
  auditLog,
  documents,
  versions,
  refs,
  schedules,
  routes,
  redirects,
  addresses,
  fittedTypes,
  imports,
  savedViews,
  publishRules,
  ownRules,
  media,
  themeVersions,
  pluginVersions,
  npmPlugins,
  npmThemes,
  plugins,
  pluginSettings,
  pluginPlaces,
  openPluginTypes,
  pluginJobs,
  pluginSchedules,
  pluginServices,
  pluginCalls,
  memberSettings,
  members,
  memberPasskeys,
  memberSessions,
  memberCodes,
  memberHelp,
  memberMail,
  commentSettings,
  comments,
  commentsClosed,
  webhooks,
  webhookDeliveries,
  mailSettings,
  mailWaiting,
  cdnSettings,
  offsiteSettings,
  offsiteFiles,
  updateCheck,
} satisfies Record<string, Table>;

/** A row of a table: `RowOf<"members">`. */
export type RowOf<T extends keyof typeof tables> = Row<(typeof tables)[T]["columns"]>;
