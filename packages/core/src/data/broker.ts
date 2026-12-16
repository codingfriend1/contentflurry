import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { ErrorEntry } from "../log/error-log.ts";
import { endedKeyDays } from "./api-keys.ts";
import { Services } from "./broker/services.ts";
import type { BrokerOptions } from "./broker/store.ts";
import type { ActivityEntry } from "./broker/types.ts";
import { type CommentHost, Comments } from "./comments.ts";
import { endKeys } from "./erase.ts";
import { type MemberHost, Members } from "./members.ts";
import type { Principal } from "./permissions.ts";

/** First parts of an address the server answers itself. */
const reservedPrefixes = ["admin", "account", "api", "feed", "media", "rss", "search"];

/** What's wrong with a prefix, in a few words, or null. */
export function prefixProblem(prefix: string): string | null {
  if (!prefix) return null;
  if (prefix.length > 60 || !/^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*){0,2}$/.test(prefix))
    return "use small letters, numbers and dashes, with at most three parts";
  if (reservedPrefixes.includes(prefix.split("/")[0] as string))
    return "ContentFlurry uses that address itself";
  return null;
}

/**
 * The only path to data (invariant 1). Every method takes the calling principal and
 * checks permissions here, never in callers (invariant 2).
 *
 * It's one class, written in layers: each file in `broker/` covers one area and builds on the ones
 * before it, from the database up (`store`, `access`, `notices`, `accounts`, `people`, `images`,
 * `reading`, `search`, `rules`, `documents`, `image-changes`, `leaving`, `extensions`, `backups`,
 * `services`). A layer can only use what's under it, so there are no circles to follow. Members and
 * comments stand on their own, and get only what they need from here.
 */
export class Broker extends Services {
  constructor(options: BrokerOptions) {
    super(options);
    const indexed = this.db.prepare("SELECT count(*) AS n FROM search").get() as { n: number };
    if (indexed.n === 0) this.indexAll();
    this.settleOldMedia();
    // The types a site starts with work the usual way; only ones added later need a choice.
    const chosen = this.db.prepare("SELECT count(*) AS n FROM type_access").get() as { n: number };
    if (chosen.n === 0) {
      const add = this.db.prepare(
        "INSERT OR IGNORE INTO type_access (type, choice, decided_at) VALUES (?, 'usual', ?)",
      );
      this.tx(() => {
        for (const type of this.roleTypes()) add.run(type, this.now());
      });
    }
  }

  /** Visitors with an account on the public site. */
  readonly members = new Members(this.memberHost());

  /** What members write under pages. */
  readonly comments = new Comments(this.commentHost());

  private commentHost(): CommentHost {
    const db = () => this.db;
    return {
      get db() {
        return db();
      },
      now: () => this.now(),
      tx: (fn) => this.tx(fn),
      require: (p, permission, action) => this.require(p, permission, action),
      confirmed: (p, action) => this.confirmed(p, action),
      audit: (p, action, target, summary) => this.audit(p, action, target, summary),
      members: () => this.members,
      publishes: (p, page) => this.holds(p, `content:publish:${page.type}`, page),
      seesMembers: (p) => this.holds(p, "members:manage"),
      publicName: (id) => this.publicName(id),
      roleOn: (p, id) => {
        if (this.bylineOf(id)?.by === p.id) return "author";
        const roles = this.rolesOf(p.id);
        return roles.includes("editor") && !roles.includes("owner") && !roles.includes("admin")
          ? "editor"
          : "team";
      },
      pageTypes: () =>
        Object.entries(this.types).flatMap(([type, def]) =>
          def.route && !this.privateTypes.has(type) ? [type] : [],
        ),
      titleOf: (id) => this.commentedTitle(id),
      pathOf: (id) => this.livePath(id),
      tellOwner: (message) => void this.tellOwner("comment", message),
      hearAbout: () => {
        const topics = this.readMail()?.topics;
        if (topics && !topics.includes("comment"))
          this.db
            .prepare("UPDATE mail_settings SET topics = ?")
            .run(JSON.stringify([...topics, "comment"]));
      },
      changed: (tags) => this.emitTags(tags),
    };
  }

