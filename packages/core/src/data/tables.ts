import { forADay } from "@contentflurry/query";
import type { FieldDef } from "@contentflurry/schema";
import type { Permission } from "../access/role.ts";
import { codesOf, passkeysOf, sessionsOf } from "../accounts/tables.ts";
import { visitDevices, visitSources } from "../net/visit.ts";
import { type Rule, ruleLevels } from "../proofreading/rules.ts";
import {
  boolean,
  json,
  number,
  oneOf,
  queue,
  type Row,
  settings,
  type Table,
  table,
  text,
  time,
} from "../query/table.ts";
import type { ExtensionBase } from "./broker/types.ts";
import type { Totals } from "./insights.ts";
import { keepMailDays, mailRetries } from "./mail.ts";
import type { MemberMail } from "./members.ts";
import { jobRetries, keepJobDays } from "./plugin-jobs.ts";
import { keepSubscriberMailDays, subscriberRetries } from "./subscribers.ts";
import type { NpmPackage, PackageVersion } from "./updates.ts";
import { keepDeliveryDays } from "./webhooks.ts";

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
    kind: oneOf("user", "agent", "plugin", "system").about("nothing"),
    name: text(),
    /** The name shown on the site, when they chose one (D-138). */
    publicName: text().optional(),
    /** Only for someone who chose to sign in by email (D-153). */
    email: text().unique().optional(),
    createdAt: time(),
    pausedAt: time().optional(),
    endsAt: time().optional(),
    removedAt: time().optional(),
    /** For Claude: whether it may open the admin signed in as the owner it works for. */
    opensAdmin: boolean().default(false),
    /** What the site's people fields say about them, such as `{ plan: "paid" }`. */
    fields: json<Record<string, unknown>>().default({}),
  },
});

const sessions = sessionsOf("signIns");

const passkeys = passkeysOf("passkeys", "keep");

const signInCodes = codesOf("signInCodes");

