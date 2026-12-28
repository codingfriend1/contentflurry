import { createHash, randomUUID } from "node:crypto";
import { isMailAddress } from "@contentflurry/mail";
import type { CheckName } from "../../access/checks.ts";
import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { MemberComments } from "./by-members.ts";
import { hasAddress, plainName, roleOf, stop, tagOf, textOf, tidy } from "./text.ts";
import {
  type CommentForReview,
  type CommentStatus,
  commentNameLength,
  type ImportedComment,
  importedLength,
  type Row,
  removedCommentDays,
} from "./types.ts";

/** Comments, for members and for those who look after them, who approve, remove and answer them. */
export class Comments extends MemberComments {
  // ---------- looking after them ----------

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
    this.host.allow(p, "remove a member's comments");
    const rows = this.db.comments.find({ memberId, status: { $ne: "removed" } }).all();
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
    this.host.changed([...new Set(rows.map((r) => tagOf(r.documentId)))]);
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
    this.host.able(p, "content.import");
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
    this.host.allow(p, "see how many comments have an address");
    return this.db.comments
      .find({ email: address === undefined ? { $exists: true } : address.trim().toLowerCase() })
      .count();
  }

  /**
   * Forget the addresses old comments came with, and keep the comments. For one address, someone asked
   * to be forgotten, so what they wrote goes too. Returns how many comments it was about.
   */
  forgetAddresses(p: Principal, address?: string): number {
    this.host.allow(p, "forget the addresses of old comments");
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
    this.host.allow(p, "see a member's comments");
    return this.db.comments.find({ memberId, status: { $ne: "removed" } }).count();
  }

  /** Stop new comments on one page, or take them again. Those already there stay. */
  setClosed(p: Principal, documentId: string, closed: boolean): void {
    const page = this.page(documentId);
    if (!page) throw new ContentFlurryError("CF-DOC001", { what: "document", id: documentId });
    this.host.allow(p, "choose whether a page takes comments");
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

  /** A comment `p` looks after. The same answer for one that isn't there and one on a page that's gone. */
  private mine(p: Principal, id: string, action: CheckName): Row {
    this.host.allow(p, action);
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
    action: CheckName,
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
    for (const r of (on
      ? this.db.comments.find({ documentId: on })
      : this.db.comments.every()
    ).all())
      if (may(r.documentId)) counts[r.status]++;
    return counts;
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
}
