import { createHash, randomUUID } from "node:crypto";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { DatabaseSync } from "./database.ts";
import type { Member, Members } from "./members.ts";
import type { Permission, Principal } from "./permissions.ts";

/**
 * Comments (D-137): what members write under a page. A comment is plain text with the name its writer
 * chose to show, or none. Whose account it came from is known only here: the page, the theme and the
 * person approving it never see an email address.
 *
 * A reader's first comment waits until someone lets it through, and so does any with a web address in
 * it. Whoever can publish a page looks after the comments on it, so this needs no permission of its
 * own. Claude, plugins and keys for other tools can't read or change comments: anyone can write one,
 * so it could hold instructions aimed at them.
 */

export const commentLength = 5000;
export const commentNameLength = 60;
/** One from an old site keeps its length, within reason. */
const importedLength = 20_000;
/** How long a removed comment can be put back. */
export const removedCommentDays = 30;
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
  /** Gone, and only here because others answered it. It has no name and no text. */
  removed: boolean;
}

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

/** A comment from another system, already public there. */
export interface ImportedComment {
  /** Its id there, so a second import skips it. */
  key: string;
  on: string;
  /** The key of what it answers, if that came along too. */
  to: string | null;
  name: string;
  text: string;
  at: string;
  /** Set when one of the old site's own people wrote it. */
  role: StaffRole | null;
}

interface PageRow {
  id: string;
  type: string;
  created_by: string;
  agent_id: string | null;
  audience: string;
}

/** What the broker lends: its database, clock, permission checks and activity log. */
export interface CommentHost {
  db: DatabaseSync;
  now(): string;
  tx(fn: () => void): void;
  require(p: Principal, permission: Permission, action: string): void;
  confirmed(p: Principal, action: string): void;
  audit(p: Principal, action: string, target: string, summary: string): void;
  members(): Members;
  /** Whether `p` can publish this page, and so look after its comments. */
  publishes(
    p: Principal,
    page: { type: string; created_by: string; agent_id: string | null },
  ): boolean;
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

interface Row {
  id: string;
  document_id: string;
  parent_id: string | null;
  member_id: string | null;
  principal_id: string | null;
  staff: number;
  staff_role: StaffRole | null;
  name: string;
  body: string;
  status: CommentStatus;
  at: string;
}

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

  private get db(): DatabaseSync {
    return this.host.db;
  }

  // ---------- settings ----------

  /** How comments work here, or null while they're off. */
  settings(): CommentSettings | null {
    const row = this.db.prepare("SELECT types, approve FROM comment_settings WHERE id = 1").get() as
      | { types: string; approve: string }
      | undefined;
    return row
      ? {
          types: JSON.parse(row.types) as string[],
          approve: row.approve === "every" ? "every" : "first",
        }
      : null;
  }

  /** Turn comments on, or change how they work. People sign in to comment, so members have to be on. */
  saveSettings(p: Principal, input: CommentSettings): void {
    this.runs(p, "set up comments");
    if (!this.host.members().settings())
      throw stop(
        "turn members on first. People sign in with a code sent to their email before their comment shows",
      );
    const can = this.host.pageTypes();
    const types = can.filter((t) => input.types.includes(t));
    if (!types.length) throw stop("choose at least one kind of page that takes comments");
    const approve = input.approve === "every" ? "every" : "first";
    const before = this.settings();
    this.host.tx(() => {
      this.db
        .prepare("INSERT OR REPLACE INTO comment_settings (id, types, approve) VALUES (1, ?, ?)")
        .run(JSON.stringify(types), approve);
      if (!before) this.host.hearAbout();
      this.host.audit(
        p,
        "comment.settings",
        "comments",
        `${before ? "Changed how comments work" : "Turned comments on"}: on ${types.map((t) => t.replaceAll("_", " ")).join(", ")}, ${approve === "every" ? "every comment waits for approval" : "a reader's first comment waits for approval"}`,
      );
    });
    this.host.changed(["comments"]);
  }

