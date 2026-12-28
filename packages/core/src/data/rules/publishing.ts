import { oneLine } from "@contentflurry/mail";
import type { ContentType } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import type { Operation } from "../../access/role.ts";
import { textOf } from "../../content/search.ts";
import { scheduler } from "../broker/helpers.ts";
import type { Data, DocRow } from "../broker/types.ts";
import type { BrokerHost } from "../members.ts";
import type { OwnerMailQueue } from "../owner-mail.ts";
import type { PluginJobs, PublishItem, PublishVerdict } from "../plugin-jobs.ts";

interface PublishHost extends BrokerHost {
  ownerMail: OwnerMailQueue;
  pluginJobs: PluginJobs;
  /** Whether only a plugin reads and writes this type. */
  isCollected(type: string): boolean;
  holds(p: Principal, op: Operation, table: string, record?: DocRow): boolean;
  row(id: string): DocRow;
  versionData(id: string): Data;
  titleOf(type: string): string;
  one(type: string): string;
  typeDef(type: string): ContentType;
}

/** What plugins say before something goes live (D-113), and what went wrong at its time. */
export class Publishing {
  private readonly host: PublishHost;

  constructor(host: PublishHost) {
    this.host = host;
  }

  private check: (item: PublishItem, ahead: boolean) => PublishVerdict[] = () => [];

  /** The plugin host runs the checks of plugins that are on and approved to do so. */
  setCheck(check: (item: PublishItem, ahead: boolean) => PublishVerdict[]): void {
    this.check = check;
  }

  /** Only what has a page of its own, not the site's settings or design. */
  ask(row: DocRow, data: Data, path: string | null, ahead = false): PublishVerdict[] {
    if (!this.host.typeDef(row.type).route || this.host.isCollected(row.type)) return [];
    return this.check(
      { id: row.id, type: row.type, path, live: Boolean(row.publishedVersionId), data },
      ahead,
    );
  }

  /** What plugins would say if this draft were published now. */
  warnings(p: Principal, id: string): PublishVerdict[] {
    const row = this.host.row(id);
    this.host.allow(p, {
      can: "see",
      table: row.type,
      to: `see drafts of this ${this.host.one(row.type)}`,
      record: row,
    });
    if (!row.draftVersionId) return [];
    return this.ask(row, this.host.versionData(row.draftVersionId), null, true).filter(
      (s) => s.reasons.length,
    );
  }

  /** Nobody was there to read it, so the owner hears afterwards. */
  warnedOnSchedule(id: string, title: string, said: string): void {
    this.host.audit(
      scheduler,
      "content.schedule.warned",
      id,
      `Published on schedule with a warning: ${said}`,
    );
    this.host.ownerMail.tell("problem", {
      subject: `“${title}” went live on schedule with a warning`,
      text: `${said} It's on your site now.`,
      path: `/admin/edit/${id}`,
    });
  }

  failed(plugin: string, problem: string): void {
    const first = !this.host.db.pluginJobs.stuck({ plugin }).any();
    this.host.pluginJobs.add(
      { plugin, kind: "check", name: "publish", data: {}, depth: 0 },
      problem.slice(0, 500),
    );
    if (first)
      this.host.ownerMail.tell("problem", {
        subject: `The ${oneLine(plugin, 60)} plugin couldn't check something before it was published`,
        text: "It was published without that check. Open Plugins to see what went wrong.",
        path: "/admin/plugins",
      });
  }

  /**
   * What didn't go live at its time, or did with a plugin's warning (`live`), and hasn't been changed
   * or published since. A warning is only worth showing for a week.
   */
  troubles(
    p: Principal,
  ): { id: string; type: string; title: string; why: string; live: boolean }[] {
    const week = new Date(Date.parse(this.host.now()) - 7 * 86_400_000).toISOString();
    const since = new Date(Date.parse(this.host.now()) - 30 * 86_400_000).toISOString();
    const rows = this.host.db.ask<{ id: string; summary: string }>(
      `SELECT d.id, a.summary FROM audit_log a JOIN documents d ON d.id = a.target
         WHERE a.at >= d.updated_at AND d.deleted_at IS NULL
           AND ((a.action = 'content.schedule.skip' AND a.at > ? AND d.draft_version_id IS NOT NULL)
             OR (a.action = 'content.schedule.warned' AND a.at > ? AND d.draft_version_id IS NULL AND d.published_version_id IS NOT NULL))
           AND NOT EXISTS (SELECT 1 FROM schedules s WHERE s.document_id = d.id)
         GROUP BY d.id HAVING a.rowid = max(a.rowid) ORDER BY a.rowid DESC LIMIT 20`,
      since,
      week,
    );
    return rows.flatMap(({ id, summary }) => {
      const row = this.host.row(id);
      if (!this.host.holds(p, "see", row.type, row)) return [];
      const live = !row.draftVersionId;
      const data = this.host.versionData((row.draftVersionId ?? row.publishedVersionId) as string);
      return [
        {
          id,
          type: row.type,
          live,
          title: textOf(data[this.host.titleOf(row.type)]) || "(untitled)",
          why: summary.replace(/^[^:]*: /, ""),
        },
      ];
    });
  }
}