  // Functions, because the database isn't set yet when this runs.
  private memberHost(): MemberHost {
    const db = () => this.db;
    return {
      get db() {
        return db();
      },
      now: () => this.now(),
      tx: (fn) => this.tx(fn),
      require: (p, permission, action) => this.require(p, permission, action),
      confirmed: (p, action) => this.confirmed(p, action),
      audit: (p, action, target, summary) => this.audit(p, action, target, summary),
      record: (event) => this.recordSecurity(event),
      tellOwner: (message) => void this.tellOwner("access", message),
      mailIsOn: () => this.readMail() !== null,
      comments: () => this.comments,
      changed: () => this.emitTags(["members"]),
    };
  }

  // ---------- addresses ----------

  /** Where each kind of page lives, e.g. posts under `blog`. Pages themselves are always at the top. */
  addresses(p: Principal): { type: string; prefix: string; chosen: boolean }[] {
    this.require(p, "redirects:write", "see where each kind of page lives");
    const chosen = this.chosenPrefixes();
    return [...this.usualPrefixes].map(([type, usual]) => ({
      type,
      prefix: chosen.get(type) ?? usual,
      chosen: chosen.has(type),
    }));
  }

  /**
   * Change where kinds of pages live, e.g. posts from `blog` to `articles`. Live pages move at once
   * and their old addresses redirect. An empty prefix puts them at the top, like pages.
   */
  setAddresses(p: Principal, prefixes: Record<string, string>): { moved: number } {
    this.require(p, "redirects:write", "change where pages live");
    this.require(p, "content:publish:site", "change the site's settings");
    const changes: { type: string; prefix: string }[] = [];
    for (const { type, prefix: now } of this.addresses(p)) {
      if (prefixes[type] === undefined) continue;
      const prefix = prefixes[type]
        .trim()
        .replace(/^\/+|\/+$/g, "")
        .toLowerCase();
      const reason = prefixProblem(prefix);
      if (reason) throw new ContentFlurryError("CF-RED002", { prefix, reason });
      if (prefix !== now) changes.push({ type, prefix });
    }
    const unknown = Object.keys(prefixes).find((type) => !this.usualPrefixes.has(type));
    if (unknown)
      throw new ContentFlurryError("CF-DOC005", {
        type: unknown,
        known: [...this.usualPrefixes.keys()].join(", "),
      });
    if (!changes.length) return { moved: 0 };
    for (const { type } of changes)
      this.require(p, `content:publish:${type}`, `move every ${type}`);

    const moves: { id: string; locale: string; from: string; to: string }[] = [];
    this.tx(() => {
      for (const { type, prefix } of changes) {
        const live = this.db
          .prepare(
            "SELECT r.path, r.locale, r.document_id AS id FROM routes r JOIN documents d ON d.id = r.document_id WHERE d.type = ?",
          )
          .all(type) as { path: string; locale: string; id: string }[];
        // The last part stays as it is: it's the published slug, whatever a draft says.
        for (const { id, locale, path } of live) {
          const to = `/${[prefix, path.slice(path.lastIndexOf("/") + 1)].filter(Boolean).join("/")}`;
          moves.push({ id, locale, from: path, to });
        }
        this.db
          .prepare(
            "INSERT INTO addresses (type, prefix) VALUES (?, ?) ON CONFLICT (type) DO UPDATE SET prefix = excluded.prefix",
          )
          .run(type, prefix);
      }
      // All leave before any arrives, so two kinds can swap places.
      const leave = this.db.prepare("DELETE FROM routes WHERE document_id = ?");
      for (const m of moves) leave.run(m.id);
      const taken = this.db.prepare("SELECT 1 FROM routes WHERE path = ? AND locale = ?");
      const arrive = this.db.prepare(
        "INSERT INTO routes (path, locale, document_id) VALUES (?, ?, ?)",
      );
      for (const m of moves) {
        if (taken.get(m.to, m.locale)) throw new ContentFlurryError("CF-RED003", { path: m.to });
        arrive.run(m.to, m.locale, m.id);
      }
      // Redirects stay one hop long, and none leads away from a live page.
      const key = (path: string, locale: string) => `${locale} ${path}`;
      const moved = new Map(moves.map((m) => [key(m.from, m.locale), m.to]));
      const point = this.db.prepare(
        "UPDATE redirects SET to_path = ? WHERE from_path = ? AND locale = ?",
      );
      const existing = this.db
        .prepare("SELECT from_path, to_path, locale FROM redirects")
        .all() as { from_path: string; to_path: string; locale: string }[];
      for (const r of existing) {
        const to = moved.get(key(r.to_path, r.locale));
        if (to) point.run(to, r.from_path, r.locale);
      }
      const add = this.db.prepare(
        `INSERT INTO redirects (from_path, locale, to_path, status, source) VALUES (?, ?, ?, 301, 'auto')
         ON CONFLICT (from_path, locale) DO UPDATE SET to_path = excluded.to_path, status = excluded.status`,
      );
      for (const m of moves) add.run(m.from, m.locale, m.to);
      this.db.exec(
        "DELETE FROM redirects WHERE EXISTS (SELECT 1 FROM routes r WHERE r.path = redirects.from_path AND r.locale = redirects.locale)",
      );
      for (const { type, prefix } of changes)
        this.audit(
          p,
          "addresses.set",
          `type:${type}`,
          `Moved every ${type} to /${prefix}${prefix ? "/" : ""}…`,
        );
    });
    this.prefixes = null;
    // Any page can link to one that moved.
    this.emitTags([
      "routes",
      "search",
      ...changes.map((c) => `type:${c.type}`),
      ...moves.map((m) => `doc:${m.id}`),
    ]);
    return { moved: moves.length };
  }

