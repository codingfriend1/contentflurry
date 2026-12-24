import type { Find } from "@contentflurry/query";
import { isOwner, type Principal } from "../access/principal.ts";
import type { RecordOf } from "../collections/collection.ts";
import type { activity } from "../collections/site.ts";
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

/** What the activity log can be filtered by. */
interface ActivityFilter {
  principalId?: string;
  kind?: "security" | "changes";
  since?: string;
  until?: string;
  limit?: number;
  offset?: number;
}

type ActivityRow = RecordOf<typeof activity>;

/** The start of each action that's about signing in or being refused, not about the site itself. */
const security = ["signin", "signout", "request.", "person.signOut"];

/** The entries a filter of the activity log asks for, as any of these. */
function entriesFitting(filter: ActivityFilter): Find<ActivityRow>[] {
  const each: Find<ActivityRow> = {
    ...(filter.kind === "security" ? { action: { $startsWith: security } } : {}),
    ...(filter.kind === "changes" ? { action: { $notStartsWith: security } } : {}),
    ...(filter.since || filter.until
      ? {
          at: {
            ...(filter.since ? { $gte: filter.since } : {}),
            ...(filter.until ? { $lt: filter.until } : {}),
          },
        }
      : {}),
  };
  // What someone did, what an agent did for them, and what was done to them.
  const who = filter.principalId;
  return who
    ? [
        { ...each, principalId: who },
        { ...each, forId: who },
        { ...each, target: who },
      ]
    : [each];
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
  find(p: Principal, filter: ActivityFilter = {}): { entries: ActivityEntry[]; total: number } {
    // Refused, and noted, rather than answered with nothing, like the rest of the log's questions.
    this.host.allow(p, { can: "see", table: "activity", to: "read the audit log" });
    const entries = this.host.asPerson(p).content.activity;
    const query = entriesFitting(filter);
    const found = entries.find({
      query,
      sort: { at: -1 },
      limit: Math.min(filter.limit ?? 100, 10_000),
      skip: filter.offset ?? 0,
    });
    return {
      total: entries.count(query),
      entries: found.map(({ id: _, forId, ...entry }) => ({
        ...entry,
        ...(forId ? { forId } : {}),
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
    this.host.able(p, "activity.accept");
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
