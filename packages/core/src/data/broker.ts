import { isOwner, type Principal } from "../access/principal.ts";
import { startingRoles } from "../access/starting-roles.ts";
import { textOf } from "../content/search.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { ErrorEntry } from "../log/error-log.ts";
import {
  anonymize,
  defaultRecordPlace,
  keptAbout,
  keptUntil,
  overdueAbout,
  personalFields,
  type RecordPlace,
  recordPlaces,
  scrubFields,
} from "./about-people.ts";
import type { SealCheck } from "./activity-seal.ts";
import { endedKeyDays } from "./api-keys.ts";
import { Services } from "./broker/services.ts";
import type { BrokerOptions } from "./broker/store.ts";
import type { ActivityEntry } from "./broker/types.ts";
import { type CommentHost, Comments } from "./comments.ts";
import { Counts } from "./counts.ts";
import { endKeys } from "./erase.ts";

/** Who removes what's been kept long enough, in the activity log. */
const keeping: Principal = {
  id: "system:keeping",
  kind: "system",
  name: "Keeping",
  permissions: [],
};

import { Groups } from "./groups.ts";
import { Insights } from "./insights.ts";
import { type BrokerHost, type MemberHost, Members } from "./members.ts";
import { PluginStorage } from "./plugin-storage.ts";
import { prefixProblem } from "./prefix.ts";
import { Remembered } from "./remembered.ts";
import { Subscribers } from "./subscribers.ts";
import { type User, Users } from "./users.ts";
import { Views } from "./views.ts";
import { Votes } from "./votes.ts";

/**
 * The only path to data (invariant 1). Every method takes the calling principal and
 * checks permissions here, never in callers (invariant 2).
 *
 * It's one class, written in layers: each file in `broker/` covers one area and builds on the ones
 * before it, from the database up (`store`, `access`, `notices`, `accounts`, `people`, `images`,
 * `reading`, `search`, `rules`, `custom-types`, `custom-fields`, `documents`, `image-changes`, `leaving`, `extensions`, `backups`,
 * `services`). A layer can only use what's under it, so there are no circles to follow. Members,
 * comments, subscribers, votes and views stand on their own, and get only what they need from here.
 */
export class Broker extends Services {
  constructor(options: BrokerOptions) {
    super(options);
    this.applyTypes();
    this.applyFields();
    if (!this.db.ask("SELECT 1 FROM search LIMIT 1").length) this.indexAll();
    // A new site starts with some roles. They're the site's own from then on.
    if (!this.db.principals.any() && !this.db.roles.any()) {
      const at = this.now();
      this.tx(() => {
        for (const [id, role] of Object.entries(startingRoles))
          this.db.roles.add({
            id,
            ...role,
            permissions: [...role.permissions],
            createdAt: at,
            updatedAt: at,
          });
      });
    }
  }

  /** Visitors with an account on the public site. */
  readonly members = new Members(this.memberHost());

  /** Groups of members, such as Supporters, which open pages kept for them. */
  readonly groups = new Groups(this.lent());

  /** Everyone who uses the public site, by kind, with the kinds plugins keep (D-220). */
  readonly users = new Users({
    ...this.lent(),
    forgetAbout: (email, types) => void this.anonymizeAbout(email, types),
  });

  /** What members write under pages. */
  readonly comments = new Comments(this.commentHost());

  /** People who get an email when something new is published. */
  readonly subscribers = new Subscribers({
    ...this.lent(),
    plugin: (p, verb) => this.users.may(p, verb, "subscribers"),
    mailIsOn: () => this.readMail() !== null,
    zone: () => this.zone(),
    pageTypes: () => this.pageTypes(),
    titleOf: (id) => this.liveTitle(id),
    pathOf: (id) => this.livePath(id),
    changed: (tags) => this.emitTags(tags),
  });

  /** Numbers plugins keep, such as stock, changed all or nothing (D-207). */
  readonly counts = new Counts(this.lent());

  /** Small things plugins keep for themselves (D-225). */
  readonly storage = new PluginStorage({
    ...this.lent(),
    changed: (tags) => this.emitTags(tags),
  });

  /** What plugins keep for visitors who haven't signed in, such as a cart (D-208). */
  readonly remembered = new Remembered(this.lent());

