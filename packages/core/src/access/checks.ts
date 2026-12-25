import type { Operation } from "./role.ts";

/** A check the site makes, without the words it's known by, which are its name (see `Action`). */
export type Check = { person?: boolean; confirm?: boolean } & (
  | { can: Operation; table: string }
  | { can: "anyone" }
);

/**
 * Every check the site makes outside content, in one place: what someone has to be allowed, by the
 * words the activity log and the message use. The broker checks one with
 * `this.allow(p, "add people")`, so reading this list is reading every rule there is about people,
 * settings, plugins and the rest. Content is asked through its collections, by its own type.
 */
export const siteChecks = {
  // Activity
  "read the audit log": { can: "see", table: "activity" },
  // Addresses
  "see where each kind of page lives": { can: "see", table: "settings", person: true },
  "change where pages live": { can: "write", table: "settings", person: true },
  // Backups
  "see the site's backups": { can: "see", table: "backups" },
  // Documents
  "make something for someone else": { can: "write", table: "people" },
  "change who made something": { can: "write", table: "people" },
  "add or change an HTML block": { can: "write", table: "html" },
  "say when something was last changed": { can: "write", table: "people" },
  // Comments
  "remove a member's comments": { can: "write", table: "members", person: true, confirm: true },
  "see how many comments have an address": { can: "see", table: "members" },
  "forget the addresses of old comments": {
    can: "write",
    table: "members",
    person: true,
    confirm: true,
  },
  "see a member's comments": { can: "see", table: "members" },
  "choose whether a page takes comments": { can: "write", table: "comments", person: true },
  "answer this comment": { can: "anyone", person: true },
  "approve this comment": { can: "anyone", person: true },
  "remove this comment": { can: "anyone", person: true },
  "put this comment back": { can: "anyone", person: true },
  // Npm
  "remove a theme": { can: "delete", table: "themes" },
  // Plugin services
  "see plugins": { can: "write", table: "plugins" },
  "change which services a plugin contacts": { can: "write", table: "plugins", confirm: true },
  "let a plugin contact another service": { can: "write", table: "settings", person: true },
  // Plugins
  "approve plugins": { can: "write", table: "plugins", confirm: true },
  "turn off plugins": { can: "write", table: "plugins" },
  "remove plugins": { can: "write", table: "plugins" },
  "change a plugin's settings": { can: "write", table: "plugins" },
  // Widgets
  "choose where plugins show": { can: "publish", table: "themes" },
  // Fit content
  "see what doesn't fit the site's content types": { can: "see", table: "settings", person: true },
  // Groups
  "make groups": { can: "create", table: "groups", person: true, confirm: true },
  "change groups": { can: "write", table: "groups", person: true, confirm: true },
  "delete groups": { can: "delete", table: "groups", person: true, confirm: true },
  "put members in a group": { can: "write", table: "members", person: true, confirm: true },
  "take members out of a group": { can: "write", table: "members", person: true, confirm: true },
  "see groups": { can: "see", table: "groups", person: true },
  "see who's in a group": { can: "see", table: "members", person: true },
  // Images
  "look at images": { can: "read", table: "images" },
  "add images": { can: "create", table: "images" },
  "change images": { can: "write", table: "images" },
  "choose who can open an image": { can: "publish", table: "images" },
  "see images": { can: "see", table: "images" },
  "put images in folders": { can: "write", table: "images" },
  "rename a folder": { can: "write", table: "images" },
  "tag images": { can: "write", table: "images" },
  "rename a tag": { can: "write", table: "images" },
  "make resized copies of images": { can: "write", table: "images" },
  "delete this image": { can: "delete", table: "images" },
  "bring back this image": { can: "delete", table: "images" },
  "delete this image forever": { can: "delete", table: "images" },
  // Swap everywhere
  "replace an image everywhere": { can: "write", table: "images", person: true },
  "remove an image everywhere": { can: "write", table: "images", person: true },
  // Imports
  "take email addresses elsewhere": { can: "write", table: "settings", person: true },
  "take members' addresses elsewhere": { can: "see", table: "members", person: true },
  "take staff addresses elsewhere": { can: "see", table: "people", person: true },
  "see what was imported": { can: "see", table: "settings" },
  // Insights
  "change what the site counts": { can: "write", table: "settings", person: true },
  "bring over what visitors did": { can: "write", table: "plugins" },
  "clear what visitors did": { can: "write", table: "plugins", person: true },
  "see what visitors did": { can: "write", table: "plugins" },
  // Fields
  "see the fields you added": { can: "see", table: "settings" },
  "change the fields": { can: "write", table: "settings", person: true },
  // Kinds
  "see the content types you made": { can: "see", table: "settings" },
  "rename a content type": { can: "write", table: "settings", person: true },
  "make a content type": { can: "write", table: "settings", person: true },
  "remove a content type": { can: "write", table: "settings", person: true },
  // Moving
  "move content": { can: "write", table: "settings", person: true },
  // Members
  "set up members": { can: "write", table: "members", person: true, confirm: true },
  "turn members off": { can: "write", table: "members", person: true },
  "see members": { can: "see", table: "members", person: true },
  "add a member": { can: "create", table: "members", person: true, confirm: true },
  "start helping a member back in": { can: "write", table: "members", person: true, confirm: true },
  "let a member sign in by email again": {
    can: "write",
    table: "members",
    person: true,
    confirm: true,
  },
  "email a member a way to sign in": { can: "write", table: "members", person: true },
  "refuse a request for help": { can: "write", table: "members", person: true },
  "remove a member's passkeys": { can: "write", table: "members", person: true, confirm: true },
  "sign a member out": { can: "write", table: "members", person: true },
  "ban a member": { can: "write", table: "members", person: true, confirm: true },
  "lift a member's ban": { can: "write", table: "members", person: true, confirm: true },
  "delete a member's account": { can: "delete", table: "members", person: true, confirm: true },
  "download a member's data": { can: "see", table: "members", person: true, confirm: true },
  // Plugin jobs
  "manage plugins": { can: "write", table: "plugins" },
  // Records
  "choose how long details are kept": { can: "write", table: "settings" },
  // Rules
  "choose what has to be right before publishing": {
    can: "write",
    table: "settings",
    person: true,
  },
  // Access checks
  "check what people can do": { can: "see", table: "people" },
  // Agents
  "change what an AI agent can do": { can: "write", table: "people", confirm: true },
  "pause an AI agent": { can: "write", table: "people" },
  "let an AI agent carry on": { can: "write", table: "people", confirm: true },
  "let an AI agent open the admin": { can: "write", table: "people", confirm: true },
  "stop an AI agent opening the admin": { can: "write", table: "people" },
  // Connections
  "let an AI app work for you": { can: "anyone", person: true, confirm: true },
  "see AI apps that work for you": { can: "anyone", person: true },
  // Email sign in
  "start signing in with a new address": { can: "anyone", person: true, confirm: true },
  "choose an address to sign in with": { can: "anyone", person: true },
  "stop signing in by email": { can: "anyone", person: true },
  // Invites
  "invite people": { can: "create", table: "invites" },
  // Keys
  "see the keys of outside tools": { can: "see", table: "people" },
  "make a key for an outside tool": { can: "write", table: "people", confirm: true },
  "end an outside tool's key": { can: "write", table: "people" },
  // Passkeys
  "add a passkey": { can: "anyone", person: true },
  // People fields
  "see someone's people fields": { can: "see", table: "people" },
  "change someone's people fields": { can: "write", table: "people" },
  // Roles
  "see the site's roles": { can: "see", table: "roles" },
  "see what visitors see": { can: "see", table: "roles" },
  "choose what visitors see": { can: "write", table: "roles" },
  "make or change roles": { can: "write", table: "roles" },
  "delete roles": { can: "write", table: "roles" },
  // Sensitive actions
  "see which actions ask for a passkey": { can: "see", table: "people" },
  "choose which actions ask for a passkey": { can: "write", table: "people", confirm: true },
  // Sessions
  "sign other people out": { can: "write", table: "people" },
  // Staff
  "look after your own account": { can: "anyone", person: true },
  "look after someone else's account": { can: "write", table: "people", person: true },
  "see who can sign in": { can: "see", table: "people" },
  "add people": { can: "write", table: "people", confirm: true },
  "change people's roles and teams": { can: "write", table: "people", confirm: true },
  "remove people": { can: "write", table: "people", confirm: true },
  "review who has access": { can: "see", table: "people" },
  "choose a public name": { can: "anyone", person: true },
  "download someone's data": { can: "see", table: "people", confirm: true },
  "see who was removed": { can: "see", table: "people" },
  "see a person's work": { can: "see", table: "people" },
  "erase a person's data": { can: "write", table: "people", confirm: true },
  "pause someone's access": { can: "write", table: "people" },
  "open someone's access again": { can: "write", table: "people", confirm: true },
  // Teams
  "see the site's teams": { can: "see", table: "teams" },
  "delete teams": { can: "write", table: "teams" },
  "make or change teams": { can: "write", table: "teams" },
  // Subscribers
  "see who gets emails from this site": { can: "write", table: "settings", person: true },
  "turn off subscribers": { can: "write", table: "settings", person: true },
  "remove a subscriber": { can: "write", table: "settings", person: true },
  "add subscribers": { can: "write", table: "settings", person: true },
  "change how subscribers work": { can: "write", table: "settings", person: true },
  // Updates
  "see updates": { can: "see", table: "settings", person: true },
  "choose whether to check for new versions": { can: "write", table: "settings", person: true },
  // Views
  "choose whether readers are counted": { can: "write", table: "settings", person: true },
  "see how often pages are read": { can: "see", table: "readers" },
  "see a summary of how often pages are read": { can: "see", table: "settings" },
  // Webhooks
  "see webhooks": { can: "see", table: "settings", person: true },
  "set up a webhook": { can: "write", table: "settings", person: true, confirm: true },
  // Without a passkey, since none of these sends news anywhere new.
  "stop, start or test a webhook": { can: "write", table: "settings", person: true },
  // Versions
  "see theme versions": { can: "see", table: "themes" },
  "see plugin versions": { can: "see", table: "plugins" },
  "propose theme changes": { can: "create", table: "themes" },
  "propose plugin changes": { can: "create", table: "plugins" },
  "switch the site's theme": { can: "publish", table: "themes" },
  "change plugins": { can: "publish", table: "plugins", confirm: true },
} as const satisfies Readonly<Record<string, Check>>;

export type CheckName = keyof typeof siteChecks;