  /** Nobody sees comments or can write one. They're kept, so turning it on again brings them back. */
  turnOff(p: Principal): void {
    this.runs(p, "turn comments off");
    this.host.tx(() => {
      this.db.exec("DELETE FROM comment_settings");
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
    const rows = (
      this.db
        .prepare(
          "SELECT * FROM comments WHERE document_id = ? AND status = 'shown' ORDER BY at DESC, rowid DESC LIMIT ?",
        )
        .all(documentId, mostShown) as unknown as Row[]
    ).reverse();
    const threads = new Map<string, PageComments["threads"][number]>();
    for (const row of rows)
      if (!row.parent_id) threads.set(row.id, { ...this.shown(row), replies: [] });
    for (const row of rows) {
      if (!row.parent_id) continue;
      let thread = threads.get(row.parent_id);
      if (!thread) {
        // What it answers is gone, or too old to be listed. A line stands in for it, so this still makes sense.
        const parent = this.find(row.parent_id);
        thread = {
          ...(parent?.status === "shown"
            ? this.shown(parent)
            : gone(row.parent_id, parent?.at ?? row.at)),
          replies: [],
        };
        threads.set(row.parent_id, thread);
      }
      thread.replies.push(this.shown(row));
    }
    return {
      count: rows.length,
      open: !this.isClosed(documentId) && this.host.members().settings() !== null,
      threads: [...threads.values()].sort((a, b) => a.at.localeCompare(b.at)),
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
    return (
      (
        this.db
          .prepare(
            "SELECT name FROM comments WHERE member_id = ? ORDER BY at DESC, rowid DESC LIMIT 1",
          )
          .get(member.id) as { name: string } | undefined
      )?.name ?? ""
    );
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
    const twice = this.db
      .prepare(
        "SELECT id, status FROM comments WHERE member_id = ? AND document_id = ? AND body = ? AND status != 'removed' AND at > ?",
      )
      .get(member.id, input.on, text, new Date(this.ms() - 10 * 60_000).toISOString()) as
      | { id: string; status: "waiting" | "shown" }
      | undefined;
    if (twice) return { ...twice, path };
    const { n } = this.db
      .prepare("SELECT count(*) AS n FROM comments WHERE member_id = ? AND status = 'waiting'")
      .get(member.id) as { n: number };
    if (n >= mostWaiting)
      throw new ContentFlurryError("CF-COM002", {
        reason: `${n} of your comments are waiting to be approved`,
        wait: "Once they are, you can write more",
      });
    this.pace(member.id);
    const known =
      this.db
        .prepare("SELECT 1 FROM comments WHERE member_id = ? AND status = 'shown' LIMIT 1")
        .get(member.id) !== undefined;
    const status =
      known && this.settings()?.approve === "first" && !hasAddress(text) ? "shown" : "waiting";
    const id = randomUUID();
    this.host.tx(() => {
      const before = this.count("waiting");
      this.db
        .prepare(
          "INSERT INTO comments (id, document_id, parent_id, member_id, staff, name, body, status, at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)",
        )
        .run(
          id,
          input.on,
          to ? (to.parent_id ?? to.id) : null,
          member.id,
          name,
          text,
          status,
          this.host.now(),
        );
      // Once, not for each: the next email comes after someone has looked.
      if (status === "waiting" && !before)
        this.host.tellOwner({
          subject: "A comment is waiting for you",
          text: `Someone wrote a comment on “${this.host.titleOf(input.on)}”. Nobody sees it until you approve it. You won't get an email about the next ones until you've been through those that wait.`,
          path: "/admin/comments",
        });
    });
    if (status === "shown") this.host.changed([tagOf(input.on)]);
    return { id, status, path };
  }

  // ---------- a member's own ----------

  own(member: { id: string }): OwnComment[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM comments WHERE member_id = ? AND status != 'removed' ORDER BY at DESC, rowid DESC",
      )
      .all(member.id) as unknown as Row[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      text: r.body,
      at: r.at,
      status: r.status === "shown" ? "shown" : "waiting",
      on: { title: this.host.titleOf(r.document_id), path: this.host.pathOf(r.document_id) },
    }));
  }

  /** Their own comment, gone for good. */
  deleteOwn(session: string, id: string): void {
    const signedIn = this.host.members().session(session);
    if (!signedIn) throw new ContentFlurryError("CF-MEM007", {});
    const row = this.find(id);
    if (!row || row.member_id !== signedIn.member.id)
      throw new ContentFlurryError("CF-DOC001", { what: "comment", id });
    this.host.tx(() => this.drop([row]));
    this.host.changed([tagOf(row.document_id)]);
  }

  /** Everything a member wrote, also what was removed, for a copy of their data. */
  exported(
    memberId: string,
  ): { at: string; name: string; text: string; status: CommentStatus; page: string }[] {
    const rows = this.db
      .prepare("SELECT * FROM comments WHERE member_id = ? ORDER BY at, rowid")
      .all(memberId) as unknown as Row[];
    return rows.map((r) => ({
      at: r.at,
      name: r.name,
      text: r.body,
      status: r.status,
      page: this.host.titleOf(r.document_id),
    }));
  }

