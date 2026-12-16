import { routeParams, type TypeDef } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import { htmlBlocksIn } from "../../content/html-blocks.ts";
import { ContentFlurryError, isContentFlurryError } from "../../errors/content-flurry-error.ts";
import { purgeDocuments } from "../erase.ts";
import { oneLine } from "../mail.ts";
import { PublishStopped, saidBy } from "../plugin-jobs.ts";
import { dateField, originOf, sameData, scheduler, uuidv7 } from "./helpers.ts";
import { Rules } from "./rules.ts";
import type { Audience, Data, Doc, DocRow, Schedule } from "./types.ts";

/**
 * The only path to data (invariant 1). Every method takes the calling principal and
 * checks permissions here, never in callers (invariant 2).
 */
/** The message on versions the admin saves on its own while someone writes. */
export const autosaveMessage = "Autosaved";

function slugOf(def: TypeDef, data: Data): string | null {
  return def.fields.slug && typeof data.slug === "string" ? data.slug : null;
}

function buildPath(pattern: string, data: Data): string {
  let path = pattern;
  for (const param of routeParams(pattern)) {
    path = path.replace(`:${param}`, encodeURIComponent(String(data[param] ?? "")));
  }
  return path;
}

/** Writing content: drafts, versions, publishing now or later, who can open it, and the trash. */
export abstract class Documents extends Rules {
  createDraft(
    p: Principal,
    type: string,
    data: Data,
    options: { locale?: string; message?: string } = {},
  ): Doc {
    const def = this.typeDef(type);
    // Which of them it fits is checked below, once it's known what's in it.
    if (!this.may(p, "write", type)) this.require(p, "write", type, `create ${type} drafts`);
    const clean = this.validate(type, data, "draft");
    this.checkCreate(p, type, clean);
    this.checkHtml(p, {}, clean);
    const now = this.now();
    const id = uuidv7();
    const versionId = uuidv7();
    const locale = options.locale ?? this.defaultLocale;
    const origin = originOf(p);
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO documents (id, type, locale, status, slug, draft_version_id, created_by, agent_id, created_at, updated_at)
           VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          type,
          locale,
          slugOf(def, clean),
          versionId,
          origin.created_by,
          origin.agent_id ?? null,
          now,
          now,
        );
      this.insertVersion(versionId, id, clean, p, now, options.message ?? null, null);
      this.audit(p, "content.create", id, `Created ${type} draft`);
      if (this.collectedTypes.has(type)) {
        if (p.kind === "plugin") this.notify("form.received", { id, type });
      } else if (this.leavesForReview(p, type, origin)) {
        this.notify("review.waiting", { id, type });
        this.tellOfReview(id, type, clean);
      }
    });
    return this.view(p, this.load(id, "head"));
  }

  /** Patch fields. Creates a draft of a published document if there isn't one. */
  updateDraft(
    p: Principal,
    id: string,
    patch: Data,
    options: {
      baseVersionId: string;
      message?: string;
      /**
       * An autosave while someone is writing. It updates their own autosaved draft version in
       * place when that version is under 30 minutes old and nothing is scheduled, so history gets
       * one version per writing session instead of one per pause.
       */
      autosave?: boolean;
    },
  ): Doc {
    const row = this.row(id);
    this.require(p, "write", row.type, `edit this ${row.type}`, row);
    const head = row.draft_version_id ?? row.published_version_id;
    if (head !== options.baseVersionId) {
      throw new ContentFlurryError("CF-DOC003", {
        type: row.type,
        base: options.baseVersionId,
        latest: String(head),
      });
    }
    // An old document can still be edited when its type has lost a field since; anything unknown in
    // the patch still fails. What was in that field stays if the site's owner took it out, because
    // it may be a mistake (D-135). From a type that comes with ContentFlurry or a plugin, it goes.
    const fields = this.types[row.type]?.fields ?? {};
    const saved = head ? this.versionData(head) : {};
    const current = this.known(row.type, saved);
    const left = this.ownTypes.includes(row.type)
      ? Object.entries(saved).filter(([k]) => !Object.hasOwn(fields, k))
      : [];
    const clean = {
      ...this.validate(row.type, { ...current, ...patch }, "draft"),
      ...Object.fromEntries(left),
    };
    this.checkEdit(p, row, current, clean, Object.keys(patch));
    this.checkHtml(p, current, clean);
    const now = this.now();
    // Edited back to exactly what's live: drop the draft, so the page shows as published again.
    // (The earlier draft stays in the version history.)
    if (
      row.published_version_id &&
      head !== row.published_version_id &&
      !this.db.prepare("SELECT 1 FROM schedules WHERE document_id = ?").get(id) &&
      sameData(clean, this.versionData(row.published_version_id), fields)
    ) {
      this.tx(() => {
        this.db
          .prepare(
            "UPDATE documents SET draft_version_id = NULL, status = 'published', updated_at = ? WHERE id = ?",
          )
          .run(now, id);
        this.audit(p, "content.update", id, `Edited ${row.type} back to the live version`);
      });
      return this.view(p, this.load(id, "head"));
    }
    // Nothing changed: keep the document as it is, so an autosave of the same text doesn't make a
    // published page look edited.
    if (head && sameData(clean, this.versionData(head), fields))
      return this.view(p, this.load(id, "head"));
    if (
      options.autosave &&
      head &&
      head === row.draft_version_id &&
      head !== row.published_version_id
    ) {
      const prev = this.db
        .prepare("SELECT created_by, created_at, message FROM versions WHERE id = ?")
        .get(head) as { created_by: string; created_at: string; message: string | null };
      const scheduled = this.db.prepare("SELECT 1 FROM schedules WHERE document_id = ?").get(id);
      const fresh = Date.parse(now) - Date.parse(prev.created_at) < 30 * 60_000;
      if (prev.created_by === p.id && prev.message === autosaveMessage && fresh && !scheduled) {
        this.tx(() => {
          this.db
            .prepare("UPDATE versions SET data = ? WHERE id = ?")
            .run(JSON.stringify(clean), head);
          this.db.prepare("DELETE FROM refs WHERE from_version_id = ?").run(head);
          this.insertRefs(id, head, clean);
          this.db
            .prepare("UPDATE documents SET slug = ?, updated_at = ? WHERE id = ?")
            .run(slugOf(this.typeDef(row.type), clean), now, id);
        });
        return this.view(p, this.load(id, "head"));
      }
    }
    const versionId = uuidv7();
    this.tx(() => {
      this.insertVersion(
        versionId,
        id,
        clean,
        p,
        now,
        options.autosave ? autosaveMessage : (options.message ?? null),
        head,
      );
      this.db
        .prepare(
          "UPDATE documents SET draft_version_id = ?, status = ?, slug = ?, updated_at = ? WHERE id = ?",
        )
        .run(
          versionId,
          row.published_version_id ? "published_with_changes" : "draft",
          slugOf(this.typeDef(row.type), clean),
          now,
          id,
        );
      this.audit(p, "content.update", id, `Saved ${row.type} draft`);
      // A scheduled publish follows edits by someone who could publish them anyway; anyone else's
      // edit (an agent's, by default) cancels it, so nothing goes live that wasn't approved.
      const scheduled = this.db.prepare("SELECT 1 FROM schedules WHERE document_id = ?").get(id);
      if (scheduled) {
        // Nor may it go live on an unconfirmed edit, when publishing asks for a passkey.
        const unconfirmed =
          this.confirmChanges && p.confirmed === false && this.isSensitive("publish", row.type);
        if (this.holds(p, "publish", row.type, row) && !unconfirmed) {
          this.db
            .prepare("UPDATE schedules SET version_id = ? WHERE document_id = ?")
            .run(versionId, id);
        } else {
          this.db.prepare("DELETE FROM schedules WHERE document_id = ?").run(id);
          this.audit(
            p,
            "content.unschedule",
            id,
            `Scheduled publish cancelled: ${p.name} changed the draft`,
            "Scheduled publish cancelled: the draft was changed",
          );
        }
      }
      // Once when it starts waiting, not again for every save while it does.
      if (
        !this.collectedTypes.has(row.type) &&
        this.leavesForReview(p, row.type, row) &&
        !this.db.prepare("SELECT 1 FROM schedules WHERE document_id = ?").get(id) &&
        (scheduled || !row.draft_version_id || !this.wroteForReview(row.draft_version_id, row))
      ) {
        this.notify("review.waiting", { id, type: row.type });
        this.tellOfReview(id, row.type, clean);
      }
    });
    return this.view(p, this.load(id, "head"));
  }

  /**
   * The site's own rules stop it (D-112). A plugin can only warn (D-113): with `heed`, a warning is
   * thrown first, so a person can read it and decide. Otherwise it's published and the warning noted.
   */
  publish(p: Principal, id: string, options: { heed?: boolean } = {}): Doc {
    const row = this.row(id);
    this.require(p, "publish", row.type, `publish this ${row.type}`, row);
    this.checkWaiting(p, row);
    if (!row.draft_version_id) {
      throw new ContentFlurryError("CF-DOC007", { action: "publish" });
    }
    const def = this.typeDef(row.type);
    const data = this.validate(
      row.type,
      this.known(row.type, this.versionData(row.draft_version_id)),
      "full",
    );
    const now = this.now();
    const dated =
      def.fields[dateField]?.kind === "datetime" && !data[dateField]
        ? this.firstLive(row, now)
        : null;
    if (dated) data[dateField] = dated;
    const path = def.route ? buildPath(def.route, data) : null;
    const said = this.askPlugins(row, data, path);
    const warnings = said.filter((s) => s.reasons.length);
    const title = oneLine(String(data[this.titleOf(row.type)] ?? ""), 80) || "Untitled";
    const unmet = this.unmetIn(row.type, data);
    if (unmet.length || (warnings.length && options.heed))
      throw new PublishStopped(id, title, warnings, unmet);
    this.tx(() => {
      if (dated)
        this.db
          .prepare(`UPDATE versions SET data = json_set(data, '$.${dateField}', ?) WHERE id = ?`)
          .run(dated, row.draft_version_id);
      for (const { plugin, failed } of said)
        if (failed)
          this.checkFailed(
            plugin,
            `Its check of “${title}” didn't work, so that was published without it: ${failed}`,
          );
      if (path) {
        const taken = this.db
          .prepare("SELECT document_id FROM routes WHERE path = ? AND locale = ?")
          .get(path, row.locale) as { document_id: string } | undefined;
        if (taken && taken.document_id !== id) throw new ContentFlurryError("CF-DOC004", { path });
        const old = this.db.prepare("SELECT path FROM routes WHERE document_id = ?").get(id) as
          | { path: string }
          | undefined;
        this.db.prepare("DELETE FROM routes WHERE document_id = ?").run(id);
        this.db
          .prepare("INSERT INTO routes (path, locale, document_id) VALUES (?, ?, ?)")
          .run(path, row.locale, id);
        // A path that becomes live again must not keep redirecting away.
        this.db
          .prepare("DELETE FROM redirects WHERE from_path = ? AND locale = ?")
          .run(path, row.locale);
        if (old && old.path !== path) {
          this.db
            .prepare(
              `INSERT INTO redirects (from_path, locale, to_path, status, source) VALUES (?, ?, ?, 301, 'auto')
               ON CONFLICT (from_path, locale) DO UPDATE SET to_path = excluded.to_path`,
            )
            .run(old.path, row.locale, path);
          // Earlier redirects pointing at the old path now point at the new one, so there are no chains.
          this.db
            .prepare("UPDATE redirects SET to_path = ? WHERE to_path = ? AND locale = ?")
            .run(path, old.path, row.locale);
        }
      }
      this.db
        .prepare(
          `UPDATE documents SET published_version_id = draft_version_id, draft_version_id = NULL,
           status = 'published', updated_at = ? WHERE id = ?`,
        )
        .run(now, id);
      this.audit(
        p,
        "content.publish",
        id,
        `Published ${row.type}${path ? ` at ${path}` : ""}${warnings.length ? `. ${saidBy(warnings)}` : ""}`,
      );
      if (warnings.length && p.id === scheduler.id)
        this.warnedOnSchedule(id, title, saidBy(warnings));
      this.notifyContent(
        row.published_version_id ? "content.updated" : "content.published",
        row,
        path,
      );
    });
    this.emit(row.type, id);
    return this.view(p, this.load(id, "published"));
  }

  /** When something went live: now the first time, and after that the date it had, if it was cleared. */
  private firstLive(row: DocRow, now: string): string {
    if (!row.published_version_id) return now;
    const had = this.versionData(row.published_version_id)[dateField];
    return typeof had === "string" && had ? had : row.created_at;
  }

  /**
   * Publish the current draft at a later time. Later edits by someone who can publish move the
   * schedule to the new draft; anyone else's edit cancels it (see updateDraft), so nothing
   * unreviewed goes live on a timer. Scheduling needs the same permission as publishing.
   */
  schedulePublish(p: Principal, id: string, at: Date): Schedule {
    const row = this.row(id);
    this.require(p, "publish", row.type, `publish this ${row.type}`, row);
    this.checkWaiting(p, row);
    if (!row.draft_version_id) throw new ContentFlurryError("CF-DOC007", { action: "schedule" });
    if (Number.isNaN(at.getTime()) || at.getTime() <= this.clock().getTime()) {
      throw new ContentFlurryError("CF-DOC008", {
        when: Number.isNaN(at.getTime()) ? "That" : at.toISOString(),
      });
    }
    const schedule: Schedule = {
      documentId: id,
      versionId: row.draft_version_id,
      publishAt: at.toISOString(),
      createdBy: p.id,
    };
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO schedules (document_id, version_id, publish_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (document_id) DO UPDATE SET version_id = excluded.version_id,
           publish_at = excluded.publish_at, created_by = excluded.created_by, created_at = excluded.created_at`,
        )
        .run(id, schedule.versionId, schedule.publishAt, p.id, this.now());
      this.audit(
        p,
        "content.schedule",
        id,
        `Scheduled ${row.type} to publish at ${schedule.publishAt}`,
      );
      this.notifyContent("content.scheduled", row, null, { publishAt: schedule.publishAt });
    });
    return schedule;
  }

  cancelSchedule(p: Principal, id: string): void {
    const row = this.row(id);
    this.require(p, "publish", row.type, `publish this ${row.type}`, row);
    this.tx(() => {
      const gone = this.db.prepare("DELETE FROM schedules WHERE document_id = ?").run(id);
      if (gone.changes)
        this.audit(
          p,
          "content.unschedule",
          id,
          `Cancelled the scheduled publish of this ${row.type}`,
        );
    });
  }

  /** The scheduled publish of a document, if it has one. */
  scheduleOf(p: Principal, id: string): Schedule | null {
    const row = this.row(id);
    this.require(p, "see", row.type, `see this ${row.type}'s drafts`, row);
    const s = this.db
      .prepare("SELECT version_id, publish_at, created_by FROM schedules WHERE document_id = ?")
      .get(id) as { version_id: string; publish_at: string; created_by: string } | undefined;
    return s
      ? {
          documentId: id,
          versionId: s.version_id,
          publishAt: s.publish_at,
          createdBy: s.created_by,
        }
      : null;
  }

  /** Whether an agent scheduled this and its roles no longer let it publish, so it waits for a person. */
  private agentLost(id: string, row: DocRow): boolean {
    const agent = this.db
      .prepare("SELECT name FROM principals WHERE id = ? AND kind = 'agent'")
      .get(id) as { name: string } | undefined;
    if (!agent) return false;
    const p: Principal = { id, kind: "agent", name: agent.name, roles: this.rolesOf(id) };
    return !this.holds(p, "publish", row.type, row);
  }

  /**
   * Publish everything that's due. Called by the server on a timer. Returns what happened to each
   * due item; a failure (the draft changed, an address is taken) is audited and dropped, never retried.
   */
  publishDue(): { id: string; published: boolean; reason?: string; error?: unknown }[] {
    const due = this.db
      .prepare(
        "SELECT document_id, version_id, created_by FROM schedules WHERE publish_at <= ? ORDER BY publish_at",
      )
      .all(this.now()) as { document_id: string; version_id: string; created_by: string }[];
    const results: { id: string; published: boolean; reason?: string; error?: unknown }[] = [];
    for (const s of due) {
      this.db.prepare("DELETE FROM schedules WHERE document_id = ?").run(s.document_id);
      const row = this.db
        .prepare("SELECT draft_version_id, deleted_at FROM documents WHERE id = ?")
        .get(s.document_id) as
        | { draft_version_id: string | null; deleted_at: string | null }
        | undefined;
      const reason =
        !row || row.deleted_at
          ? "it was deleted"
          : row.draft_version_id !== s.version_id
            ? "the draft changed after it was scheduled"
            : // Pausing is how trouble is stopped, so what they set up waits for a person. Access that
              // simply ended was fine when they scheduled it.
              this.stoppedPerson(s.created_by) === "paused"
              ? "the access of whoever scheduled it is paused"
              : this.agentLost(s.created_by, this.row(s.document_id))
                ? "Claude can't publish it any more"
                : null;
      if (reason) {
        this.audit(
          scheduler,
          "content.schedule.skip",
          s.document_id,
          `Didn't publish on schedule: ${reason}`,
        );
        results.push({ id: s.document_id, published: false, reason });
        continue;
      }
      try {
        this.publish(scheduler, s.document_id);
        results.push({ id: s.document_id, published: true });
      } catch (err) {
        // The Activity page is for everyone who can see it, so an unexpected error stays in the log.
        const known = isContentFlurryError(err);
        const why = known ? err.message : "something went wrong on the server (see its log)";
        this.audit(
          scheduler,
          "content.schedule.skip",
          s.document_id,
          `Didn't publish on schedule: ${why}`,
        );
        if (err instanceof PublishStopped)
          this.tellOwner("problem", {
            subject: `“${err.title}” didn't go live on schedule`,
            text: `${err.message} It's kept as a draft.`,
            path: `/admin/edit/${err.id}`,
          });
        results.push({
          id: s.document_id,
          published: false,
          reason: why,
          ...(known ? {} : { error: err }),
        });
      }
    }
    return results;
  }

  /**
   * Choose who can open a page: everyone, or only members. It counts at once, and isn't part of a
   * version, so neither an old version nor a waiting draft can change it. Only people decide this:
   * an agent, a key or a plugin could otherwise put a private page in front of everyone.
   */
  setAudience(p: Principal, id: string, audience: Audience): Doc {
    const row = this.row(id);
    const live = row.published_version_id !== null;
    this.require(
      p,
      live ? "publish" : "write",
      row.type,
      `choose who can open this ${row.type}`,
      row,
    );
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-MEM009", {
        reason: "only people can choose who can open a page",
      });
    if (!this.typeDef(row.type).route)
      throw new ContentFlurryError("CF-MEM009", {
        reason: `a ${row.type} has no page of its own to open`,
      });
    if (row.audience === audience) return this.view(p, this.load(id, "head"));
    const path = this.livePath(id);
    const changed = { ...row, audience };
    this.tx(() => {
      // Told before and after, so for outside tools it leaves the site or appears on it.
      if (live) this.notifyContent("content.unpublished", row, path);
      this.db
        .prepare("UPDATE documents SET audience = ?, updated_at = ? WHERE id = ?")
        .run(audience, this.now(), id);
      this.audit(
        p,
        "content.audience",
        id,
        audience === "members"
          ? `Let only members open this ${row.type}`
          : `Let everyone open this ${row.type}`,
      );
      if (live) this.notifyContent("content.published", changed, path);
      // Pages open to everyone aren't found by the name of one that isn't.
      this.renameLinked(id);
    });
    if (live) this.emit(row.type, id);
    return this.view(p, this.load(id, "head"));
  }

  unpublish(p: Principal, id: string): Doc {
    const row = this.row(id);
    this.require(p, "publish", row.type, `unpublish this ${row.type}`, row);
    const path = this.livePath(id);
    this.tx(() => {
      this.db.prepare("DELETE FROM routes WHERE document_id = ?").run(id);
      // Keep the last published version as a draft so nothing is lost.
      this.db
        .prepare(
          `UPDATE documents SET draft_version_id = COALESCE(draft_version_id, published_version_id),
           published_version_id = NULL, status = 'archived', updated_at = ? WHERE id = ?`,
        )
        .run(this.now(), id);
      this.audit(p, "content.unpublish", id, `Unpublished ${row.type}`);
      if (row.published_version_id) this.notifyContent("content.unpublished", row, path);
    });
    this.emit(row.type, id);
    return this.view(p, this.load(id, "head"));
  }

  discardDraft(p: Principal, id: string): Doc {
    const row = this.row(id);
    this.require(p, "write", row.type, `discard changes to this ${row.type}`, row);
    if (!row.draft_version_id || !row.published_version_id) {
      throw new ContentFlurryError("CF-DOC007", { action: "discard" });
    }
    this.checkEdit(
      p,
      row,
      this.versionData(row.draft_version_id),
      this.versionData(row.published_version_id),
    );
    this.tx(() => {
      this.db
        .prepare(
          "UPDATE documents SET draft_version_id = NULL, status = 'published', updated_at = ? WHERE id = ?",
        )
        .run(this.now(), id);
      this.db.prepare("DELETE FROM schedules WHERE document_id = ?").run(id);
      this.audit(p, "content.discard", id, `Discarded ${row.type} changes`);
    });
    return this.view(p, this.load(id, "published"));
  }

  /** One-click rollback: any earlier version becomes the new draft. Publish to make it live. */
  restoreVersion(p: Principal, id: string, versionId: string): Doc {
    const row = this.row(id);
    this.require(p, "write", row.type, `restore this ${row.type}`, row);
    const head = row.draft_version_id ?? row.published_version_id;
    const then = this.versionData(versionId, id);
    // Only what differs counts, or a field they can't change would always stop them.
    const changed = this.changed(row.type, head ? this.versionData(head) : {}, then);
    const data = Object.fromEntries(changed.map((field) => [field, then[field]]));
    return this.updateDraft(p, id, data, {
      baseVersionId: head as string,
      message: `Restored version from ${this.versionCreatedAt(versionId)}`,
    });
  }

  trash(p: Principal, id: string): void {
    const row = this.row(id);
    this.require(p, "delete", row.type, `move this ${row.type} to the trash`, row);
    const users = this.whereUsed(id);
    if (users.length) throw new ContentFlurryError("CF-DOC006", { count: users.length });
    const path = this.livePath(id);
    this.tx(() => {
      this.db.prepare("DELETE FROM routes WHERE document_id = ?").run(id);
      this.db.prepare("DELETE FROM schedules WHERE document_id = ?").run(id);
      this.db.prepare("UPDATE documents SET deleted_at = ? WHERE id = ?").run(this.now(), id);
      this.audit(p, "content.trash", id, `Moved ${row.type} to the trash`);
      this.notifyContent("content.trashed", row, path);
    });
    if (row.published_version_id) this.emit(row.type, id);
  }

  /**
   * Take something out of the trash. It comes back as a draft, even if it was live: putting a page
   * in front of visitors is always its own step. If its address was taken meanwhile, it gets the next free one.
   */
  untrash(p: Principal, id: string): { type: string; slug: string | null; moved: boolean } {
    const row = this.trashedRow(p, id, "bring back");
    const def = this.typeDef(row.type);
    if (
      def.kind === "singleton" &&
      this.db
        .prepare("SELECT 1 FROM documents WHERE type = ? AND locale = ? AND deleted_at IS NULL")
        .get(row.type, row.locale)
    )
      throw new ContentFlurryError("CF-DOC011", { type: row.type });
    const head = (row.draft_version_id ?? row.published_version_id) as string;
    const taken = this.db.prepare(
      "SELECT 1 FROM documents WHERE type = ? AND locale = ? AND slug = ? AND deleted_at IS NULL",
    );
    let slug = row.slug;
    for (let n = 2; slug && taken.get(row.type, row.locale, slug); n++) slug = `${row.slug}-${n}`;
    const moved = slug !== row.slug;
    const now = this.now();
    this.tx(() => {
      const versionId = moved ? uuidv7() : head;
      this.db
        .prepare(
          `UPDATE documents SET deleted_at = NULL, slug = ?, draft_version_id = ?, published_version_id = NULL,
           status = 'draft', updated_at = ? WHERE id = ?`,
        )
        .run(slug, versionId, now, id);
      if (moved)
        this.insertVersion(
          versionId,
          id,
          { ...this.versionData(head), slug },
          p,
          now,
          "Brought back with a new address",
          head,
        );
      this.audit(p, "content.untrash", id, `Took ${row.type} out of the trash`);
    });
    return { type: row.type, slug, moved };
  }

  /**
   * Delete something in the trash for good: every version of it. Only people can, and it asks for a
   * passkey, because it can't be taken back.
   */
  purge(p: Principal, ids: readonly string[]): void {
    const rows = ids.map((id) => this.trashedRow(p, id, "delete forever"));
    const [first] = rows;
    if (!first) return;
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: "delete things forever",
        permission: "a person's own sign-in",
      });
    this.confirmed(p, "delete this forever");
    this.purgeRows(p, rows);
  }

  protected purgeRows(p: Principal, rows: readonly DocRow[]): void {
    // Freed pages are overwritten, so deleted text can't be read back out of the database file.
    this.db.exec("PRAGMA secure_delete = ON");
    try {
      this.tx(() => {
        purgeDocuments(
          this.db,
          rows.map((row) => row.id),
        );
        for (const row of rows)
          this.audit(p, "content.purge", row.id, `Deleted ${row.type} from the trash forever`);
      });
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      this.db.exec("PRAGMA secure_delete = OFF");
    }
  }

  /** HTML blocks already in a document may stay or go; adding or changing one takes a permission. */
  private checkHtml(p: Principal, before: Data, after: Data): void {
    const had = new Set(htmlBlocksIn(before));
    if (htmlBlocksIn(after).some((html) => !had.has(html))) {
      this.require(p, "write", "html", "add or change an HTML block");
    }
  }

  private insertVersion(
    versionId: string,
    documentId: string,
    data: Data,
    p: Principal,
    now: string,
    message: string | null,
    parent: string | null,
  ): void {
    this.db
      .prepare(
        `INSERT INTO versions (id, document_id, data, created_by, created_at, message, parent_version_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(versionId, documentId, JSON.stringify(data), p.id, now, message, parent);
    this.insertRefs(documentId, versionId, data);
    this.pruneVersions(documentId);
  }

  protected insertRefs(documentId: string, versionId: string, data: Data): void {
    const def = this.typeDef(this.row(documentId).type);
    const insertRef = this.db.prepare(
      "INSERT INTO refs (from_document_id, from_version_id, field_path, to_id) VALUES (?, ?, ?, ?)",
    );
    for (const [name, field] of Object.entries(def.fields)) {
      if (field.kind !== "reference" && field.kind !== "media") continue;
      const value = data[name];
      for (const to of Array.isArray(value) ? value : value ? [value] : []) {
        insertRef.run(documentId, versionId, name, String(to));
      }
    }
  }

  /**
   * Keep a document's newest `keepVersions` versions. The live version, the draft and a scheduled
   * version are always kept, whatever their age, so pruning never changes what's on the site.
   */
  private pruneVersions(documentId: string): void {
    const old = this.db
      .prepare(
        `SELECT v.id FROM versions v JOIN documents d ON d.id = v.document_id
         WHERE v.document_id = ?
           AND v.id IS NOT d.published_version_id AND v.id IS NOT d.draft_version_id
           AND v.id NOT IN (SELECT version_id FROM schedules WHERE document_id = ?)
           AND v.rowid NOT IN (SELECT rowid FROM versions WHERE document_id = ? ORDER BY rowid DESC LIMIT ?)`,
      )
      .all(documentId, documentId, documentId, this.keepVersions) as { id: string }[];
    const dropRefs = this.db.prepare("DELETE FROM refs WHERE from_version_id = ?");
    const dropVersion = this.db.prepare("DELETE FROM versions WHERE id = ?");
    for (const { id } of old) {
      dropRefs.run(id);
      dropVersion.run(id);
    }
  }

  /** Apply the version limit to every document, e.g. after it's lowered or on the upgrade that adds it. */
  pruneAllVersions(): number {
    const before = (this.db.prepare("SELECT count(*) AS n FROM versions").get() as { n: number }).n;
    const ids = this.db.prepare("SELECT id FROM documents").all() as { id: string }[];
    this.tx(() => {
      for (const { id } of ids) this.pruneVersions(id);
    });
    return (
      before - (this.db.prepare("SELECT count(*) AS n FROM versions").get() as { n: number }).n
    );
  }
}