const invites = table({
  about: "invites",
  restore: "never",
  columns: {
    id: text().key(),
    principalId: text().optional(),
    name: text(),
    roles: json<string[]>().default([]),
    teamIds: json<string[]>().default([]),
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
    publishes: boolean().default(false),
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

/** Every role except Owner and Manager, as a list of permissions (see ../access/role.ts). */
const roles = table({
  about: "nothing",
  restore: "keep",
  columns: {
    id: text().key(),
    name: text(),
    description: text().default(""),
    permissions: json<Permission[]>(),
    createdAt: time(),
    updatedAt: time(),
  },
});

const teams = table({
  about: "nothing",
  restore: "keep",
  columns: {
    id: text().key(),
    /** What it stands for, such as `team` or `region`: a permission can be about what its members made. */
    kind: text().default("team"),
    name: text(),
    description: text().default(""),
    createdAt: time(),
    updatedAt: time(),
  },
});

const teamMembers = table({
  about: "accounts",
  restore: "keep",
  index: ["principalId"],
  columns: { teamId: text().key(), principalId: text().key(), addedAt: time() },
});

/** A holder is a person, an agent or a team, so there's one list of who has which role. */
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

/** Sign-in links that work once and were opened, by a hash, until they run out. */
/** AI apps that registered to connect, such as Claude on the web (D-252). */
const oauthClients = table({
  about: "nothing",
  restore: "never",
  columns: {
    id: text().key(),
    name: text(),
    redirectUris: json<string[]>(),
    createdAt: time(),
    /** When someone first let it in. One nobody did goes after a day. */
    usedAt: time().optional(),
  },
});

/** Someone let an AI app work for them (D-252). Only hashes of its tokens are kept. */
const connections = table({
  about: "apiKeys",
  restore: "never",
  index: ["personId", "refreshHash", "oldRefreshHash"],
  columns: {
    id: text().key(),
    clientId: text(),
    personId: text(),
    accessHash: text().unique(),
    accessUntil: time(),
    refreshHash: text(),
    /** The refresh token before the last. Sent again, it was stolen, so the connection ends. */
    oldRefreshHash: text().optional(),
    refreshUntil: time(),
    createdAt: time(),
    usedAt: time().optional(),
  },
});

const usedLinks = table({
  about: "nothing",
  restore: "never",
  columns: { id: text().key(), expiresAt: time() },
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
    /** Shows whether it was changed since (see `ActivitySeal`). */
    seal: text().about("nothing"),
  },
});

/** Where the activity log ends, so entries can't go missing there either. */
const activityEnd = settings({
  about: "nothing",
  restore: "replace",
  columns: { start: text(), entries: number(), seal: text() },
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
    status: oneOf("draft", "published", "published_with_changes", "archived"),
    slug: text().optional(),
    audience: oneOf("everyone", "members", "team").default("everyone"),
    publishedVersionId: text().optional(),
    draftVersionId: text().optional(),
    createdBy: text().about("authorship"),
    agentId: text().optional(),
    createdAt: time(),
    updatedAt: time(),
    deletedAt: time().optional(),
    /** With `audience: "members"`: only members in this group open it, such as `donations:supporters` (D-212). */
    forGroup: text().optional(),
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
    /** When what it says last changed, where that isn't when it was saved: from an import, or a tidy-up. */
    editedAt: time().optional(),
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
const fittedTypes = settings({
  about: "nothing",
  restore: "replace",
  columns: { shape: text() },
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
    shared: boolean(),
  },
});

/** Kinds of content made in the admin (D-165), and what one and several are called. Their fields are in `customFields`. */
const customTypes = table({
  about: "nothing",
  restore: "replace",
  columns: { type: text().key(), one: text(), many: text(), position: number() },
});

/** What this site calls a kind of content, such as “Books” for categories (D-193). */
const typeCalled = table({
  about: "nothing",
  restore: "replace",
  columns: { type: text().key(), one: text(), many: text() },
});

/** Fields the site added to its content (D-163). */
const customFields = table({
  about: "nothing",
  restore: "replace",
  columns: {
    type: text().key(),
    name: text().key(),
    field: json<FieldDef & { label: string }>(),
    position: number(),
    /** Out of sight, with what was written in it kept. */
    removed: boolean().default(false),
  },
});

/** What has to be right before something is published (D-155). */
const rules = table({
  about: "nothing",
  restore: "replace",
  columns: {
    id: text().key(),
    rule: json<Rule>(),
    level: oneOf("waiting", ...ruleLevels),
    /** Who suggested it: "agent", or "plugin:<name>:<rule>" (D-115). */
    origin: text().optional(),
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
    /** Only names too, and as many as you like (D-172). */
    tags: json<string[]>().default([]).about("writing"),
    /** The part that stays in view where a design crops it, in percent (D-131). */
    focusX: number().default(50),
    focusY: number().default(50),
    /** Whether anyone with its address can open it, used on a live page or not. */
    open: boolean(),
    hash: text().unique(),
    /** Widths of its resized copies. Empty until they've been tried. */
    variants: json<number[]>().optional(),
    createdBy: text().about("authorship"),
    createdAt: time(),
    deletedAt: time().optional(),
  },
});

// Themes and plugins ---------------------------------------------------------------------------------

/** Every version of the site's theme and of each plugin (D-156). */
const extensionVersions = table({
  about: "nothing",
  restore: "replace",
  sql: [
    "CREATE UNIQUE INDEX extension_versions_active ON extension_versions (kind, name) WHERE status = 'active'",
  ],
  columns: {
    id: text().key(),
    kind: oneOf("theme", "plugin"),
    /** A plugin's name. Always `site` for a theme. */
    name: text(),
    files: json<Record<string, string>>(),
    note: text(),
    status: oneOf("proposed", "active", "retired"),
    createdBy: text().about("authorship"),
    createdAt: time(),
    /** What it was made from, as it was then, so a newer one can be told apart from changes made here. */
    base: json<ExtensionBase>().optional(),
    /** The version an update took the place of. */
    replaces: text().optional(),
    /** Its npm package. */
    source: json<PackageVersion>().optional(),
  },
});

/**
 * Versions npm had when someone looked, so what's added is what was shown (D-105, D-121). A theme's
 * versions point here for their fonts, so a row stays while one does.
 */
const npmPackages = table({
  about: "nothing",
  restore: "replace",
  columns: {
    kind: oneOf("theme", "plugin").key(),
    package: text().key(),
    version: text().key(),
    files: json<NpmPackage["files"]>(),
    fonts: json<NpmPackage["fonts"]>(),
    about: json<NpmPackage["about"]>(),
    lookedAt: time(),
    /** Someone chose to run this version of a theme. A plugin's permissions are approved instead. */
    approved: boolean().default(false),
    /** The version the Theme page offers. */
    listed: boolean().default(false),
  },
});

const plugins = table({
  about: "nothing",
  restore: "replace",
  columns: {
    name: text().key(),
    status: oneOf("pending", "active", "disabled"),
    approved: json<readonly string[]>().default([]),
    failures: number().default(0),
    lastError: text().optional(),
    updatedAt: time(),
    /** The role it has to stay within. */
    role: text().optional(),
  },
});

/** Its own table, so it outlasts removing the plugin (D-103). */
const pluginSettings = table({
  about: "nothing",
  restore: "replace",
  columns: { name: text().key(), settings: json<Record<string, unknown>>(), updatedAt: time() },
});

/** Where the owner wants each plugin's widgets, and what they chose for each (D-122, D-223). */
const placedWidgets = table({
  about: "nothing",
  restore: "replace",
  columns: {
    plugin: text().key(),
    /** The widget's name, with a number after it for each time more that it shows. */
    id: text().key(),
    widget: text(),
    /** Empty for one that's hidden. */
    area: text(),
    position: number(),
    options: json<Record<string, unknown>>().default({}),
  },
});

/** Types of plugins that have had pages from the start, so one that stored things in private can't get them (D-140). */
const openPluginTypes = table({
  about: "nothing",
  restore: "replace",
  columns: { type: text().key() },
});

/** What plugins do by themselves (D-109). */
const pluginJobs = queue({
  about: "nothing",
  restore: "never",
  retry: jobRetries,
  days: keepJobDays,
  columns: {
    plugin: text(),
    kind: text(),
    name: text(),
    data: json<unknown>().about("pluginMessages"),
    depth: number(),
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
    /** What the service signs messages to the plugin with (D-206), sealed like the key. */
    signingKey: text().optional(),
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

/**
 * How often each of a plugin's events happened, by item and day (D-239). `part` is empty for the event
 * itself, and says which for a choice or a detail: `choice`, `details.file`. An empty item is the whole
 * site, and an empty day one that isn't known.
 */
const events = table({
  about: "nothing",
  restore: "replace",
  columns: {
    plugin: text().key(),
    name: text().key(),
    documentId: text().key(),
    day: text().key(),
    part: text().key(),
    choice: text().key(),
    value: number(),
  },
});

/** Who an event counted already, once each: a member's id, or a browser's number scrambled anew for each item. */
const eventMarks = table({
  about: "eventMarks",
  restore: "replace",
  index: ["mark"],
  columns: {
    plugin: text().key().about("nothing"),
    name: text().key().about("nothing"),
    documentId: text().key().about("nothing"),
    mark: text().key(),
    choice: text(),
    value: number(),
    details: json<Record<string, string>>().default({}),
  },
});

/** Numbers a plugin keeps, such as what's left in stock (D-207). Keys are for things, not people. */
const pluginCounts = table({
  about: "nothing",
  restore: "replace",
  columns: {
    plugin: text().key(),
    name: text().key(),
    key: text().key(),
    value: number(),
  },
});

/** Small things a plugin keeps for itself, such as when it last asked a service (D-225). */
const pluginStorage = table({
  about: "nothing",
  restore: "replace",
  columns: {
    plugin: text().key(),
    key: text().key(),
    value: json<unknown>(),
  },
});

/** What a plugin keeps for one visitor, such as a cart, by a scrambled number from their browser (D-208). */
const pluginRemembered = table({
  about: "remembered",
  restore: "never",
  index: ["expiresAt"],
  columns: {
    plugin: text().key().about("nothing"),
    name: text().key().about("nothing"),
    visitor: text().key(),
    value: json<unknown>(),
    expiresAt: time().about("nothing"),
  },
});

/** Since when events can count once a day without a cookie. Empty while the owner hasn't said so. */
const dayMarks = settings({ about: "nothing", restore: "replace", columns: { since: time() } });

/** Since when pages count how often they're read. Empty while they don't. */
const viewSettings = settings({ about: "nothing", restore: "replace", columns: { since: time() } });

/** One opening of one page by someone who stayed a while (D-176). Nothing says who or what time. */
const views = table({
  about: "views",
  restore: "replace",
  index: ["day", "documentId"],
  columns: {
    /** A random number for this opening of the page. */
    id: text().key(),
    day: text(),
    path: text(),
    /** None for a page that isn't an item, such as a list of posts. */
    documentId: text().optional(),
    seconds: number(),
    depth: number(),
    read: boolean(),
    source: oneOf(...visitSources),
    /** Which website or app, such as Google, or the name a link gave. */
    site: text(),
    campaign: text(),
    /** The page of this site they came from, when the source is "internal". */
    cameFrom: text(),
    device: oneOf(...visitDevices),
  },
});

/** How many weren't counted, and why, so the owner can see that something was left out. */
const viewsLeftOut = table({
  about: "nothing",
  restore: "replace",
  columns: {
    day: text().key(),
    path: text().key(),
    reason: oneOf("robot", "many").key(),
    count: number(),
  },
});

/** How often each item was read in all, and the totals that pages show until they're worked out again. */
const popularity = table({
  about: "nothing",
  restore: "replace",
  columns: {
    documentId: text().key(),
    views: number().default(0),
    reads: number().default(0),
    /** Everything pages show and lists go by, as of the last time it was worked out. */
    shown: json<Partial<Totals>>().default({}),
    visits: number().default(0),
  },
});

// Members and comments -------------------------------------------------------------------------------

/**
 * Visitors with an account on the public site, apart from the people who run it (D-087). Codes and
 * sign-ins are stored as hashes.
 */
const memberSettings = settings({
  about: "nothing",
  restore: "members",
  columns: {
    joinBy: oneOf("anyone", "added"),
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
    /** Whether an email with a code and a link can sign them in. */
    byEmail: boolean().default(true),
    addedAt: time(),
    joinedAt: time().optional(),
    bannedAt: time().optional(),
    /** Whether they hear by email when someone answers their comment. */
    answers: boolean().default(true),
  },
});

/** Groups made in the admin or by a plugin. Those a plugin's definition names aren't kept here. */
const groups = table({
  about: "nothing",
  restore: "keep",
  columns: {
    /** With the plugin that made it, if one did: `courses:autumn`. */
    name: text().key(),
    label: text(),
    what: text().default(""),
    /** The page of the site where someone can join. */
    joinPath: text().optional(),
    createdAt: time(),
    updatedAt: time(),
  },
});

/** People of the kinds plugins keep, such as a shop's customers, by address (D-220). */
const users = table({
  about: "users",
  restore: "members",
  index: ["email"],
  columns: {
    /** With the plugin in front: `shop:customers`. */
    kind: text().key(),
    email: text().key(),
    id: text().unique(),
    addedAt: time(),
    /** When they're forgotten, unless the plugin has to do with them again. */
    until: time(),
  },
});

/**
 * Who's in which group, put there by a plugin or the owner, maybe until a date (D-212). By address, so
 * someone who hasn't joined yet is in theirs once they do.
 */
const groupMembers = table({
  about: "members",
  restore: "members",
  columns: {
    email: text().key(),
    inGroup: text().key(),
    until: time().optional(),
    /** A plugin's name, or the id of who put them in it in the admin. */
    by: text().about("nothing"),
    at: time(),
  },
});

/**
 * Items about someone who asked to be erased, with fields that have to be kept a while longer (D-213).
 * Those are erased once their days are over, or once tax law no longer needs them.
 */
const eraseRequests = table({
  about: "nothing",
  restore: "replace",
  columns: {
    documentId: text().key(),
    at: time(),
  },
});

/** How long the owner keeps a field about a person, where that isn't what its plugin starts with (D-236). */
const eraseRules = table({
  about: "nothing",
  restore: "replace",
  columns: {
    type: text().key(),
    field: text().key(),
    autoEraseAfterDays: number(),
    /** A number of days, 0 for none, or `settings.site.taxRecordPreservationDays`. */
    requiredPreservationDays: text(),
  },
});

/** Where the business keeps its records, and for how many years, counted from the end of the year. */
const recordSettings = settings({
  about: "nothing",
  restore: "replace",
  columns: {
    place: text(),
    years: number(),
  },
});

const memberPasskeys = passkeysOf("memberSignIns", "members");

const memberSessions = sessionsOf("memberSignIns");

const memberCodes = codesOf("memberMail");

const memberHelp = table({
  about: "members",
  restore: "members",
  columns: { memberId: text().key(), askedAt: time(), readyAt: time(), byMember: boolean() },
});

const memberMail = queue({
  about: "nothing",
  restore: "never",
  retry: mailRetries,
  days: keepMailDays,
  columns: {
    email: text().about("memberMail"),
    kind: text(),
    data: json<MemberMail["data"]>().about("memberMail"),
  },
});

const commentSettings = settings({
  about: "nothing",
  restore: "members",
  columns: { types: json<string[]>(), approve: oneOf("first", "every") },
});

/** Where comments were kept before they were items (D-251). Nothing reads it: it goes in the next version. */
const comments = table({
  about: "comments",
  restore: "members",
  index: [["documentId", "status"], "memberId", "email"],
  columns: {
    id: text().key(),
    documentId: text().about("nothing"),
    parentId: text().optional(),
    memberId: text().optional(),
    /** From an old site, until someone signs in with this address. It's then theirs, and this is empty. */
    email: text().optional(),
    principalId: text().optional(),
    staff: boolean(),
    /** What they were to the page. */
    staffRole: oneOf("author", "editor", "team").optional().about("nothing"),
    name: text(),
    body: text(),
    status: oneOf("waiting", "shown", "removed").about("nothing"),
    at: time(),
    editedAt: time().optional(),
    removedAt: time().optional().about("nothing"),
    /** What it answers, until whoever wrote that has been told. */
    tells: text().optional().about("nothing"),
  },
});

const commentsClosed = table({
  about: "nothing",
  restore: "members",
  columns: { documentId: text().key() },
});

// Subscribers ----------------------------------------------------------------------------------------

/** How emails about new pages work (D-183). */
const subscriberSettings = settings({
  about: "nothing",
  restore: "keep",
  columns: {
    types: json<string[]>(),
    place: text(),
    perDay: number(),
    heading: text(),
    intro: text(),
    /** The time of day they go out, such as `08:00`, or "" for a while after each page. */
    sendAt: text(),
    opening: text(),
    footer: text(),
    color: text(),
    logo: boolean(),
    pictures: boolean(),
  },
});

/** People who get an email about new pages. Until they confirm, only their own request is sent to them. */
const subscribers = table({
  about: "subscribers",
  restore: "keep",
  columns: {
    id: text().key(),
    email: text().unique(),
    addedAt: time(),
    askedAt: time(),
    confirmedAt: time().optional(),
  },
});

/** Each page that subscribers hear about, or won't. Never twice about the same one. */
const mailings = table({
  about: "nothing",
  restore: "keep",
  columns: {
    documentId: text().key(),
    status: oneOf("off", "waiting", "sending", "sent"),
    startsAt: time(),
    /** The email it's in. What goes out at the same time shares one. */
    email: text().optional(),
    total: number().default(0),
    sent: number().default(0),
  },
});

/** Emails on their way, each to one person. Without `email`, it asks them to confirm. */
const subscriberMail = queue({
  about: "subscribers",
  restore: "never",
  retry: subscriberRetries,
  days: keepSubscriberMailDays,
  index: ["subscriberId", "email"],
  columns: { subscriberId: text(), email: text().optional() },
});

/** How many went out in each hour, to stay under the mail account's limit. */
const subscriberHours = table({
  about: "nothing",
  restore: "never",
  columns: { hour: text().key(), sent: number() },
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

const webhookDeliveries = queue({
  about: "nothing",
  restore: "never",
  retry: forADay,
  days: keepDeliveryDays,
  keepDone: true,
  index: ["webhookId"],
  columns: { webhookId: text(), event: text(), data: json<Record<string, unknown>>() },
});

/** The account the site sends email through, its password locked. */
const mailSettings = settings({
  about: "nothing",
  restore: "keep",
  columns: {
    host: text(),
    port: number(),
    username: text().about("mailSettings"),
    password: text().about("mailSettings"),
    fromAddress: text().about("mailSettings"),
    fromName: text().about("mailSettings"),
    notifyTo: text().about("mailSettings"),
    topics: json<string[]>(),
    /** Whether people who run the site can sign in by email. */
    signIn: boolean().default(false),
    problem: text().optional(),
    sentAt: time().optional(),
  },
});

/** Emails plugins send people who gave them their address, such as receipts (D-209). */
const pluginMail = queue({
  about: "nothing",
  restore: "never",
  retry: mailRetries,
  days: keepMailDays,
  // What it said goes once it's sent. The address stays, to count how many one person got.
  keepDone: true,
  index: ["email"],
  columns: {
    plugin: text(),
    email: text().about("pluginMail"),
    subject: text().about("pluginMail"),
    text: text().about("pluginMail"),
    why: text(),
    /** Who it's for, as `members/1f3c…`, when it went to everyone of a kind. They can stop those (D-221). */
    person: text().optional(),
  },
});

/** Who wants no more emails to everyone from a plugin. */
const mailStops = table({
  about: "mailStops",
  restore: "keep",
  columns: { plugin: text().key(), email: text().key(), at: time() },
});

/** Messages to the owner that haven't gone out yet. */
const mailWaiting = queue({
  about: "nothing",
  restore: "never",
  retry: mailRetries,
  days: keepMailDays,
  columns: {
    topic: text(),
    subject: text().about("mailWaiting"),
    text: text().about("mailWaiting"),
    path: text(),
  },
});

/** The content delivery network in front of the site (D-129), its token locked. */
const cdnSettings = settings({
  about: "nothing",
  restore: "keep",
  columns: {
    zone: text(),
    token: text().about("cdnToken"),
    problem: text().optional(),
  },
});

/** Backups kept off the server: where they go, and the key that locks them, never the one that opens them. */
const offsiteSettings = settings({
  about: "nothing",
  restore: "never",
  columns: {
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
const updateCheck = settings({
  about: "nothing",
  restore: "keep",
  columns: {
    /** Empty until someone has chosen. */
    wanted: boolean().optional(),
    checkedAt: time().optional(),
    latest: text().optional(),
    problem: text().optional(),
  },
});

export const tables = {
  principals,
  sessions,
  passkeys,
  signInCodes,
  invites,
  apiKeys,
  erasures,
  roles,
  teams,
  teamMembers,
  roleHolders,
  shares,
  usedLinks,
  sensitiveActions,
  auditLog,
  activityEnd,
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
  customTypes,
  typeCalled,
  customFields,
  rules,
  media,
  extensionVersions,
  npmPackages,
  plugins,
  pluginSettings,
  placedWidgets,
  openPluginTypes,
  pluginJobs,
  pluginSchedules,
  pluginServices,
  pluginCalls,
  pluginCounts,
  pluginStorage,
  pluginRemembered,
  events,
  viewSettings,
  dayMarks,
  views,
  viewsLeftOut,
  popularity,
  eventMarks,
  memberSettings,
  members,
  users,
  groups,
  groupMembers,
  eraseRequests,
  eraseRules,
  recordSettings,
  memberPasskeys,
  memberSessions,
  memberCodes,
  memberHelp,
  memberMail,
  commentSettings,
  comments,
  commentsClosed,
  oauthClients,
  connections,
  subscriberSettings,
  subscribers,
  mailings,
  subscriberMail,
  subscriberHours,
  webhooks,
  webhookDeliveries,
  mailSettings,
  mailWaiting,
  pluginMail,
  mailStops,
  cdnSettings,
  offsiteSettings,
  offsiteFiles,
  updateCheck,
} satisfies Record<string, Table>;

/** A row of a table: `RowOf<"members">`. */
export type RowOf<T extends keyof typeof tables> = Row<(typeof tables)[T]["columns"]>;
