import { randomUUID } from "node:crypto";
import type { Principal } from "../../access/principal.ts";
import { part } from "../../collections/settings.ts";
import { typeName } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { testsOf } from "../../query/asked.ts";
import type { Database } from "../database.ts";
import type { Member } from "../members/types.ts";
import { gone, hasAddress, nameOf, roleOf, stop, tagOf, textOf } from "./text.ts";
import {
  type AskedComments,
  type CommentHost,
  type CommentItem,
  type CommentSettings,
  type CommentStatus,
  columnOf,
  mostShown,
  mostWaiting,
  type OwnComment,
  type PageComments,
  type PageRow,
  type Row,
  type ShownComment,
} from "./types.ts";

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

/** What members do with comments: reading them under a page, writing, and changing their own. */
export class MemberComments {
  protected readonly host: CommentHost;

  /** When each member last wrote, in memory only. */
  private readonly wrote = new Map<string, number[]>();

  constructor(host: CommentHost) {
    this.host = host;
  }

  protected get db(): Database {
    return this.host.db;
  }

  // ---------- settings ----------

  /** How comments work here, or null while they're off. */
  settings(): CommentSettings | null {
    return part(this.db, "comments").get();
  }

  /** Turn comments on, or change how they work. People sign in to comment, so members have to be on. */
  saveSettings(p: Principal, input: CommentSettings): void {
    const comments = part(this.host.asPerson(p).content.settings, "comments");
    comments.checkChange();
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
      comments.save({ types, approve });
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
    const comments = part(this.host.asPerson(p).content.settings, "comments");
    this.host.change(() => {
      comments.remove();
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
      const tests = typeof value === "object" ? testsOf(value, name, "comments") : [["$eq", value]];
      // All of a comment that can be asked about is text.
      const wrong = tests.find(
        ([test, than]) => test !== "$exists" && ![than].flat().every((v) => typeof v === "string"),
      );
      if (wrong)
        throw new ContentFlurryError("CF-QRY005", {
          test: String(wrong[0]),
          field: name,
          type: "comments",
        });
      wanted[columnOf[name as keyof typeof columnOf]] =
        typeof value === "object" ? Object.fromEntries(tests) : value;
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

  protected mustLookAfter(p: Principal): void {
    if (!this.looksAfter(p))
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: "look after comments",
        permission: "write comments",
      });
  }

  isClosed(documentId: string): boolean {
    return this.db.commentsClosed.find({ documentId }).any();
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
  protected tellWriter(id: string): void {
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

  protected page(documentId: string): PageRow | null {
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

  protected byId(id: string): Row | null {
    return this.db.comments.find({ id }).first();
  }

  private answered(documentId: string, id: string): Row {
    const row = this.byId(id);
    if (!row || row.documentId !== documentId || row.status !== "shown")
      throw stop("the comment you're answering is gone. Write a new one instead");
    return row;
  }

  private count(status: CommentStatus): number {
    return this.db.comments.find({ status }).count();
  }

  /** A reader's name is what they typed then. The team's follows their account, so changing it there is enough. */
  protected nameOn(row: Row): string {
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
  protected drop(rows: readonly Row[]): void {
    if (rows.length) this.db.comments.find({ id: { $in: rows.map((row) => row.id) } }).remove();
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

  protected ms(): number {
    return Date.parse(this.host.now());
  }
}