  // ---------- redirects and imports ----------

  /** Send visitors of `from` to `to`, e.g. an address from an old site. */
  setRedirect(p: Principal, from: string, to: string, status: 301 | 302 = 301): void {
    this.require(p, "redirects:write", "add redirects");
    const bad = (reason: string) => new ContentFlurryError("CF-RED001", { from, to, reason });
    const isPath = (path: string) => /^\/(?!\/)/.test(path) && !/[\s\\]/.test(path);
    if (!isPath(from) || !isPath(to)) throw bad("both must be paths on this site");
    if (from === to) throw bad("it would point to itself");
    const locale = this.defaultLocale;
    const onward = this.db
      .prepare("SELECT to_path FROM redirects WHERE from_path = ? AND locale = ?")
      .get(to, locale) as { to_path: string } | undefined;
    if (onward) to = onward.to_path;
    if (from === to) throw bad("it would point to itself");
    this.tx(() => {
      // Keep redirects one hop long: anything that pointed at `from` now goes straight to `to`.
      this.db
        .prepare("UPDATE redirects SET to_path = ? WHERE to_path = ? AND locale = ?")
        .run(to, from, locale);
      this.db
        .prepare(
          `INSERT INTO redirects (from_path, locale, to_path, status, source) VALUES (?, ?, ?, ?, 'manual')
           ON CONFLICT (from_path, locale) DO UPDATE SET to_path = excluded.to_path, status = excluded.status`,
        )
        .run(from, locale, to, status);
      this.audit(p, "redirect.set", from, `Redirected ${from} to ${to}`);
    });
    this.liveMedia = null;
    for (const listener of this.listeners) listener(["routes"]);
  }

  /** All redirects, e.g. to find a page's old address. */
  redirects(p: Principal): { from: string; to: string; status: number }[] {
    this.require(p, "content:read:*", "see redirects");
    const rows = this.db
      .prepare(
        "SELECT from_path, to_path, status FROM redirects WHERE locale = ? ORDER BY from_path LIMIT 10000",
      )
      .all(this.defaultLocale) as { from_path: string; to_path: string; status: number }[];
    return rows.map((r) => ({ from: r.from_path, to: r.to_path, status: r.status }));
  }

  /** Sources content was imported from, e.g. `wordpress:example.com`. */
  importSources(p: Principal): string[] {
    this.require(p, "content:readDrafts:*", "see what was imported");
    const rows = this.db.prepare("SELECT DISTINCT source FROM imports ORDER BY source").all() as {
      source: string;
    }[];
    return rows.map((r) => r.source);
  }

  /** What was already imported from `source`: external id → local id. Lets an import run again safely. */
  imported(p: Principal, source: string): Map<string, string> {
    this.require(p, "content:readDrafts:*", "see what was imported");
    const rows = this.db
      .prepare("SELECT external_id, local_id FROM imports WHERE source = ?")
      .all(source) as {
      external_id: string;
      local_id: string;
    }[];
    return new Map(rows.map((r) => [r.external_id, r.local_id]));
  }

