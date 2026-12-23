import type { Principal } from "../access/principal.ts";
import type { Operation } from "../access/role.ts";
import { ContentFlurryError, isContentFlurryError } from "../errors/content-flurry-error.ts";
import { scheduler } from "./broker/helpers.ts";
import type { Doc, DocRow, Schedule } from "./broker/types.ts";
import type { BrokerHost } from "./members.ts";
import { PublishStopped } from "./plugin-jobs.ts";
import { stoppedPerson } from "./staff/checks.ts";
import type { WebhookEvent } from "./webhooks.ts";

/** What scheduled publishing needs from the broker. */
export interface ScheduleHost extends BrokerHost {
  clock(): Date;
  row(id: string): DocRow;
  load(id: string, which: "head" | "published"): Doc;
  view(p: Principal, doc: Doc): Doc;
  /** What one item of a type is called, such as "post". */
  one(type: string): string;
  /** Whether a type is collected through a plugin's form, which has no page of its own. */
  collected(type: string): boolean;
  holds(p: Principal, op: Operation, on: string, doc?: DocRow): boolean;
  rolesOf(id: string): string[];
  /** Refuses when someone else's work waits on this item and they may not take it over. */
  checkWaiting(p: Principal, row: DocRow): void;
  notifyContent(
    event: WebhookEvent,
    row: DocRow,
    path: string | null,
    more?: Record<string, unknown>,
  ): void;
  publish(p: Principal, id: string): Doc;
  /** Tell the owner by email that something went wrong. */
  tellOwner(message: { subject: string; text: string; path: string }): boolean;
}

/** Publishing a draft at a set time, and what's waiting to go live. */
export class Scheduling {
  private readonly host: ScheduleHost;

  constructor(host: ScheduleHost) {
    this.host = host;
  }

  /**
   * Publish the current draft at a later time. Later edits by someone who can publish move the
   * schedule to the new draft; anyone else's edit cancels it (see updateDraft), so nothing
   * unreviewed goes live on a timer. Scheduling needs the same permission as publishing.
   */
  publishAt(p: Principal, id: string, at: Date): Schedule {
    const row = this.host.row(id);
    this.host.allow(p, {
      can: "publish",
      table: row.type,
      to: `publish this ${this.host.one(row.type)}`,
      record: row,
    });
    this.host.checkWaiting(p, row);
    if (!row.draftVersionId) throw new ContentFlurryError("CF-DOC007", { action: "schedule" });
    if (Number.isNaN(at.getTime()) || at.getTime() <= this.host.clock().getTime()) {
      throw new ContentFlurryError("CF-DOC008", {
        when: Number.isNaN(at.getTime()) ? "That" : at.toISOString(),
      });
    }
    const schedule: Schedule = {
      documentId: id,
      versionId: row.draftVersionId,
      publishAt: at.toISOString(),
      createdBy: p.id,
    };
    this.host.change(() => {
      this.host.db.schedules.put({
        documentId: id,
        versionId: schedule.versionId,
        publishAt: schedule.publishAt,
        createdBy: p.id,
        createdAt: this.host.now(),
      });
      this.host.audit(
        p,
        "content.schedule",
        id,
        `Scheduled ${this.host.one(row.type)} to publish at ${schedule.publishAt}`,
      );
      this.host.notifyContent("content.scheduled", row, null, { publishAt: schedule.publishAt });
    });
    return schedule;
  }

  cancel(p: Principal, id: string): void {
    const row = this.host.row(id);
    this.host.allow(p, {
      can: "publish",
      table: row.type,
      to: `publish this ${this.host.one(row.type)}`,
      record: row,
    });
    this.host.change(() => {
      const gone = this.host.db.schedules.find({ documentId: id }).remove();
      if (gone)
        this.host.audit(
          p,
          "content.unschedule",
          id,
          `Cancelled the scheduled publish of this ${this.host.one(row.type)}`,
        );
    });
  }

