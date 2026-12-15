/**
 * Everything the database keeps that is about a person, why, and for how long. The admin's Privacy
 * page shows this list, and a test compares it with the real schema: a new column has to be listed
 * here, or in `notPersonal`, before it can ship.
 */
export interface PersonalData {
  /** Plain name for what is kept. */
  what: string;
  why: string;
  /** `activityDays` and `sessionDays` are filled in with the site's own values. */
  kept: string;
  columns: readonly string[];
}

export const personalData: readonly PersonalData[] = [
  {
    what: "Name, roles and groups of each person who can sign in, and whether their access ends or is paused",
    why: "To show who did what, and decide what they can do. The name can be a nickname or an email address.",
    kept: "Until you erase the person",
    columns: ["principals.id", "principals.name", "principals.grants", "principals.created_at", "principals.removed_at", "principals.ends_at", "principals.paused_at", "role_holders.holder", "role_holders.role", "group_members.group_id", "group_members.principal_id", "group_members.added_at"],
  },
  {
    what: "Passkeys: a public key, a name such as “My phone”, and when it was last used",
    why: "To sign in without a password. Fingerprints and faces never leave the person's device.",
    kept: "Until the passkey or the person is removed",
    columns: [
      "passkeys.id",
      "passkeys.principal_id",
      "passkeys.public_key",
      "passkeys.counter",
      "passkeys.transports",
      "passkeys.name",
      "passkeys.created_at",
      "passkeys.last_used_at",
    ],
  },
  {
    what: "Sign-ins: the kind of browser and device, and when it was last active",
    why: "To keep people signed in, and let them spot and end a sign-in that isn't theirs.",
    kept: "{sessionDays} days, or until they sign out",
    columns: [
      "sessions.id",
      "sessions.principal_id",
      "sessions.created_at",
      "sessions.last_seen_at",
      "sessions.expires_at",
      "sessions.device",
      "sessions.verified_at",
    ],
  },
  {
    what: "Keys for outside tools: who made each one, its name, and when it was last used",
    why: "So a tool can never do more than the person who connected it, and a forgotten key is easy to spot.",
    kept: "Until the key is ended or the person is removed, and at most {endedKeyDays} days after its last day",
    columns: [
      "api_keys.id",
      "api_keys.principal_id",
      "api_keys.hint",
      "api_keys.made_by",
      "api_keys.created_at",
      "api_keys.expires_at",
      "api_keys.last_used_at",
    ],
  },
  {
    what: "Invites and sign-in links: who they're for",
    why: "So a link works once, for the right person.",
    kept: "7 days, then deleted within a day",
    columns: [
      "invites.id",
      "invites.principal_id",
      "invites.name",
      "invites.roles",
      "invites.group_ids",
      "invites.created_by",
      "invites.created_at",
      "invites.expires_at",
      "invites.used_at",
      "invites.access_ends_at",
    ],
  },
  {
    what: "Activity: who changed what, sign-ins, failed sign-ins and refused requests, with a shortened address",
    why: "To find out what happened when something goes wrong. The last part of each address is dropped.",
    kept: "{activityDays} days",
    columns: ["audit_log.at", "audit_log.principal_id", "audit_log.for_id", "audit_log.action", "audit_log.target", "audit_log.summary", "audit_log.ip"],
  },
  {
    what: "Authorship: who wrote, edited, uploaded or scheduled something",
    why: "So authors can manage their own work, and changes can be traced.",
    kept: "As long as the item, under a placeholder name once the person is erased",
    columns: [
      "documents.created_by",
      "versions.created_by",
      "media.created_by",
      "schedules.created_by",
      "theme_versions.created_by",
      "plugin_versions.created_by",
    ],
  },
  {
    what: "Sharing: which items are shared with someone, and who shared them",
    why: "So people can work on an item together without opening up everyone's.",
    kept: "Until it's no longer shared, or the item or person is removed",
    columns: ["shares.document_id", "shares.principal_id", "shares.created_by", "shares.created_at"],
  },
  {
    what: "Anything personal that people write into pages or image descriptions",
    why: "It's your site's content. Location details are removed from photos when they're uploaded.",
    kept: "Until you delete it. Earlier versions of a page are kept up to the site's limit",
    columns: ["versions.data", "versions.message", "media.filename", "media.alt", "media.caption"],
  },
  {
    what: "A record that someone was erased, without their name",
    why: "So restoring an older backup erases them again.",
    kept: "For as long as the site exists",
    columns: ["erasures.principal_id", "erasures.placeholder", "erasures.at", "erasures.documents", "erasures.media"],
  },
  {
    what: "Recent errors: what failed and on which page, never who was signed in or their address",
    why: "So the owner can find and fix a problem. An error's own message can quote a little of what was being saved. Only the owner sees them.",
    kept: "30 days after the error last happened, or until the owner clears them",
    // In a file beside the database: see log/error-log.ts.
    columns: [],
  },
];

/** Columns that say nothing about a person. `table.*` covers a whole table. */
export const notPersonal: readonly string[] = [
  "roles.rules",
  "type_access.type",
  "type_access.choice",
  "type_access.agents",
  "type_access.decided_at",
  "sensitive_actions.action",
  "sensitive_actions.decided_at",
  "principals.kind",
  "principals.reach",
  "principals.switched_off",
  "audit_log.id",
  "documents.id",
  "documents.type",
  "documents.locale",
  "documents.status",
  "documents.slug",
  "documents.published_version_id",
  "documents.draft_version_id",
  "documents.created_at",
  "documents.updated_at",
  "documents.deleted_at",
  "documents.agent_id",
  "versions.id",
  "versions.document_id",
  "versions.schema_version",
  "versions.created_at",
  "versions.parent_version_id",
  "media.id",
  "media.mime",
  "media.size",
  "media.width",
  "media.height",
  "media.hash",
  "media.created_at",
  "media.variants",
  "media.location_checked",
  "media.open",
  "schedules.document_id",
  "schedules.version_id",
  "schedules.publish_at",
  "schedules.created_at",
  "theme_versions.id",
  "theme_versions.files",
  "theme_versions.note",
  "theme_versions.status",
  "theme_versions.created_at",
  "plugin_versions.id",
  "plugin_versions.name",
  "plugin_versions.files",
  "plugin_versions.note",
  "plugin_versions.status",
  "plugin_versions.created_at",
  "refs.*",
  "routes.*",
  "redirects.*",
  "imports.*",
  "plugins.*",
  "roles.*",
  "groups.*",
];