  recordImport(p: Principal, source: string, externalId: string, localId: string): void {
    this.require(p, "content:write:*", "import content");
    this.db
      .prepare(
        `INSERT INTO imports (source, external_id, local_id) VALUES (?, ?, ?)
         ON CONFLICT (source, external_id) DO UPDATE SET local_id = excluded.local_id`,
      )
      .run(source, externalId, localId);
  }

  /** Turn email off: the account and everything waiting are deleted. */
  removeMail(p: Principal): void {
    this.peopleManaging(p, "turn email off");
    if (this.members.settings())
      throw new ContentFlurryError("CF-MAIL001", {
        reason: "members sign in with codes sent by email. Turn members off first",
      });
    this.tx(() => {
      this.db.exec("DELETE FROM mail_settings; DELETE FROM mail_waiting");
      this.audit(p, "mail.remove", "mail", "Turned email off");
    });
  }

  /** Delete sign-ins that have ended and links that were used or ran out. Returns how many went. */
  pruneSignIns(): number {
    const now = this.now();
    const sessions = this.db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now).changes;
    const invites = this.db
      .prepare("DELETE FROM invites WHERE used_at IS NOT NULL OR expires_at <= ?")
      .run(now).changes;
    const old = new Date(Date.parse(now) - endedKeyDays * 86_400_000).toISOString();
    const keys = this.db
      .prepare("SELECT principal_id FROM api_keys WHERE expires_at <= ?")
      .all(old) as { principal_id: string }[];
    this.tx(() =>
      endKeys(
        this.db,
        keys.map((k) => k.principal_id),
        now,
      ),
    );
    return (
      Number(sessions) +
      Number(invites) +
      keys.length +
      this.members.prune() +
      this.comments.prune()
    );
  }

  auditLog(p: Principal, limit = 100): ActivityEntry[] {
    return this.activity(p, { limit }).entries;
  }

  /**
   * Recent errors with their stack traces, newest first: for the owner only, not admins or agents,
   * because a trace shows how the server is laid out. `null` when this site doesn't keep them.
   */
  errors(p: Principal): ErrorEntry[] | null {
    this.requireOwner(p, "see errors");
    return this.errorLog?.list() ?? null;
  }

  clearErrors(p: Principal): void {
    this.requireOwner(p, "clear errors");
    this.errorLog?.clear();
    this.audit(p, "errors.clear", "errors", "Cleared the list of errors");
  }

  /** Whether `p` has an Errors page to open. */
  hasErrors(p: Principal): boolean {
    return Boolean(this.errorLog) && p.kind === "user" && p.role === "owner";
  }

  private requireOwner(p: Principal, action: string): void {
    if (p.kind === "user" && p.role === "owner") return;
    this.recordSecurity({
      action: "request.denied",
      principalId: p.id,
      target: "site:errors",
      summary: `Not allowed to ${action}`,
    });
    throw new ContentFlurryError("CF-AUTH001", {
      principal: p.name,
      action,
      permission: "site:errors",
    });
  }

  /**
   * The activity log, newest first, filtered by person, kind and dates. "security" is sign-ins,
   * sign-outs and refused requests; "changes" is everything people and agents did to the site.
   */
  activity(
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
    this.require(p, "audit:read", "read the audit log");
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
    const total = (
      this.db.prepare(`SELECT count(*) AS n FROM audit_log ${clause}`).get(...args) as { n: number }
    ).n;
    const rows = this.db
      .prepare(
        `SELECT at, principal_id, for_id, action, target, summary, ip FROM audit_log ${clause} ORDER BY at DESC, rowid DESC LIMIT ? OFFSET ?`,
      )
      .all(...args, Math.min(filter.limit ?? 100, 10_000), filter.offset ?? 0) as {
      at: string;
      principal_id: string;
      for_id: string | null;
      action: string;
      target: string;
      summary: string;
      ip: string | null;
    }[];
    return {
      total,
      entries: rows.map((r) => ({
        at: r.at,
        principalId: r.principal_id,
        ...(r.for_id ? { forId: r.for_id } : {}),
        action: r.action,
        target: r.target,
        summary: r.summary,
        ip: r.ip,
      })),
    };
  }
}