  /** The scheduled publish of a document, if it has one. */
  of(p: Principal, id: string): Schedule | null {
    const row = this.host.row(id);
    this.host.allow(p, {
      can: "see",
      table: row.type,
      to: `see this ${this.host.one(row.type)}'s drafts`,
      record: row,
    });
    const s = this.host.db.schedules.find({ documentId: id }).first();
    return s
      ? {
          documentId: id,
          versionId: s.versionId,
          publishAt: s.publishAt,
          createdBy: s.createdBy,
        }
      : null;
  }

  /** Whether an agent scheduled this and its roles no longer let it publish, so it waits for a person. */
  private agentLost(id: string, row: DocRow): boolean {
    const agent = this.host.db.principals.find({ id, kind: "agent" }).first();
    if (!agent) return false;
    const p: Principal = {
      id,
      kind: "agent",
      name: agent.name,
      roles: this.host.rolesOf(id),
    };
    return !this.host.holds(p, "publish", row.type, row);
  }

  /**
   * Publish everything that's due. Called by the server on a timer. Returns what happened to each
   * due item; a failure (the draft changed, an address is taken) is audited and dropped, never retried.
   */
  publishDue(): { id: string; published: boolean; reason?: string; error?: unknown }[] {
    const due = this.host.db.schedules
      .find({ publishAt: { $lte: this.host.now() } })
      .oldest("publishAt")
      .all();
    const results: { id: string; published: boolean; reason?: string; error?: unknown }[] = [];
    for (const s of due) {
      this.host.db.schedules.find({ documentId: s.documentId }).remove();
      const row = this.host.db.documents.find({ id: s.documentId }).first();
      const reason =
        !row || row.deletedAt
          ? "it was deleted"
          : row.draftVersionId !== s.versionId
            ? "the draft changed after it was scheduled"
            : // Pausing is how trouble is stopped, so what they set up waits for a person. Access that
              // simply ended was fine when they scheduled it.
              stoppedPerson(this.host, s.createdBy) === "paused"
              ? "the access of whoever scheduled it is paused"
              : this.agentLost(s.createdBy, this.host.row(s.documentId))
                ? "Claude can't publish it any more"
                : null;
      if (reason) {
        this.host.audit(
          scheduler,
          "content.schedule.skip",
          s.documentId,
          `Didn't publish on schedule: ${reason}`,
        );
        results.push({ id: s.documentId, published: false, reason });
        continue;
      }
      try {
        this.host.publish(scheduler, s.documentId);
        results.push({ id: s.documentId, published: true });
      } catch (err) {
        // The Activity page is for everyone who can see it, so an unexpected error stays in the log.
        const known = isContentFlurryError(err);
        const why = known ? err.message : "something went wrong on the server (see its log)";
        this.host.audit(
          scheduler,
          "content.schedule.skip",
          s.documentId,
          `Didn't publish on schedule: ${why}`,
        );
        if (err instanceof PublishStopped)
          this.host.tellOwner({
            subject: `“${err.title}” didn't go live on schedule`,
            text: `${err.message} It's kept as a draft.`,
            path: `/admin/edit/${err.id}`,
          });
        results.push({
          id: s.documentId,
          published: false,
          reason: why,
          ...(known ? {} : { error: err }),
        });
      }
    }
    return results;
  }

  /** Those of these items that go live by themselves later. */
  among(ids: readonly string[]): Set<string> {
    const rows = this.host.db.ask<{ id: string }>(
      "SELECT document_id AS id FROM schedules WHERE document_id IN (SELECT value FROM json_each(?))",
      JSON.stringify(ids),
    );
    return new Set(rows.map(({ id }) => id));
  }

  /** The soonest scheduled publishes `p` can see. */
  upcoming(p: Principal, limit = 5): { doc: Doc; at: string }[] {
    const rows = this.host.db.schedules.oldest("publishAt").limit(100).all();
    const out: { doc: Doc; at: string }[] = [];
    for (const r of rows) {
      const doc = this.host.load(r.documentId, "head");
      if (
        this.host.collected(doc.type) ||
        !this.host.holds(p, "see", doc.type, this.host.row(r.documentId))
      )
        continue;
      out.push({ doc: this.host.view(p, doc), at: r.publishAt });
      if (out.length >= limit) break;
    }
    return out;
  }
}
