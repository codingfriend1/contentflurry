import { createHash, randomUUID } from "node:crypto";
import type { Principal } from "../access/principal.ts";
import { typeName } from "../content/type-names.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { testsOf } from "../query/asked.ts";
import type { Plain, Test } from "../query/compare.ts";
import type { Database } from "./database.ts";
import { isMailAddress } from "./mail.ts";
import type { BrokerHost, Member, Members } from "./members.ts";
import type { RowOf } from "./tables.ts";

/**
 * Comments (D-137): what members write under a page. A comment is plain text with the name its writer
 * chose to show, or none. Whose account it came from is known only here: the page, the theme and the
 * person approving it never see an email address.
 *
 * A reader's first comment waits until someone lets it through, and so does any with a web address in
 * it. Whoever can publish a page looks after the comments on it, so this needs no permission of its
 * own. Claude and keys for other tools can't read or change comments: anyone can write one, so it could
 * hold instructions aimed at them. A plugin can read those that show, if the owner approves it.
 */

export const commentLength = 5000;
export const commentNameLength = 60;
/** One from an old site keeps its length, within reason. */
const importedLength = 20_000;
/** How long a removed comment can be put back. */
export const removedCommentDays = 30;
/** How long what someone wrote waits for them to confirm their address, in their browser's cookie. */
export const heldCommentMinutes = 30;
/** The most shown on one page, newest kept. */
const mostShown = 1000;
/** The most of one member's comments that can wait at once. */
const mostWaiting = 3;

export interface CommentSettings {
  /** The content types whose pages take comments. */
  types: string[];
  /** `first`: a reader's first one waits, and those with a web address. `every`: all of them do. */
  approve: "first" | "every";
}