  /** What visitors press in a plugin's piece of a page. */
  readonly votes = new Votes({
    ...this.lent(),
    titleOf: (id) => this.liveTitle(id),
    pathOf: (id) => this.livePath(id),
  });

  /** Every total about an item, and the orders of lists that come from them. */
  readonly insights = new Insights({
    ...this.lent(),
    today: () => this.today(),
    changed: (tags) => this.emitTags(tags),
  });

  /** How often pages are read. */
  readonly views = new Views({
    ...this.lent(),
    today: () => this.today(),
    wordsIn: (id) => {
      // It may have been taken down while someone was still reading.
      if (!this.livePath(id)) return 0;
      const { type, data } = this.load(id, "published");
      const text = Object.entries(this.typeDef(type).fields).map(([name, field]) =>
        field.kind === "richText" && !field.sensitive ? textOf(data[name]) : "",
      );
      return text.join(" ").split(/\s+/).filter(Boolean).length;
    },
    titleOf: (id) => this.liveTitle(id),
    pathOf: (id) => this.livePath(id),
    isOpen: (id) =>
      this.livePath(id) !== null && this.db.documents.find({ id, audience: "everyone" }).any(),
    changed: (tags) => this.emitTags(tags),
    seesReaders: (p) => this.holds(p, "see", "readers"),
    rank: () => this.insights.rank(),
  });

  /** The day it is where the site is, such as `2026-12-01`. */
  today(): string {
    return new Intl.DateTimeFormat("en-CA", { timeZone: this.zone() }).format(this.clock());
  }

  /** The types with pages of their own. */
  private pageTypes(): string[] {
    return Object.entries(this.types).flatMap(([type, def]) =>
      def.route && !this.collectedTypes.has(type) ? [type] : [],
    );
  }

  private lent(): BrokerHost {
    return {
      db: this.db,
      now: () => this.now(),
      allow: (p, action) => this.allow(p, action),
      change: (run) => this.change(run),
      tx: (fn) => this.tx(fn),
      audit: (p, action, target, summary) => this.audit(p, action, target, summary),
    };
  }

  private commentHost(): CommentHost {
    return {
      ...this.lent(),
      members: () => this.members,
      looksAfter: (p) => this.holds(p, "write", "comments"),
      mayRead: (p) => this.holds(p, "read", "comments"),
      opens: (p, page) => page.publishedVersionId !== null && this.opens(p, page),
      seesMembers: (p) => this.holds(p, "see", "members"),
      publicName: (id) => this.publicName(id),
      roleOn: (p, id) => {
        if (this.row(id).createdBy === p.id) return "author";
        const roles = this.rolesOf(p.id);
        return roles.includes("editor") && !roles.includes("owner") && !roles.includes("manager")
          ? "editor"
          : "team";
      },
      pageTypes: () => this.pageTypes(),
      titleOf: (id) => this.liveTitle(id),
      pathOf: (id) => this.livePath(id),
      tellOwner: (message) => void this.tellOwner("comment", message),
      hearAbout: () => {
        const topics = this.readMail()?.topics;
        if (topics && !topics.includes("comment"))
          this.db.mailSettings.set({ topics: [...topics, "comment"] });
      },
      // `comments:all` is for what lists those of every page, such as “Latest comments”.
      changed: (tags) => this.emitTags([...tags, "comments:all"]),
    };
  }

  private memberHost(): MemberHost {
    return {
      ...this.lent(),
      record: (event) => this.recordSecurity(event),
      tellOwner: (message) => void this.tellOwner("access", message),
      mailIsOn: () => this.readMail() !== null,
      comments: () => this.comments,
      groups: () => this.groups,
      users: () => this.users,
      keptAbout: (email) => keptAbout(this.db, this.types, email),
      forgetAbout: (email) => void this.anonymizeAbout(email),
      changed: () => this.emitTags(["members"]),
    };
  }

  // ---------- addresses ----------