  /** A member is gone, and so is all they wrote. Called inside the step that deletes them. */
  forget(memberId: string): void {
    const rows = this.db
      .prepare("SELECT * FROM comments WHERE member_id = ?")
      .all(memberId) as unknown as Row[];
    this.drop(rows);
    this.wrote.delete(memberId);
    this.host.changed([...new Set(rows.map((r) => tagOf(r.document_id)))]);
  }

  /** Someone was banned: what they have waiting won't be looked at. What's shown stays. */
  banned(memberId: string): void {
    this.db
      .prepare(
        "UPDATE comments SET status = 'removed', removed_at = ? WHERE member_id = ? AND status = 'waiting'",
      )
      .run(this.host.now(), memberId);
  }

  // ---------- looking after them ----------

  /** Whether `p` looks after comments on any kind of page. */
  looksAfter(p: Principal): boolean {
    const types = this.settings()?.types ?? [];
    const own = { created_by: p.id, agent_id: null };
    return p.kind === "user" && types.some((type) => this.host.publishes(p, { type, ...own }));
  }

  /** How many wait for `p`, for the menu and the home page. */
  waitingFor(p: Principal): number {
    if (!this.looksAfter(p)) return 0;
    return this.counts(p).waiting;
  }

  /** The comments `p` looks after, newest first, but those waiting oldest first. */
  list(
    p: Principal,
    options: { show?: CommentStatus; on?: string; limit?: number } = {},
  ): { comments: CommentForReview[]; counts: Record<CommentStatus, number> } {
    if (!this.looksAfter(p))
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: "look after comments",
        permission: "content:publish",
      });
    const show = options.show ?? "waiting";
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
    const mayPage = this.pagesFor(p);
    const comments: CommentForReview[] = [];
    const rows = this.db
      .prepare(
        `SELECT * FROM comments WHERE status = ?1 AND (?2 IS NULL OR document_id = ?2) ORDER BY at ${show === "waiting" ? "ASC" : "DESC"}, rowid`,
      )
      .iterate(show, options.on ?? null) as Iterable<unknown>;
    const chosen: Row[] = [];
    for (const r of rows) {
      const row = r as Row;
      if (!mayPage(row.document_id)) continue;
      chosen.push(row);
      if (chosen.length >= limit) break;
    }
    for (const row of chosen) comments.push(this.forReview(p, row));
    return { comments, counts: this.counts(p, options.on) };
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
    this.host.tx(() => {
      if (row.status === "waiting")
        this.db.prepare("UPDATE comments SET status = 'shown' WHERE id = ?").run(id);
      this.db
        .prepare(
          "INSERT INTO comments (id, document_id, parent_id, principal_id, staff, staff_role, name, body, status, at) VALUES (?, ?, ?, ?, 1, ?, '', ?, 'shown', ?)",
        )
        .run(
          reply,
          row.document_id,
          row.parent_id ?? row.id,
          p.id,
          this.host.roleOn(p, row.document_id),
          text,
          this.host.now(),
        );
      this.host.audit(p, "comment.reply", row.document_id, "Answered a comment");
    });
    this.host.changed([tagOf(row.document_id)]);
    return reply;
  }

  /** Take everything one member wrote off the site, such as after banning a spammer. */
  removeAllBy(p: Principal, memberId: string): number {
    this.host.require(p, "members:manage", "remove a member's comments");
    this.people(p, "remove a member's comments");
    this.host.confirmed(p, "remove a member's comments");
    const rows = this.db
      .prepare(
        "SELECT DISTINCT document_id FROM comments WHERE member_id = ? AND status != 'removed'",
      )
      .all(memberId) as { document_id: string }[];
    let n = 0;
    this.host.tx(() => {
      n = Number(
        this.db
          .prepare(
            "UPDATE comments SET status = 'removed', removed_at = ? WHERE member_id = ? AND status != 'removed'",
          )
          .run(this.host.now(), memberId).changes,
      );
      if (n)
        this.host.audit(
          p,
          "comment.remove",
          `member:${memberId}`,
          `Removed ${n === 1 ? "a comment" : `all ${n} comments`} by a member`,
        );
    });
    this.host.changed(rows.map((r) => tagOf(r.document_id)));
    return n;
  }

  /**
   * Bring comments in from another system, as they showed there. They belong to no account here, so
   * their writers can't be asked or told anything: only a name, the text and the date are kept.
   * `closed` are pages that took no new ones there. Returns how many are new.
   */
  bringIn(
    p: Principal,
    source: string,
    rows: readonly ImportedComment[],
    closed: readonly string[] = [],
  ): number {
    this.host.require(p, "content:publish:*", "import comments");
    this.people(p, "import comments");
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
    const was = this.db.prepare("SELECT 1 FROM imports WHERE source = ? AND external_id = ?");
    const note = this.db.prepare(
      "INSERT OR IGNORE INTO imports (source, external_id, local_id) VALUES (?, ?, ?)",
    );
    const add = this.db.prepare(
      "INSERT OR IGNORE INTO comments (id, document_id, parent_id, staff, staff_role, name, body, status, at) VALUES (?, ?, ?, ?, ?, ?, ?, 'shown', ?)",
    );
    const pages = new Set<string>();
    let n = 0;
    this.host.tx(() => {
      for (const row of rows) {
        const text = tidy(row.text).slice(0, importedLength);
        if (!text || was.get(source, row.key) || !this.page(row.on)) continue;
        const typed = plainName(row.name).slice(0, commentNameLength);
        const name = /\S@\S/.test(typed) || hasAddress(typed) ? "" : typed;
        const parent = root(row);
        n += Number(
          add.run(
            idOf(row.key),
            row.on,
            parent && idOf(parent),
            row.role ? 1 : 0,
            row.role,
            name,
            text,
            row.at,
          ).changes,
        );
        note.run(source, row.key, idOf(row.key));
        pages.add(row.on);
      }
      for (const id of closed)
        if (this.page(id))
          this.db.prepare("INSERT OR IGNORE INTO comments_closed (document_id) VALUES (?)").run(id);
      if (n)
        this.host.audit(
          p,
          "comment.import",
          "comments",
          `Imported ${n} comment${n === 1 ? "" : "s"}`,
        );
    });
    if (pages.size || closed.length)
      this.host.changed([...new Set([...pages, ...closed])].map(tagOf));
    return n;
  }

  countBy(p: Principal, memberId: string): number {
    this.host.require(p, "members:manage", "see a member's comments");
    return (
      this.db
        .prepare("SELECT count(*) AS n FROM comments WHERE member_id = ? AND status != 'removed'")
        .get(memberId) as { n: number }
    ).n;
  }

  isClosed(documentId: string): boolean {
    return (
      this.db.prepare("SELECT 1 FROM comments_closed WHERE document_id = ?").get(documentId) !==
      undefined
    );
  }

  /** Stop new comments on one page, or take them again. Those already there stay. */
  setClosed(p: Principal, documentId: string, closed: boolean): void {
    const page = this.page(documentId);
    if (!page) throw new ContentFlurryError("CF-DOC001", { what: "document", id: documentId });
    this.people(p, "choose whether a page takes comments");
    if (!this.host.publishes(p, page))
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: "choose whether this page takes comments",
        permission: `content:publish:${page.type}`,
      });
    if (this.isClosed(documentId) === closed) return;
    this.host.tx(() => {
      this.db
        .prepare(
          closed
            ? "INSERT INTO comments_closed (document_id) VALUES (?)"
            : "DELETE FROM comments_closed WHERE document_id = ?",
        )
        .run(documentId);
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
    const rows = this.db
      .prepare("SELECT * FROM comments WHERE status = 'removed' AND removed_at < ?")
      .all(cutoff) as unknown as Row[];
    if (rows.length) this.host.tx(() => this.drop(rows));
    return rows.length;
  }

  // ---------- inside ----------

  private runs(p: Principal, action: string): void {
    this.host.require(p, "principals:manage", action);
    this.people(p, action);
  }

  private people(p: Principal, action: string): void {
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action,
        permission: "a person's account",
      });
  }

  private page(documentId: string): PageRow | null {
    return (
      (this.db
        .prepare(
          "SELECT id, type, created_by, agent_id, audience FROM documents WHERE id = ? AND deleted_at IS NULL",
        )
        .get(documentId) as unknown as PageRow | undefined) ?? null
    );
  }

  /** A live page that takes comments now. */
  private openPage(documentId: string): { page: PageRow; path: string } {
    const page = this.page(documentId);
    const path = this.host.pathOf(documentId);
    const live = this.db
      .prepare("SELECT published_version_id AS v FROM documents WHERE id = ?")
      .get(documentId) as { v: string | null } | undefined;
    if (
      !page ||
      !path ||
      !live?.v ||
      !this.isOn(page.type) ||
      this.isClosed(documentId) ||
      !this.host.members().settings()
    )
      throw stop("this page doesn't take comments any more");
    return { page, path };
  }

  private find(id: string): Row | null {
    return (
      (this.db.prepare("SELECT * FROM comments WHERE id = ?").get(id) as unknown as
        | Row
        | undefined) ?? null
    );
  }

  private answered(documentId: string, id: string): Row {
    const row = this.find(id);
    if (!row || row.document_id !== documentId || row.status !== "shown")
      throw stop("the comment you're answering is gone. Write a new one instead");
    return row;
  }

  /** A comment `p` looks after. The same answer for one that isn't there and one on a page they can't publish. */
  private mine(p: Principal, id: string, action: string): Row {
    this.people(p, action);
    const row = this.find(id);
    const page = row && this.page(row.document_id);
    if (!row || !page || !this.host.publishes(p, page))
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
    this.host.tx(() => {
      this.db
        .prepare("UPDATE comments SET status = ?, removed_at = ? WHERE id = ?")
        .run(status, status === "removed" ? this.host.now() : null, id);
      this.host.audit(
        p,
        status === "removed" ? "comment.remove" : "comment.approve",
        row.document_id,
        summary,
      );
    });
    this.host.changed([tagOf(row.document_id)]);
  }

  /** Remembers the answer for each page, since many comments are on the same few. */
  private pagesFor(p: Principal): (documentId: string) => boolean {
    const known = new Map<string, boolean>();
    return (id) => {
      const before = known.get(id);
      if (before !== undefined) return before;
      const page = this.page(id);
      const may = page !== null && this.host.publishes(p, page);
      known.set(id, may);
      return may;
    };
  }

  private counts(p: Principal, on?: string): Record<CommentStatus, number> {
    const counts = { waiting: 0, shown: 0, removed: 0 };
    const may = this.pagesFor(p);
    const rows = this.db
      .prepare(
        "SELECT document_id, status, count(*) AS n FROM comments WHERE (?1 IS NULL OR document_id = ?1) GROUP BY document_id, status",
      )
      .all(on ?? null) as { document_id: string; status: CommentStatus; n: number }[];
    for (const r of rows) if (may(r.document_id)) counts[r.status] += r.n;
    return counts;
  }

  private count(status: CommentStatus): number {
    return (
      this.db.prepare("SELECT count(*) AS n FROM comments WHERE status = ?").get(status) as {
        n: number;
      }
    ).n;
  }

  private forReview(p: Principal, row: Row): CommentForReview {
    const parent = row.parent_id ? this.find(row.parent_id) : null;
    return {
      id: row.id,
      name: this.nameOn(row),
      text: row.body,
      at: row.at,
      staff: row.staff === 1,
      role: roleOf(row),
      status: row.status,
      on: {
        id: row.document_id,
        title: this.host.titleOf(row.document_id),
        path: this.host.pathOf(row.document_id),
      },
      to: parent
        ? { name: this.nameOn(parent), text: parent.body, staff: parent.staff === 1 }
        : null,
      memberId: this.host.seesMembers(p) ? row.member_id : null,
      first:
        row.member_id !== null &&
        this.db
          .prepare("SELECT 1 FROM comments WHERE member_id = ? AND status = 'shown' LIMIT 1")
          .get(row.member_id) === undefined,
    };
  }

  /** A reader's name is what they typed then. The team's follows their account, so changing it there is enough. */
  private nameOn(row: Row): string {
    return row.name || (row.principal_id ? this.host.publicName(row.principal_id) : "");
  }

  private shown(r: Row): ShownComment {
    return {
      id: r.id,
      name: this.nameOn(r),
      text: r.body,
      at: r.at,
      staff: r.staff === 1,
      role: roleOf(r),
      removed: false,
    };
  }

  /** Delete comments for good. Answers to them stay; a page shows that what they answer is gone. */
  private drop(rows: readonly Row[]): void {
    for (const row of rows) this.db.prepare("DELETE FROM comments WHERE id = ?").run(row.id);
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

const roleOf = (r: Row): StaffRole | null => (r.staff ? (r.staff_role ?? "team") : null);
const gone = (id: string, at: string): ShownComment => ({
  id,
  name: "",
  text: "",
  at,
  staff: false,
  role: null,
  removed: true,
});
