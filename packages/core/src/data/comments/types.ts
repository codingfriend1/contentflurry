import type { Plain, Test } from "@contentflurry/query/compare";
import type { Principal } from "../../access/principal.ts";
import type { BrokerHost } from "../host.ts";
import type { Members } from "../members/members.ts";
import type { RowOf } from "../tables.ts";

export const commentLength = 5000;
export const commentNameLength = 60;
/** One from an old site keeps its length, within reason. */
export const importedLength = 20_000;
/** How long a removed comment can be put back. */
export const removedCommentDays = 30;
/** How long what someone wrote waits for them to confirm their address, in their browser's cookie. */
export const heldCommentMinutes = 30;
/** The most shown on one page, newest kept. */
export const mostShown = 1000;
/** The most of one member's comments that can wait at once. */
export const mostWaiting = 3;

export interface CommentSettings {
  /** The content types whose pages take comments. */
  types: string[];
  /** `first`: a reader's first one waits, and those with a web address. `every`: all of them do. */
  approve: "first" | "every";
}

export type CommentStatus = Row["status"];

/** `team` is for everyone else who runs the site: that an account is the owner's is nobody's business. */
export type StaffRole = "author" | "editor" | "team";

/** A comment as visitors see it. */
export interface ShownComment {
  id: string;
  /** What its writer chose to be called, or "" when they didn't say. */
  name: string;
  text: string;
  at: string;
  /** From someone who runs the site. */
  staff: boolean;
  /** What they are to this page, for a badge no reader can have. Null for readers. */
  role: StaffRole | null;
  /** Its writer changed it after others could read it. */
  edited: boolean;
  /** Gone, and only here because others answered it. It has no name and no text. */
  removed: boolean;
}

/** A comment as a theme, a plugin or the admin's code finds it: `content.comments.find(…)` (D-217). */
export interface CommentItem {
  id: string;
  /** The page it's under. */
  doc: string;
  /** The comment that started the conversation, for an answer. */
  replyTo: string | null;
  name: string;
  text: string;
  role: StaffRole | null;
  status: "published" | "waiting";
  publishedAt: string;
  /** When its writer changed it, or else when they wrote it. */
  editedAt: string;
  /** Its place on the page, or null while that isn't live. */
  url: string | null;
}

export interface AskedComments {
  query?: Record<string, Plain | Test>;
  /** Newest first, unless this is set. */
  oldest?: boolean;
  limit?: number;
  skip?: number;
}

/** What each part of a comment is called in the database. */
export const columnOf = {
  id: "id",
  doc: "documentId",
  replyTo: "parentId",
  role: "staffRole",
  publishedAt: "at",
} as const;

export interface PageComments {
  /** How many can be read. */
  count: number;
  /** Whether new ones can be written. */
  open: boolean;
  /** Oldest first, each with its answers. Answers aren't nested deeper than that. */
  threads: (ShownComment & { replies: ShownComment[] })[];
}

/** A comment for the people who look after it. */
export interface CommentForReview {
  id: string;
  name: string;
  text: string;
  at: string;
  staff: boolean;
  role: StaffRole | null;
  status: CommentStatus;
  edited: boolean;
  /** The page it's on. `path` is null while that isn't live. */
  on: { id: string; title: string; path: string | null };
  /** What it answers. */
  to: { name: string; text: string; staff: boolean } | null;
  /** Their account, only for someone who looks after members. */
  memberId: string | null;
  /** Whether it's from someone none of whose comments were shown before. */
  first: boolean;
}

/** One of a member's own comments, on their account page. */
export interface OwnComment {
  id: string;
  name: string;
  text: string;
  at: string;
  status: "waiting" | "shown";
  on: { title: string; path: string | null };
}

/** A comment from another system. */
export interface ImportedComment {
  /** Its id there, so a second import skips it. */
  key: string;
  on: string;
  /** The key of what it answers, if that came along too. */
  to: string | null;
  name: string;
  /** The address its writer gave there. Nobody sees it: it's how they can make the comment theirs here. */
  email?: string;
  text: string;
  at: string;
  /** It was still waiting for approval there. */
  waiting?: boolean;
  /** Set when one of the old site's own people wrote it. */
  role: StaffRole | null;
}

export type PageRow = RowOf<"documents">;
export type Row = RowOf<"comments">;

/** What comments need from the broker, besides what it lends everyone. */
export interface CommentHost extends BrokerHost {
  members(): Members;
  /** Whether `p` looks after comments. */
  looksAfter(p: Principal): boolean;
  /** Whether the owner lets `p`, a plugin, read comments. */
  mayRead(p: Principal): boolean;
  /** Whether `p` can open this page, and it's live. */
  opens(p: Principal, page: PageRow): boolean;
  /** Whether `p` looks after members, and so can know whose a comment is. */
  seesMembers(p: Principal): boolean;
  /** The name someone who runs the site shows on it, or "". */
  publicName(principalId: string): string;
  roleOn(p: Principal, documentId: string): StaffRole;
  /** The types with pages of their own. */
  pageTypes(): string[];
  titleOf(documentId: string): string;
  pathOf(documentId: string): string | null;
  tellOwner(message: { subject: string; text: string; path: string }): void;
  /** Have the owner hear about waiting comments, if the site can send email. */
  hearAbout(): void;
  changed(tags: string[]): void;
}
