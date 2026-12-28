import { f } from "@contentflurry/schema";
import { collection } from "./collection.ts";

/** Old addresses, and where they lead now, such as those of an old site. */
export const redirects = collection({
  one: "Redirect",
  label: "Redirects",
  managedBy: "internal",
  about: "nothing",
  restore: true,
  key: ["fromPath", "locale"],
  fields: {
    fromPath: f.text({ required: true }),
    locale: f.text({ required: true }),
    toPath: f.text({ required: true }),
    status: f.number({ default: 301 }),
  },
});

/** The views of a list in the admin that someone keeps: what it's filtered and sorted by. */
export const savedViews = collection({
  one: "Saved view",
  label: "Saved views",
  whose: "principalId",
  managedBy: "internal",
  about: "nothing",
  restore: "keep",
  fields: {
    principalId: f.text({ required: true, about: "savedViews" }),
    type: f.text({ required: true }),
    name: f.text({ required: true, about: "savedViews" }),
    query: f.text({ required: true, about: "savedViews" }),
    shared: f.boolean({ required: true }),
  },
});

/**
 * What everyone did here, and who signed in. Only the site writes it, through `audit()`, with a seal on
 * each entry that shows whether anything changed it since (see `ActivitySeal`).
 */
export const activity = collection({
  one: "Entry",
  label: "Activity",
  managedBy: "internal",
  table: "auditLog",
  about: "activity",
  restore: true,
  index: ["at", ["principalId", "at"]],
  fields: {
    at: f.datetime({ required: true }),
    principalId: f.text({ required: true }),
    /** The person an agent was working for. */
    forId: f.text(),
    action: f.text({ required: true }),
    target: f.text({ required: true }),
    summary: f.text({ required: true }),
    /** Where a sign-in or refused request came from, shortened (see shortIp). */
    ip: f.text(),
    seal: f.text({ required: true, about: "nothing" }),
  },
});

/**
 * What members write under a page (D-251). Only `Comments` reads and changes them, with its own rules,
 * so they aren't asked for like the rest: nobody but it knows whose each one is.
 */
export const comments = collection({
  one: "Comment",
  label: "Comments",
  whose: "memberId",
  managedBy: "internal",
  about: "comments",
  // They belong to members, who stay as they are now when a backup is put back.
  restore: "members",
  index: [["documentId", "at"], ["memberId", "at"], ["status", "at"], "email"],
  fields: {
    /** The page it's under. */
    documentId: f.text({ required: true }),
    /** The comment that started the conversation, for an answer. */
    parentId: f.text(),
    memberId: f.text(),
    /** From an old site, until someone signs in with this address. */
    email: f.text(),
    /** Someone who runs the site wrote it. */
    principalId: f.text(),
    staff: f.boolean({ required: true }),
    staffRole: f.choice(["author", "editor", "team"]),
    /** What its writer chose to be called, or "". */
    name: f.text({ required: true }),
    body: f.text({ required: true }),
    status: f.choice(["waiting", "shown", "removed"], { required: true }),
    at: f.datetime({ required: true }),
    editedAt: f.datetime(),
    removedAt: f.datetime(),
    /** What it answers, until whoever wrote that has been told. */
    tells: f.text(),
  },
});