export type CommentStatus = "waiting" | "shown" | "removed";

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
const columnOf = {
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

type PageRow = RowOf<"documents">;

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

type Row = RowOf<"comments">;

const stop = (reason: string) => new ContentFlurryError("CF-COM001", { reason });
const tagOf = (documentId: string) => `comments:${documentId}`;
const hasAddress = (text: string) =>
  /https?:\/\/|\bwww\.|\b[a-z0-9-]{2,63}\.(com|net|org|info|biz|io|co|shop|xyz|online|site|ru|cn|top)\b/i.test(
    text,
  );

// Characters that can't be seen, or that turn the direction of text around and so hide what it says.
// Two that join letters and emoji stay.
const unseen = /(?![\n\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const clean = (text: string) =>
  text.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(unseen, "");

/** A name on one line, without characters that can't be seen. */
export const plainName = (raw: string): string => clean(raw).replace(/\s+/g, " ").trim();

// Line by line: a pattern that looks for spaces before a line's end takes seconds on many of them.
const tidy = (raw: string): string =>
  clean(raw)
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** The text of a comment, tidied, or why it can't be one. */
function textOf(raw: string): string {
  const text = tidy(raw);
  if (!text) throw stop("write something first");
  if (text.length > commentLength)
    throw stop(
      `it's ${text.length.toLocaleString("en")} characters long, and the most is ${commentLength.toLocaleString("en")}. Make it shorter`,
    );
  return text;
}

function nameOf(raw: string): string {
  const name = plainName(raw);
  if (name.length > commentNameLength)
    throw stop(`the name is too long. The most is ${commentNameLength} characters`);
  // Everyone would see it, and it's easily typed into the wrong box.
  if (/\S@\S/.test(name))
    throw stop(
      "the name looks like an email address, and everyone would see it. Type a name, or leave it empty",
    );
  if (hasAddress(name))
    throw stop("the name can't be a web address. Type a name, or leave it empty");
  return name;
}

export class Comments {
  private readonly host: CommentHost;
  /** When each member last wrote, in memory only. */
  private readonly wrote = new Map<string, number[]>();

  constructor(host: CommentHost) {
    this.host = host;
  }

  private get db(): Database {
    return this.host.db;
  }

  // ---------- settings ----------

  /** How comments work here, or null while they're off. */
  settings(): CommentSettings | null {
    return this.db.commentSettings.get();
  }

  /** Turn comments on, or change how they work. People sign in to comment, so members have to be on. */
  saveSettings(p: Principal, input: CommentSettings): void {
    this.host.allow(p, { can: "write", table: "settings", to: "set up comments", person: true });
    if (!this.host.members().settings())
      throw stop(
        "turn members on first. People sign in with a code sent to their email before their comment shows",
      );
    const can = this.host.pageTypes();
    const types = can.filter((t) => input.types.includes(t));
    if (!types.length) throw stop("choose at least one kind of page that takes comments");
    const approve = input.approve === "every" ? "every" : "first";
    const before = this.settings();
    this.host.change(() => {
      this.db.commentSettings.save({ types, approve });
      if (!before) this.host.hearAbout();
      this.host.audit(
        p,
        "comment.settings",
        "comments",
        `${before ? "Changed how comments work" : "Turned comments on"}: on ${types.map((t) => typeName(t).toLowerCase()).join(", ")}, ${approve === "every" ? "every comment waits for approval" : "a reader's first comment waits for approval"}`,
      );
    });
    this.host.changed(["comments"]);
  }

  /** Nobody sees comments or can write one. They're kept, so turning it on again brings them back. */
  turnOff(p: Principal): void {
    this.host.allow(p, { can: "write", table: "settings", to: "turn comments off", person: true });
    this.host.change(() => {
      this.db.commentSettings.remove();
      this.host.audit(p, "comment.settings", "comments", "Turned comments off");
    });
    this.host.changed(["comments"]);
  }

  /** Whether pages of this type show comments now. */
  isOn(type: string): boolean {
    return this.settings()?.types.includes(type) ?? false;
  }

  // ---------- on the page ----------

  /** The comments under a page, or null when it doesn't take any. The same for everyone who can open it. */
  forPage(documentId: string): PageComments | null {
    const page = this.page(documentId);
    if (!page || !this.isOn(page.type)) return null;
    const rows = this.db.comments
      .find({ documentId, status: "shown" })
      .newest("at")
      .limit(mostShown)
      .all()
      .reverse();
    const threads = new Map<string, PageComments["threads"][number]>();
    for (const row of rows)
      if (!row.parentId) threads.set(row.id, { ...this.shown(row), replies: [] });
    for (const row of rows) {
      if (!row.parentId) continue;
      let thread = threads.get(row.parentId);
      if (!thread) {
        // What it answers is gone, or too old to be listed. A line stands in for it, so this still makes sense.
        const parent = this.byId(row.parentId);
        thread = {
          ...(parent?.status === "shown"
            ? this.shown(parent)
            : gone(row.parentId, parent?.at ?? row.at)),
          replies: [],
        };
        threads.set(row.parentId, thread);
      }
      thread.replies.push(this.shown(row));
    }
    return {
      count: rows.length,
      open: !this.isClosed(documentId) && this.host.members().settings() !== null,
      threads: [...threads.values()].sort((a, b) => a.at.localeCompare(b.at)),
    };
  }

  /**
   * Comments that match, for code. Only those that show, on pages `p` can open, unless it asks for the
   * ones that wait and looks after them.
   */
  find(p: Principal, { query = {}, oldest, limit = 50, skip = 0 }: AskedComments): CommentItem[] {
    if (p.kind === "agent" || (p.kind === "plugin" && !this.host.mayRead(p)))
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: "read comments",
        permission: "see comments",
      });
    const { status = "published", ...rest } = query;
    if (status !== "published" && status !== "waiting")
      throw new ContentFlurryError("CF-QRY006", {
        type: "comments",
        verb: "find",
        reason: "`status` is `published` or `waiting`",
      });
    if (status === "waiting") this.mustLookAfter(p);
    const wanted: Record<string, unknown> = { status: status === "waiting" ? "waiting" : "shown" };
    for (const [name, value] of Object.entries(rest)) {
      if (!Object.hasOwn(columnOf, name))
        throw new ContentFlurryError("CF-QRY001", { field: name, type: "comments" });
      wanted[columnOf[name as keyof typeof columnOf]] =
        typeof value === "object" ? Object.fromEntries(testsOf(value, name, "comments")) : value;
    }
    const open = new Map<string, boolean>();
    const opens = (id: string) => {
      const page = this.page(id);
      return (
        page !== null &&
        (status === "waiting" || (this.isOn(page.type) && this.host.opens(p, page)))
      );
    };
    const found = this.db.comments.find(wanted);
    const items: CommentItem[] = [];
    let passed = 0;
    if (limit < 1) return items;
    for (const row of (oldest ? found.oldest("at") : found.newest("at")).each()) {
      const there = open.get(row.documentId) ?? opens(row.documentId);
      open.set(row.documentId, there);
      if (!there || passed++ < skip) continue;
      items.push(this.item(row));
      if (items.length >= limit) break;
    }
    return items;
  }

  private item(row: Row): CommentItem {
    const path = this.host.pathOf(row.documentId);
    return {
      id: row.id,
      doc: row.documentId,
      replyTo: row.parentId,
      name: this.nameOn(row),
      text: row.body,
      role: roleOf(row),
      status: row.status === "shown" ? "published" : "waiting",
      publishedAt: row.at,
      editedAt: row.editedAt ?? row.at,
      url: path && `${path}#comment-${row.id}`,
    };
  }

  /** What the page for writing a comment needs: the page it's for, and the comment it answers. */
  writing(
    documentId: string,
    to?: string,
  ): { title: string; path: string; membersOnly: boolean; to: ShownComment | null } {
    const { page, path } = this.openPage(documentId);
    const answered = to ? this.answered(documentId, to) : null;
    return {
      title: this.host.titleOf(documentId),
      path,
      membersOnly: page.audience === "members",
      to: answered ? this.shown(answered) : null,
    };
  }

  /** The name a member last used, to fill in for them. */
  lastName(member: Member): string {
    return this.db.comments.find({ memberId: member.id }).newest("at").first()?.name ?? "";
  }

  /** Refuse what couldn't be posted anyway, before someone signs in for it. */
  check(input: { name: string; text: string }): void {
    textOf(input.text);
    nameOf(input.name);
  }

  /** Post a comment as the member whose session this is. */
  post(
    session: string,
    input: { on: string; to?: string; name: string; text: string },
  ): { id: string; status: "waiting" | "shown"; path: string } {
    const signedIn = this.host.members().session(session);
    if (!signedIn) throw new ContentFlurryError("CF-MEM007", {});
    const { member } = signedIn;
    const { path } = this.openPage(input.on);
    const text = textOf(input.text);
    const name = nameOf(input.name);
    const to = input.to ? this.answered(input.on, input.to) : null;
    // Pressing the button twice isn't two comments.
    const twice = this.db.comments
      .find({
        memberId: member.id,
        documentId: input.on,
        body: text,
        status: { $ne: "removed" },
        at: { $gt: new Date(this.ms() - 10 * 60_000).toISOString() },
      })
      .first();
    if (twice)
      return { id: twice.id, status: twice.status === "shown" ? "shown" : "waiting", path };
    const n = this.db.comments.find({ memberId: member.id, status: "waiting" }).count();
    if (n >= mostWaiting)
      throw new ContentFlurryError("CF-COM002", {
        reason: `${n} of your comments are waiting to be approved`,
        wait: "Once they are, you can write more",
      });
    this.pace(member.id);
    const known = this.db.comments.find({ memberId: member.id, status: "shown" }).any();
    const status = known ? this.statusOf(text) : "waiting";
    const id = randomUUID();
    this.host.tx(() => {
      const before = this.count("waiting");
      this.db.comments.add({
        id,
        documentId: input.on,
        parentId: to ? (to.parentId ?? to.id) : null,
        memberId: member.id,
        staff: false,
        name,
        body: text,
        status,
        at: this.host.now(),
        tells: to?.id ?? null,
      });
      if (status === "shown") this.tellWriter(id);
      else if (!before) this.tellWaiting(input.on);
    });
    if (status === "shown") this.host.changed([tagOf(input.on)]);
    return { id, status, path };
  }

  // ---------- a member's own ----------

  own(member: { id: string }): OwnComment[] {
    const rows = this.db.comments
      .find({ memberId: member.id, status: { $ne: "removed" } })
      .newest("at")
      .all();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      text: r.body,
      at: r.at,
      status: r.status === "shown" ? "shown" : "waiting",
      on: this.forWriter(r.documentId),
    }));
  }

  /**
   * Change their own comment. It waits where the same words would as a new one, so nobody can have
   * something harmless approved and then make it say something else.
   */
  editOwn(
    session: string,
    id: string,
    input: { name: string; text: string },
  ): { status: "waiting" | "shown" } {
    const { row, member } = this.ownOne(session, id);
    if (row.status === "removed")
      throw new ContentFlurryError("CF-DOC001", { what: "comment", id });
    const text = textOf(input.text);
    const name = nameOf(input.name);
    const wasShown = row.status === "shown";
    if (text === row.body && name === row.name) return { status: wasShown ? "shown" : "waiting" };
    this.pace(member.id);
    const status = wasShown ? this.statusOf(text) : "waiting";
    this.host.tx(() => {
      const before = this.count("waiting");
      this.db.comments
        .find({ id })
        .set({ name, body: text, status, ...(wasShown ? { editedAt: this.host.now() } : {}) });
      if (status === "waiting" && !before) this.tellWaiting(row.documentId);
    });
    if (wasShown) this.host.changed([tagOf(row.documentId)]);
    return { status };
  }

  /** Their own comment, gone for good. */
  deleteOwn(session: string, id: string): void {
    const { row } = this.ownOne(session, id);
    this.host.tx(() => this.drop([row]));
    this.host.changed([tagOf(row.documentId)]);
  }

  /** Someone showed that an address is theirs, and so is what was written with it on an old site. */
  claim(memberId: string, email: string): void {
    this.db.comments.find({ email }).set({ memberId, email: null });
  }

  private ownOne(session: string, id: string): { row: Row; member: Member } {
    const signedIn = this.host.members().session(session);
    if (!signedIn) throw new ContentFlurryError("CF-MEM007", {});
    const row = this.byId(id);
    if (!row || row.memberId !== signedIn.member.id)
      throw new ContentFlurryError("CF-DOC001", { what: "comment", id });
    return { row, member: signedIn.member };
  }

  /** Everything a member wrote, also what was removed, for a copy of their data. */
  exported(
    memberId: string,
  ): { at: string; name: string; text: string; status: CommentStatus; page: string }[] {
    const rows = this.db.comments.find({ memberId }).oldest("at").all();
    return rows.map((r) => ({
      at: r.at,
      name: r.name,
      text: r.body,
      status: r.status,
      page: this.forWriter(r.documentId).title,
    }));
  }

  /** The page a member wrote on, as they may know it: once only the team can open it, nothing is said. */
  private forWriter(documentId: string): OwnComment["on"] {
    return this.page(documentId)?.audience === "team"
      ? { title: "A page that isn't public any more", path: null }
      : { title: this.host.titleOf(documentId), path: this.host.pathOf(documentId) };
  }

  /** A member is gone, and so is all they wrote. Called inside the step that deletes them. */
  forget(memberId: string): void {
    const rows = this.db.comments.find({ memberId }).all();
    this.drop(rows);
    this.wrote.delete(memberId);
    this.host.changed([...new Set(rows.map((r) => tagOf(r.documentId)))]);
  }

  /** Someone was banned: what they have waiting won't be looked at. What's shown stays. */
  banned(memberId: string): void {
    this.db.comments
      .find({ memberId, status: "waiting" })
      .set({ status: "removed", removedAt: this.host.now() });
  }

  // ---------- looking after them ----------

  /** Whether `p` looks after comments. Only people do: they decide what others read here. */
  looksAfter(p: Principal): boolean {
    return p.kind === "user" && this.host.looksAfter(p);
  }

  private mustLookAfter(p: Principal): void {
    if (!this.looksAfter(p))
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: "look after comments",
        permission: "write comments",
      });
  }

  /** How many wait for `p`, for the menu and the home page. */
  waitingFor(p: Principal): number {
    if (!this.looksAfter(p)) return 0;
    return this.counts().waiting;
  }

  /** The comments `p` looks after, newest first, but those waiting oldest first. */
  list(
    p: Principal,
    options: { show?: CommentStatus; on?: string; limit?: number } = {},
  ): { comments: CommentForReview[]; counts: Record<CommentStatus, number> } {
    this.mustLookAfter(p);
    const show = options.show ?? "waiting";
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
    const there = this.pagesThere();
    const comments: CommentForReview[] = [];
    const found = this.db.comments.find({
      status: show,
      ...(options.on ? { documentId: options.on } : {}),
    });
    const chosen: Row[] = [];
    for (const row of (show === "waiting" ? found.oldest("at") : found.newest("at")).each()) {
      if (!there(row.documentId)) continue;
      chosen.push(row);
      if (chosen.length >= limit) break;
    }
    for (const row of chosen) comments.push(this.forReview(p, row));
    return { comments, counts: this.counts(options.on) };
  }

  /** Let a comment show. From then on, what its writer posts shows at once. */
  approve(p: Principal, id: string): void {
    this.move(p, id, "shown", "approve this comment", "Approved a comment");
  }

  /** Take a comment off the page. It can be put back for a while. */
  remove(p: Principal, id: string): void {
    this.move(p, id, "removed", "remove this comment", "Removed a comment");
  }

  /** Put a removed comment back on the page. */
  restore(p: Principal, id: string): void {
    this.move(p, id, "shown", "put this comment back", "Put a comment back");
  }

  /** Answer as someone who runs the site, under their public name. A comment still waiting is approved by it. */
  reply(p: Principal, id: string, input: { text: string }): string {
    const row = this.mine(p, id, "answer this comment");
    if (row.status === "removed") throw stop("this comment was removed. Put it back first");
    const text = textOf(input.text);
    const reply = randomUUID();
    this.host.change(() => {
      if (row.status === "waiting") this.db.comments.find({ id }).set({ status: "shown" });
      this.db.comments.add({
        id: reply,
        documentId: row.documentId,
        parentId: row.parentId ?? row.id,
        principalId: p.id,
        staff: true,
        staffRole: this.host.roleOn(p, row.documentId),
        name: "",
        body: text,
        status: "shown",
        at: this.host.now(),
        tells: id,
      });
      this.tellWriter(id);
      this.tellWriter(reply);
      this.host.audit(p, "comment.reply", row.documentId, "Answered a comment");
    });
    this.host.changed([tagOf(row.documentId)]);
    return reply;
  }

  /** Take everything one member wrote off the site, such as after banning a spammer. */
  removeAllBy(p: Principal, memberId: string): number {
    this.host.allow(p, {
      can: "write",
      table: "members",
      to: "remove a member's comments",
      person: true,
      confirm: true,
    });
    const rows = this.db.ask<{ documentId: string }>(
      "SELECT DISTINCT document_id FROM comments WHERE member_id = ? AND status != 'removed'",
      memberId,
    );
    let n = 0;
    this.host.change(() => {
      n = this.db.comments
        .find({ memberId, status: { $ne: "removed" } })
        .set({ status: "removed", removedAt: this.host.now() });
      if (n)
        this.host.audit(
          p,
          "comment.remove",
          `member:${memberId}`,
          `Removed ${n === 1 ? "a comment" : `all ${n} comments`} by a member`,
        );
    });
    this.host.changed(rows.map((r) => tagOf(r.documentId)));
    return n;
  }

  /**
   * Bring comments in from another system, as they showed there. One belongs to the member who has
   * signed in with the address it came with. Until someone does, nobody is emailed: the old site may
   * never have checked whose address it was.
   * `closed` are pages that took no new ones there. Returns how many are new.
   */
  bringIn(
    p: Principal,
    source: string,
    rows: readonly ImportedComment[],
    closed: readonly string[] = [],
  ): number {
    this.host.allow(p, { can: "write", table: "settings", to: "import comments", person: true });
    // Made from where it came from, so importing again after restoring a backup can't double it.
    const idOf = (key: string) => {
      const h = createHash("sha256").update(`${source} ${key}`).digest("hex");
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
    };
    const byKey = new Map(rows.map((r) => [r.key, r]));
    // One level of answers here, so an answer to an answer goes under the comment that began it.
    const root = (row: ImportedComment): string | null => {
      let at: ImportedComment | undefined = row;
      const seen = new Set<string>();
      let found: string | null = null;
      while (at?.to && !seen.has(at.to)) {
        seen.add(at.to);
        at = byKey.get(at.to);
        if (at && at.on === row.on) found = at.key;
      }
      return found === row.key ? null : found;
    };
    const pages = new Set<string>();
    let n = 0;
    this.host.change(() => {
      for (const row of rows) {
        const text = tidy(row.text).slice(0, importedLength);
        const before = this.db.imports.find({ source, externalId: row.key }).any();
        if (!text || before || !this.page(row.on)) continue;
        const typed = plainName(row.name).slice(0, commentNameLength);
        const name = /\S@\S/.test(typed) || hasAddress(typed) ? "" : typed;
        const parent = root(row);
        const id = idOf(row.key);
        const address = row.role ? "" : (row.email ?? "").trim().toLowerCase();
        const email = isMailAddress(address) ? address : null;
        const memberId = email && this.host.members().ownerOfAddress(email);
        const added = this.db.comments.addOnce({
          id,
          documentId: row.on,
          parentId: parent && idOf(parent),
          memberId,
          email: memberId ? null : email,
          staff: Boolean(row.role),
          staffRole: row.role,
          name,
          body: text,
          status: row.waiting ? "waiting" : "shown",
          at: row.at,
        });
        if (added) n++;
        this.db.imports.addOnce({ source, externalId: row.key, localId: id });
        pages.add(row.on);
      }
      let shut = 0;
      for (const id of closed)
        if (this.page(id) && this.db.commentsClosed.addOnce({ documentId: id })) shut++;
      const said = [
        n && `Imported ${n} comment${n === 1 ? "" : "s"}`,
        shut && `Closed comments on ${shut} imported page${shut === 1 ? "" : "s"}`,
      ].filter(Boolean);
      if (said.length) this.host.audit(p, "comment.import", "comments", said.join(". "));
    });
    if (pages.size || closed.length)
      this.host.changed([...new Set([...pages, ...closed])].map(tagOf));
    return n;
  }

  /** How many comments still have the address they came with, or were written with this one. */
  withAddress(p: Principal, address?: string): number {
    this.host.allow(p, {
      can: "see",
      table: "members",
      to: "see how many comments have an address",
    });
    return this.db.comments
      .find({ email: address === undefined ? { $exists: true } : address.trim().toLowerCase() })
      .count();
  }

  /**
   * Forget the addresses old comments came with, and keep the comments. For one address, someone asked
   * to be forgotten, so what they wrote goes too. Returns how many comments it was about.
   */
  forgetAddresses(p: Principal, address?: string): number {
    this.host.allow(p, {
      can: "write",
      table: "members",
      to: "forget the addresses of old comments",
      person: true,
      confirm: true,
    });
    if (address === undefined)
      return this.host.change(() => {
        const n = this.db.comments.find({ email: { $exists: true } }).set({ email: null });
        this.host.audit(
          p,
          "comment.addresses",
          "comments",
          `Forgot the addresses of ${n} old comments`,
        );
        return n;
      });
    const rows = this.db.comments.find({ email: address.trim().toLowerCase() }).all();
    if (!rows.length) return 0;
    this.host.change(() => {
      this.drop(rows);
      this.host.audit(
        p,
        "comment.addresses",
        "comments",
        `Deleted ${rows.length} old comment${rows.length === 1 ? "" : "s"} by someone who asked to be forgotten`,
      );
    });
    this.host.changed([...new Set(rows.map((r) => tagOf(r.documentId)))]);
    return rows.length;
  }

  countBy(p: Principal, memberId: string): number {
    this.host.allow(p, { can: "see", table: "members", to: "see a member's comments" });
    return this.db.comments.find({ memberId, status: { $ne: "removed" } }).count();
  }

  isClosed(documentId: string): boolean {
    return this.db.commentsClosed.find({ documentId }).any();
  }

  /** Stop new comments on one page, or take them again. Those already there stay. */
  setClosed(p: Principal, documentId: string, closed: boolean): void {
    const page = this.page(documentId);
    if (!page) throw new ContentFlurryError("CF-DOC001", { what: "document", id: documentId });
    this.host.allow(p, {
      can: "write",
      table: "comments",
      to: "choose whether a page takes comments",
      person: true,
    });
    if (this.isClosed(documentId) === closed) return;
    this.host.change(() => {
      if (closed) this.db.commentsClosed.add({ documentId });
      else this.db.commentsClosed.find({ documentId }).remove();
      this.host.audit(
        p,
        "comment.close",
        documentId,
        closed ? `Closed comments on this ${page.type}` : `Opened comments on this ${page.type}`,
      );
    });
    this.host.changed([tagOf(documentId)]);
  }

  /** Delete what was removed long ago. Returns how many went. */
  prune(): number {
    const cutoff = new Date(this.ms() - removedCommentDays * 86_400_000).toISOString();
    const rows = this.db.comments.find({ status: "removed", removedAt: { $lt: cutoff } }).all();
    if (rows.length) this.host.tx(() => this.drop(rows));
    return rows.length;
  }

  // ---------- inside ----------

  /** What someone whose comments show at once can say without it waiting. */
  private statusOf(text: string): "waiting" | "shown" {
    return this.settings()?.approve === "first" && !hasAddress(text) ? "shown" : "waiting";
  }

  /** Once, not for each: the next email comes after someone has looked. */
  private tellWaiting(documentId: string): void {
    this.host.tellOwner({
      subject: "A comment is waiting for you",
      text: `Someone wrote a comment on “${this.host.titleOf(documentId)}”. Nobody sees it until you approve it. You won't get an email about the next ones until you've been through those that wait.`,
      path: "/admin/comments",
    });
  }

  /** An answer shows now. Tell whoever wrote what it answers, once, and never about their own. */
  private tellWriter(id: string): void {
    const answer = this.byId(id);
    if (!answer?.tells) return;
    this.db.comments.find({ id }).set({ tells: null });
    const to = this.byId(answer.tells);
    const { title, path } = this.forWriter(answer.documentId);
    if (!to?.memberId || to.memberId === answer.memberId || to.status !== "shown" || !path) return;
    this.host.members().tellAnswered(to.memberId, {
      name: this.nameOn(answer),
      title,
      path: `${path}#comment-${id}`,
    });
  }

  private page(documentId: string): PageRow | null {
    return this.db.documents.find({ id: documentId, deletedAt: { $exists: false } }).first();
  }

  /** A live page that takes comments now. */
  private openPage(documentId: string): { page: PageRow; path: string } {
    const page = this.page(documentId);
    const path = this.host.pathOf(documentId);
    if (
      !page ||
      !path ||
      !page.publishedVersionId ||
      page.audience === "team" ||
      !this.isOn(page.type) ||
      this.isClosed(documentId) ||
      !this.host.members().settings()
    )
      throw stop("this page doesn't take comments any more");
    return { page, path };
  }

  private byId(id: string): Row | null {
    return this.db.comments.find({ id }).first();
  }

  private answered(documentId: string, id: string): Row {
    const row = this.byId(id);
    if (!row || row.documentId !== documentId || row.status !== "shown")
      throw stop("the comment you're answering is gone. Write a new one instead");
    return row;
  }

  /** A comment `p` looks after. The same answer for one that isn't there and one on a page that's gone. */
  private mine(p: Principal, id: string, action: string): Row {
    this.host.allow(p, { can: "anyone", to: action, person: true });
    const row = this.byId(id);
    const page = row && this.page(row.documentId);
    if (!row || !page || !this.host.looksAfter(p))
      throw new ContentFlurryError("CF-DOC001", { what: "comment", id });
    return row;
  }

  private move(
    p: Principal,
    id: string,
    status: "shown" | "removed",
    action: string,
    summary: string,
  ): void {
    const row = this.mine(p, id, action);
    if (row.status === status) return;
    this.host.change(() => {
      this.db.comments
        .find({ id })
        .set({ status, removedAt: status === "removed" ? this.host.now() : null });
      if (status === "shown") this.tellWriter(id);
      this.host.audit(
        p,
        status === "removed" ? "comment.remove" : "comment.approve",
        row.documentId,
        summary,
      );
    });
    this.host.changed([tagOf(row.documentId)]);
  }

  /** Whether a page is still there. It remembers, since many comments are on the same few. */
  private pagesThere(): (documentId: string) => boolean {
    const known = new Map<string, boolean>();
    return (id) => {
      const there = known.get(id) ?? this.page(id) !== null;
      known.set(id, there);
      return there;
    };
  }

  private counts(on?: string): Record<CommentStatus, number> {
    const counts = { waiting: 0, shown: 0, removed: 0 };
    const may = this.pagesThere();
    const rows = this.db.ask<{ documentId: string; status: CommentStatus; n: number }>(
      "SELECT document_id, status, count(*) AS n FROM comments WHERE (?1 IS NULL OR document_id = ?1) GROUP BY document_id, status",
      on ?? null,
    );
    for (const r of rows) if (may(r.documentId)) counts[r.status] += r.n;
    return counts;
  }

  private count(status: CommentStatus): number {
    return this.db.comments.find({ status }).count();
  }

  private forReview(p: Principal, row: Row): CommentForReview {
    const parent = row.parentId ? this.byId(row.parentId) : null;
    return {
      id: row.id,
      name: this.nameOn(row),
      text: row.body,
      at: row.at,
      staff: row.staff,
      role: roleOf(row),
      status: row.status,
      edited: row.editedAt !== null,
      on: {
        id: row.documentId,
        title: this.host.titleOf(row.documentId),
        path: this.host.pathOf(row.documentId),
      },
      to: parent ? { name: this.nameOn(parent), text: parent.body, staff: parent.staff } : null,
      memberId: this.host.seesMembers(p) ? row.memberId : null,
      first:
        row.memberId !== null &&
        !this.db.comments.find({ memberId: row.memberId, status: "shown" }).any(),
    };
  }

  /** A reader's name is what they typed then. The team's follows their account, so changing it there is enough. */
  private nameOn(row: Row): string {
    return row.name || (row.principalId ? this.host.publicName(row.principalId) : "");
  }

  private shown(r: Row): ShownComment {
    return {
      id: r.id,
      name: this.nameOn(r),
      text: r.body,
      at: r.at,
      staff: r.staff,
      role: roleOf(r),
      edited: r.editedAt !== null,
      removed: false,
    };
  }

  /** Delete comments for good. Answers to them stay; a page shows that what they answer is gone. */
  private drop(rows: readonly Row[]): void {
    for (const row of rows) this.db.comments.find({ id: row.id }).remove();
  }

  private pace(memberId: string): void {
    const now = this.ms();
    const recent = (this.wrote.get(memberId) ?? []).filter((t) => now - t < 86_400_000);
    const within = (minutes: number) => recent.filter((t) => now - t < minutes * 60_000).length;
    if (within(10) >= 5)
      throw new ContentFlurryError("CF-COM002", {
        reason: "you've written several comments in a short time",
        wait: "Wait ten minutes, then post it",
      });
    if (recent.length >= 50)
      throw new ContentFlurryError("CF-COM002", {
        reason: "you've written 50 comments today",
        wait: "Post it tomorrow",
      });
    if (this.wrote.size > 10_000) this.wrote.clear();
    this.wrote.set(memberId, [...recent, now]);
  }

  private ms(): number {
    return Date.parse(this.host.now());
  }
}

const roleOf = (r: Row): StaffRole | null => (r.staff ? (r.staffRole ?? "team") : null);
const gone = (id: string, at: string): ShownComment => ({
  id,
  name: "",
  text: "",
  at,
  staff: false,
  role: null,
  edited: false,
  removed: true,
});
