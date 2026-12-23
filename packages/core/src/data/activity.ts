import { isOwner, type Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { ErrorEntry, ErrorLog } from "../log/error-log.ts";
import type { ActivitySeal, SealCheck } from "./activity-seal.ts";
import type { ActivityEntry } from "./broker/types.ts";
import type { BrokerHost } from "./members.ts";

interface OwnerHost extends BrokerHost {
  /** Note that someone was refused. */
  record(event: { action: string; summary: string; principalId: string; target: string }): void;
}

interface ActivityHost extends OwnerHost {
  seal: ActivitySeal;
  keepActivityDays: number;
}

/** What everyone did here, and who signed in. */
export class Activity {
  private readonly host: ActivityHost;
  private lastCheck = { at: 0, broken: false };

  constructor(host: ActivityHost) {
    this.host = host;
  }

  /**
   * The activity log, newest first, filtered by person, kind and dates. "security" is sign-ins,
   * sign-outs and refused requests; "changes" is everything people and agents did to the site.
   */
  find(
    p: Principal,
    filter: {
      principalId?: string;
      kind?: "security" | "changes";
      since?: string;
      until?: string;
      limit?: number;
      offset?: number;
    } = {},
  ): { entries: ActivityEntry[]; total: number } {
    this.host.allow(p, { can: "see", table: "activity", to: "read the audit log" });
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (filter.principalId) {
      where.push("(principal_id = ? OR for_id = ? OR target = ?)");
      args.push(filter.principalId, filter.principalId, filter.principalId);
    }
    const security =
      "(action LIKE 'signin%' OR action = 'signout' OR action LIKE 'request.%' OR action = 'person.signOut')";
    if (filter.kind === "security") where.push(security);
    if (filter.kind === "changes") where.push(`NOT ${security}`);
    if (filter.since) {
      where.push("at >= ?");
      args.push(filter.since);
    }
    if (filter.until) {
      where.push("at < ?");
      args.push(filter.until);
    }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total =
      this.host.db.ask<{ n: number }>(`SELECT count(*) AS n FROM audit_log ${clause}`, ...args)[0]
        ?.n ?? 0;
    const rows = this.host.db.ask<{
      at: string;
      principalId: string;
      forId: string | null;
      action: string;
      target: string;
      summary: string;
      ip: string | null;
      seal: string;
    }>(
      `SELECT at, principal_id, for_id, action, target, summary, ip, seal FROM audit_log ${clause} ORDER BY at DESC, rowid DESC LIMIT ? OFFSET ?`,
      ...args,
      Math.min(filter.limit ?? 100, 10_000),
      filter.offset ?? 0,
    );
    return {
      total,
      entries: rows.map((r) => ({
        at: r.at,
        principalId: r.principalId,
        ...(r.forId ? { forId: r.forId } : {}),
        action: r.action,
        target: r.target,
        summary: r.summary,
        ip: r.ip,
        seal: r.seal,
      })),
    };
  }

  /** Whether anything but the site changed the activity log. */
  check(p: Principal): SealCheck {
    this.host.allow(p, { can: "see", table: "activity", to: "read the audit log" });
    return this.host.seal.check();
  }

  /**
   * Whether the log was changed, checked at most every 10 minutes, since a long log takes a moment.
   * Once it's found changed, it's checked each time, so accepting it shows at once.
   */
  changedLately(p: Principal, now: number): boolean {
    if (this.lastCheck.broken || now - this.lastCheck.at > 600_000)
      this.lastCheck = { at: now, broken: Boolean(this.check(p).broken) };
    return this.lastCheck.broken;
  }

  /** The owner has seen that something in the log doesn't fit. From here on it's checked as it is now. */
  accept(p: Principal): void {
    checkOwner(this.host, p, "accept a changed activity log");
    this.host.allow(p, {
      can: "see",
      table: "activity",
      to: "accept a changed log",
      confirm: true,
    });
    const { broken } = this.host.seal.check();
    if (!broken) return;
    this.host.change(() => {
      this.host.seal.sealAgain();
      const where = broken.at ? `, from ${broken.at.slice(0, 16).replace("T", " ")} UTC on` : "";
      this.host.audit(
        p,
        "activity.accept",
        "activity",
        `Saw that this log had been changed${where}`,
      );
    });
  }

  /** Remove activity older than the site keeps it. Returns how many entries went. */
  prune(): number {
    const cutoff = new Date(
      Date.parse(this.host.now()) - this.host.keepActivityDays * 86_400_000,
    ).toISOString();
    return this.host.tx(() => this.host.seal.prune(cutoff));
  }
}

interface ErrorHost extends OwnerHost {
  log: ErrorLog | undefined;
}

/** What went wrong on the server, for the owner only. */
export class Errors {
  private readonly host: ErrorHost;

  constructor(host: ErrorHost) {
    this.host = host;
  }

  /**
   * Recent errors with their stack traces, newest first: for the owner only, not managers or agents,
   * because a trace shows how the server is laid out. `null` when this site doesn't keep them.
   */
  find(p: Principal): ErrorEntry[] | null {
    checkOwner(this.host, p, "see errors");
    return this.host.log?.list() ?? null;
  }

  clear(p: Principal): void {
    checkOwner(this.host, p, "clear errors");
    this.host.log?.clear();
    this.host.audit(p, "errors.clear", "errors", "Cleared the list of errors");
  }

  /** Whether `p` has an Errors page to open. */
  mayOpen(p: Principal): boolean {
    return Boolean(this.host.log) && p.kind === "user" && isOwner(p);
  }
}

function checkOwner({ record }: OwnerHost, p: Principal, action: string): void {
  if (p.kind === "user" && isOwner(p)) return;
  record({
    action: "request.denied",
    principalId: p.id,
    target: "errors",
    summary: `Not allowed to ${action}`,
  });
  throw new ContentFlurryError("CF-AUTH001", {
    principal: p.name,
    action,
    permission: "the owner's account",
  });
}