  /** Where each kind of page lives, e.g. posts under `blog`. Pages themselves are always at the top. */
  addresses(p: Principal): { type: string; prefix: string; chosen: boolean }[] {
    this.allow(p, {
      can: "see",
      table: "settings",
      to: "see where each kind of page lives",
      person: true,
    });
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
    this.allow(p, { can: "write", table: "settings", to: "change where pages live", person: true });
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
      this.allow(p, { can: "publish", table: type, to: `move every ${this.one(type)}` });

    const moves: { id: string; locale: string; from: string; to: string }[] = [];
    this.change(() => {
      for (const { type, prefix } of changes) {
        const live = this.db.ask<{ path: string; locale: string; id: string }>(
          "SELECT r.path, r.locale, r.document_id AS id FROM routes r JOIN documents d ON d.id = r.document_id WHERE d.type = ?",
          type,
        );
        // The last part stays as it is: it's the published slug, whatever a draft says.
        for (const { id, locale, path } of live) {
          const to = `/${[prefix, path.slice(path.lastIndexOf("/") + 1)].filter(Boolean).join("/")}`;
          moves.push({ id, locale, from: path, to });
        }
        this.db.addresses.put({ type, prefix });
      }
      this.moveRoutes(moves);
      for (const { type, prefix } of changes)
        this.audit(
          p,
          "addresses.set",
          `type:${type}`,
          `Moved every ${this.one(type)} to /${prefix}${prefix ? "/" : ""}…`,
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
    this.allow(p, { can: "create", table: "redirects", to: "add redirects" });
    const bad = (reason: string) => new ContentFlurryError("CF-RED001", { from, to, reason });
    const isPath = (path: string) => /^\/(?!\/)/.test(path) && !/[\s\\]/.test(path);
    if (!isPath(from) || !isPath(to)) throw bad("both must be paths on this site");
    if (from === to) throw bad("it would point to itself");
    const locale = this.defaultLocale;
    const onward = this.db.redirects.find({ fromPath: to, locale }).first();
    if (onward) to = onward.toPath;
    if (from === to) throw bad("it would point to itself");
    this.change(() => {
      // Keep redirects one hop long: anything that pointed at `from` now goes straight to `to`.
      this.db.redirects.find({ toPath: from, locale }).set({ toPath: to });
      this.db.redirects.put({ fromPath: from, locale, toPath: to, status });
      this.audit(p, "redirect.set", from, `Redirected ${from} to ${to}`);
    });
    this.liveMedia = null;
    for (const listener of this.listeners) listener(["routes"]);
  }

  /** All redirects, e.g. to find a page's old address. */
  redirects(p: Principal): { from: string; to: string; status: number }[] {
    this.allow(p, { can: "see", table: "redirects", to: "see redirects" });
    const rows = this.db.redirects
      .find({ locale: this.defaultLocale })
      .oldest("fromPath")
      .limit(10000)
      .all();
    return rows.map((r) => ({ from: r.fromPath, to: r.toPath, status: r.status }));
  }

  /** Sources content was imported from, e.g. `wordpress:example.com`. */
  importSources(p: Principal): string[] {
    this.allow(p, { can: "see", table: "settings", to: "see what was imported" });
    const rows = this.db.ask<{
      source: string;
    }>("SELECT DISTINCT source FROM imports ORDER BY source");
    return rows.map((r) => r.source);
  }

  /** What was already imported from `source`: external id → local id. Lets an import run again safely. */
  imported(p: Principal, source: string): Map<string, string> {
    this.allow(p, { can: "see", table: "settings", to: "see what was imported" });
    const rows = this.db.imports.find({ source }).all();
    return new Map(rows.map((r) => [r.externalId, r.localId]));
  }

  recordImport(p: Principal, source: string, externalId: string, localId: string): void {
    this.allow(p, { can: "write", table: "settings", to: "import content" });
    this.db.imports.put({ source, externalId, localId });
  }

  /** Turn email off: the account and everything waiting are deleted. */
  removeMail(p: Principal): void {
    this.allow(p, { can: "write", table: "settings", to: "turn email off", person: true });
    if (this.members.settings())
      throw new ContentFlurryError("CF-MAIL001", {
        reason: "members sign in by email. Turn members off first",
      });
    if (this.subscribers.settings())
      throw new ContentFlurryError("CF-MAIL001", {
        reason: "subscribers get your new posts by email. Turn subscribers off first",
      });
    this.change(() => {
      this.db.mailSettings.remove();
      this.forgetAddresses();
      this.db.mailWaiting.every().remove();
      this.audit(p, "mail.remove", "mail", "Turned email off");
    });
  }

  protected override hears(p: Principal, email: string): boolean {
    return this.users.hearsFrom(p.id, email);
  }

  /** Email members or people of a plugin's kind. `why` is in the plugin's words that the owner approved. */
  emailUsers(
    p: Principal,
    kind: string,
    users: readonly User[],
    message: { subject: string; text: string; why: string },
  ): number {
    this.users.may(p, "email", kind);
    const people = users.map(({ id, email }) => ({ email, person: `${kind}/${id}` }));
    return this.mailEach(p, people, message);
  }

  /** Email staff by role or id. An owner gets it with the site's other notices, if they want those. */
  emailStaff(
    p: Principal,
    which: { id?: unknown; role?: unknown },
    message: { subject: string; text: string },
  ): number {
    const onlyOwners = which.role === "owner" && p.people?.includes("email:owner");
    if (!onlyOwners) this.users.may(p, "email", "staff");
    const found = this.workers().filter(
      (s) =>
        (which.id === undefined || s.id === which.id) &&
        (which.role === undefined || s.roles.includes(String(which.role))),
    );
    const owners = found.filter((s) => s.roles.includes("owner"));
    const told = owners.length && this.mailFromPlugin(p, message.subject, message.text);
    const people = found.flatMap(({ email, roles }) =>
      email && !roles.includes("owner") ? [{ email, person: null }] : [],
    );
    return (
      (told ? owners.length : 0) +
      this.mailEach(p, people, { ...message, why: "you work on this site" })
    );
  }

  /** Who works here now: names and roles, and never an address. A plugin needs `people:read:staff`. */
  staff(p: Principal): { id: string; name: string; roles: string[] }[] {
    this.users.may(p, "read", "staff");
    return this.workers().map(({ id, name, roles }) => ({ id, name, roles }));
  }

  private workers(): { id: string; name: string; email: string | null; roles: string[] }[] {
    return this.db.principals
      .find({ kind: "user", removedAt: { $exists: false } })
      .oldest("createdAt")
      .all()
      .filter((row) => !this.stopped(row))
      .map(({ id, name, email }) => ({ id, name, email, roles: this.rolesOf(id) }));
  }

  // ---------- records about people (D-211, D-213) ----------

  /** Where the business keeps its records, and how long the law there says to keep them. */
  recordKeeping(): { place: RecordPlace; years: number } {
    const row = this.db.recordSettings.get();
    const place = (row?.place ?? defaultRecordPlace) as RecordPlace;
    return {
      place,
      years: row?.years ?? (place === "other" ? 10 : recordPlaces[place].years),
    };
  }

  /** Choose where, and for how many years records the law needs are kept after someone is erased. */
  saveRecordKeeping(p: Principal, place: RecordPlace, years: number): void {
    this.allow(p, { can: "write", table: "settings", to: "choose how long records are kept" });
    if (place !== "other" && !Object.hasOwn(recordPlaces, place))
      throw new ContentFlurryError("CF-MEM009", { reason: "choose a place from the list" });
    if (!Number.isInteger(years) || years < 1 || years > 30)
      throw new ContentFlurryError("CF-MEM009", {
        reason: "use a whole number of years from 1 to 30",
      });
    this.change(() => {
      this.db.recordSettings.save({ place, years });
      this.audit(p, "settings.records", "records", `Records the law needs are kept ${years} years`);
    });
  }

  /**
   * Someone asked to be forgotten who may never have joined, such as a guest who bought something.
   * Takes what's about them out of what plugins keep. Returns how many items it changed.
   */
  forgetSomeone(p: Principal, email: string): number {
    this.allow(p, { can: "write", table: "settings", to: "erase what's kept about someone" });
    const address = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))
      throw new ContentFlurryError("CF-MEM009", { reason: "use an email address" });
    let n = 0;
    this.erase(() => {
      n = this.anonymizeAbout(address);
      this.db.pluginMail.find({ email: address }).remove();
      this.groups.forget(address);
      this.users.forget(address);
      this.audit(
        p,
        "person.forget",
        "records",
        `Took someone's details out of ${n} ${n === 1 ? "item" : "items"}`,
      );
    });
    return n;
  }

  /** Take what's about whoever has this address out of every item about them. */
  private anonymizeAbout(email: string, only?: readonly string[]): number {
    const items = keptAbout(this.db, this.types, email).filter(
      ({ type }) => !only || only.includes(type),
    );
    for (const { id, type } of items) {
      const def = this.types[type];
      if (def) anonymize(this.db, def, id, this.now());
      this.emitTags([`doc:${id}`, `type:${type}`]);
    }
    return items.length;
  }

  /**
   * Take personal details out of items their type keeps them no longer, and release what the law no
   * longer needs from items about people who were erased.
   */
  pruneKeptAbout(): number {
    const due = overdueAbout(this.db, this.types, this.now());
    const { years } = this.recordKeeping();
    const now = this.now();
    const released = this.db.heldForTax
      .every()
      .all()
      .flatMap((h) => {
        const row = this.db.documents.find({ id: h.documentId }).first();
        if (!row) return [{ id: h.documentId, type: "" }];
        return keptUntil(row.createdAt, years) <= now ? [{ id: row.id, type: row.type }] : [];
      });
    if (due.length || released.length)
      this.erase(() => {
        for (const { id, type } of due) {
          const def = this.types[type];
          if (def) anonymize(this.db, def, id, now);
          this.audit(
            keeping,
            "content.expire",
            id,
            `Took the personal details out of a ${this.one(type)} kept as long as its kind says`,
          );
        }
        for (const { id, type } of released) {
          const personal = this.types[type]?.personal;
          if (personal) scrubFields(this.db, id, personalFields(personal));
          this.db.heldForTax.find({ documentId: id }).remove();
          if (type)
            this.audit(
              keeping,
              "content.expire",
              id,
              `Took out the details the law needed on a ${this.one(type)} for ${years} years`,
            );
        }
      });
    for (const { id, type } of [...due, ...released])
      if (type) this.emitTags([`doc:${id}`, `type:${type}`]);
    return due.length + released.length;
  }

  pruneSignIns(): number {
    const now = this.now();
    const sessions = this.signIns.prune() + this.emailCodes.prune();
    const invites = this.db.invites
      .find({ usedAt: { $exists: true } }, { expiresAt: { $lte: now } })
      .remove();
    const old = new Date(Date.parse(now) - endedKeyDays * 86_400_000).toISOString();
    const keys = this.db.apiKeys.find({ expiresAt: { $lte: old } }).all();
    this.tx(() =>
      endKeys(
        this.db,
        keys.map((k) => k.principalId),
        now,
      ),
    );
    return sessions + invites + keys.length + this.members.prune() + this.comments.prune();
  }

  auditLog(p: Principal, limit = 100): ActivityEntry[] {
    return this.activity(p, { limit }).entries;
  }

  /** Whether anything but the site changed the activity log. */
  checkActivity(p: Principal): SealCheck {
    this.allow(p, { can: "see", table: "activity", to: "read the audit log" });
    return this.activitySeal.check();
  }

  /** The owner has seen that something in the log doesn't fit. From here on it's checked as it is now. */
  acceptActivity(p: Principal): void {
    this.requireOwner(p, "accept a changed activity log");
    this.allow(p, { can: "see", table: "activity", to: "accept a changed log", confirm: true });
    const { broken } = this.activitySeal.check();
    if (!broken) return;
    this.change(() => {
      this.activitySeal.sealAgain();
      const where = broken.at ? `, from ${broken.at.slice(0, 16).replace("T", " ")} UTC on` : "";
      this.audit(p, "activity.accept", "activity", `Saw that this log had been changed${where}`);
    });
  }

  /**
   * Recent errors with their stack traces, newest first: for the owner only, not managers or agents,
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
    return Boolean(this.errorLog) && p.kind === "user" && isOwner(p);
  }

  private requireOwner(p: Principal, action: string): void {
    if (p.kind === "user" && isOwner(p)) return;
    this.recordSecurity({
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
    this.allow(p, { can: "see", table: "activity", to: "read the audit log" });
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
      this.db.ask<{ n: number }>(`SELECT count(*) AS n FROM audit_log ${clause}`, ...args)[0]?.n ??
      0;
    const rows = this.db.ask<{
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
}
