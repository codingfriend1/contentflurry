import { check } from "@contentflurry/collections/validation";
import { shortIp } from "@contentflurry/middleware";
import {
  type ContentType,
  type FieldDef,
  isCollection,
  type PluginContentType,
  typeToZod,
} from "@contentflurry/schema";
import type { z } from "zod";
import type { Principal } from "../../access/principal.ts";
import {
  type Conditions,
  fieldNameProblem,
  kindNameProblem,
  matches,
  sensitiveProblem,
} from "../../access/role.ts";
import { builtInTypes } from "../../content/built-in-types.ts";
import { isPluginKind, wordsFor } from "../../content/type-names.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { plainIssue } from "../../errors/did-you-mean.ts";
import type { ErrorLog } from "../../log/error-log.ts";
import { ActivitySeal } from "../activity-seal.ts";
import type { Database } from "../database.ts";
import { sameData, uuidv7 } from "./helpers.ts";
import type { ActivityEntry, Data, DocRow, FieldAccess } from "./types.ts";

/** What comes before the slug in a pattern like `/blog/:slug`, or null when it's another shape. */
function prefixOf(route: string | undefined): string | null {
  return route?.match(/^\/(?:([^:]+)\/)?:slug$/)
    ? route.slice(1, -":slug".length).replace(/\/$/, "")
    : null;
}

const routeUnder = (prefix: string) => (prefix ? `/${prefix}/:slug` : "/:slug");

export interface BrokerOptions {
  db: Database;
  types?: Record<string, ContentType>;
  defaultLocale?: string;
  /** Where uploaded files are stored. Without it, media can be read but not added. */
  mediaDir?: string;
  /**
   * Types that hold people's personal data, such as messages from a plugin's form. AI agents
   * can't touch them through their defaults or wildcards, only with a grant that names the type.
   */
  collectedTypes?: readonly string[];
  /** How many versions of each document to keep (the live one and the draft are always kept). */
  keepVersions?: number;
  /** How many days of activity (sign-ins, refused requests, changes) to keep. */
  keepActivityDays?: number;
  /**
   * Told about every activity entry once it's saved, so the server log carries the same trail as
   * the Activity page (for log collectors and auditors).
   */
  onActivity?: (entry: ActivityEntry) => void;
  /** Where backups are kept. Without it, backups aren't available. */
  backupDir?: string;
  /** Recent errors, for the owner. Without it, none are kept. */
  errorLog?: ErrorLog;
  /** False: don't ask people to confirm it's them first (a demo sandbox has no passkeys). */
  confirmChanges?: boolean;
  clock?: () => Date;
  /** The site's secret, which seals the activity log. Only tests go without. */
  secret?: string;
  /** The site's own address, so a full link to it counts as one to the site itself. */
  siteUrl?: string | undefined;
  /**
   * What the site keeps about each person who works here, such as a plan, for permissions that depend
   * on whoever asks. A field marked `self` is one they can change themselves.
   */
  peopleFields?: Record<string, FieldDef>;
}

/** What every part of the broker stands on: the database, the site's content types, the activity log, and telling the rest of the site that something changed. */
export abstract class Store {
  readonly types: Record<string, ContentType>;
  /** The site's people fields (`BrokerOptions.peopleFields`). */
  readonly peopleFields: Record<string, FieldDef>;
  protected readonly collectedTypes: Set<string>;
  /** The types this site made (D-165). */
  protected readonly made = new Set<string>();
  /** The types plugins own, as they describe them. */
  protected readonly pluginDefs = new Map<string, PluginContentType>();
  readonly defaultLocale: string;
  protected readonly db: Database;
  protected readonly mediaDir: string | undefined;
  protected readonly keepVersions: number;
  /** How many days of activity are kept. */
  readonly keepActivityDays: number;
  /** Where each kind of page lives unless the owner chose otherwise (see `addresses`). */
  protected readonly usualPrefixes = new Map<string, string>();
  protected prefixes: { version: number; chosen: Map<string, string> } | null = null;
  protected readonly activitySeal: ActivitySeal;
  private readonly onActivity: ((entry: ActivityEntry) => void) | undefined;
  protected readonly backupDir: string | undefined;
  protected readonly errorLog: ErrorLog | undefined;
  protected readonly clock: () => Date;
  /** The types in the site's settings file. Its owner changes those; nobody else does. */
  protected readonly ownTypes: string[];
  /** Fields the site added and removed again, by type. Nobody sees what's in them, and it's kept. */
  protected readonly removedFields = new Map<string, ReadonlySet<string>>();
  protected readonly validators = new Map<string, { full: z.ZodObject; draft: z.ZodObject }>();
  protected readonly listeners = new Set<(tags: string[]) => void>();

  protected readonly confirmChanges: boolean;
  /** Goes up whenever what's live may have changed, for what's worked out from it and kept. */
  protected changes = 0;

  /**
   * What one of this kind is called in the middle of a sentence, such as "post". Doesn't ask the database,
   * so it can be used on every read. `called` gives the words the owner chose.
   */
  protected one(type: string): string {
    return wordsFor(type, this.types[type]).one.toLowerCase();
  }

  protected plural(type: string): string {
    return wordsFor(type, this.types[type]).many.toLowerCase();
  }

  constructor(options: BrokerOptions) {
    this.siteUrl = options.siteUrl;
    this.confirmChanges = options.confirmChanges ?? true;
    this.backupDir = options.backupDir;
    this.errorLog = options.errorLog;
    this.keepVersions = Math.max(2, options.keepVersions ?? 30);
    this.keepActivityDays = Math.max(7, options.keepActivityDays ?? 90);
    this.onActivity = options.onActivity;
    this.peopleFields = { ...options.peopleFields };
    this.collectedTypes = new Set(options.collectedTypes ?? []);
    this.db = options.db;
    this.activitySeal = new ActivitySeal(options.db, options.secret ?? "");
    this.mediaDir = options.mediaDir;
    // No prototype, so an address like /admin/new/constructor finds nothing.
    this.types = Object.assign(Object.create(null), builtInTypes, options.types);
    this.ownTypes = Object.keys(options.types ?? {});
    for (const [type, def] of Object.entries(this.types)) {
      this.checkNames(type, def);
      // A copy, since a site can add fields to it.
      this.types[type] = this.addressed(type, { ...def });
    }
    this.defaultLocale = options.defaultLocale ?? "en";
    this.clock = options.clock ?? (() => new Date());
    // Lists ask the same question as a single item, so they can't disagree about a condition.
    this.db.function("cf_matches", { deterministic: false }, (type, where, data) =>
      typeof data === "string" &&
      matches(
        JSON.parse(String(where)) as Conditions,
        JSON.parse(data) as Data,
        this.types[String(type)],
      )
        ? 1
        : 0,
    );
  }

  /** Configs and plugins are checked with a kinder message before they get here. */
  protected checkNames(type: string, def: ContentType): void {
    const problem =
      (isPluginKind(type) ? null : kindNameProblem(type)) ??
      Object.keys(def.fields).map(fieldNameProblem).find(Boolean) ??
      sensitiveProblem(def);
    if (problem) throw new Error(`A name in the type ${type} can't be used: ${problem}.`);
  }

  /** Called after a change to live content commits, with the cache tags it invalidates. */
  onPublicChange(listener: (tags: string[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A number that changes when another process, such as an import in a terminal, changes the database. */
  dataVersion(): number {
    return this.db.ask<{ dataVersion: number }>("PRAGMA data_version")[0]?.dataVersion ?? 0;
  }

  /** The owner's choices, read again when another process (such as an import in a terminal) changed the database. */
  protected chosenPrefixes(): Map<string, string> {
    const version = this.dataVersion();
    if (this.prefixes?.version !== version) {
      const rows = this.db.addresses.all();
      this.prefixes = { version, chosen: new Map(rows.map((r) => [r.type, r.prefix])) };
    }
    return this.prefixes.chosen;
  }

  /**
   * Record something that matters for security but isn't a change to content: a sign-in, a
   * sign-out, a refused or rate-limited request. Called by trusted core code only; nothing the
   * request sent is stored, and the address is shortened so it isn't personal data on its own.
   */
  recordSecurity(event: {
    action: string;
    summary: string;
    principalId?: string;
    forId?: string | undefined;
    target?: string;
    ip?: string;
  }): void {
    const entry: ActivityEntry = {
      at: this.now(),
      principalId: event.principalId ?? "system:signin",
      ...(event.forId ? { forId: event.forId } : {}),
      action: event.action,
      target: (event.target ?? "").slice(0, 200),
      summary: event.summary.slice(0, 200),
      ip: event.ip ? shortIp(event.ip) : null,
    };
    if (this.refused && event.action === "request.denied") this.refused.push(entry);
    else this.logEntry(entry);
  }

  // ---------- types and their fields ----------

  protected readonly siteUrl: string | undefined;

  /** A type whose address the owner can change. Others come back as they are. */
  protected addressed(type: string, def: ContentType): ContentType {
    const usual = isCollection(def) && type !== "pages" ? prefixOf(def.route) : null;
    if (usual === null) {
      this.usualPrefixes.delete(type);
      return def;
    }
    this.usualPrefixes.set(type, usual);
    // Read through, so every part of the site follows the owner's choice as soon as it's made.
    return Object.defineProperty({ ...def }, "route", {
      enumerable: true,
      get: () => routeUnder(this.chosenPrefixes().get(type) ?? usual),
    });
  }

  /** What an item says: its latest draft, or what's live. Roles also decide about what's in the trash. */
  protected dataNow(id: string, live: boolean): Data {
    const row = this.db.documents.find({ id }).first();
    const version = live
      ? row?.publishedVersionId
      : (row?.draftVersionId ?? row?.publishedVersionId);
    return version ? this.versionData(version) : {};
  }

  protected titleOf(type: string): string {
    return this.types[type]?.titleField ?? "title";
  }

  protected visible(read: FieldAccess["read"], data: Data): Data {
    return read === "all"
      ? data
      : Object.fromEntries(Object.entries(data).filter(([name]) => read.includes(name)));
  }

  /** The fields that differ between two versions. */
  protected changed(type: string, a: Data, b: Data): string[] {
    const fields = this.types[type]?.fields ?? {};
    return Object.keys(fields).filter((k) => !sameData({ [k]: a[k] }, { [k]: b[k] }, fields));
  }

  protected isShared(documentId: string, principalId: string): boolean {
    return this.db.shares.find({ documentId, principalId }).any();
  }

  protected typeDef(type: string): ContentType {
    const def = this.types[type];
    if (!def)
      throw new ContentFlurryError("CF-DOC005", {
        type,
        known: Object.keys(this.types).join(", "),
      });
    return def;
  }

  /** Only what the type has a field for today. */
  protected known(type: string, data: Data): Data {
    const fields = this.types[type]?.fields ?? {};
    return Object.fromEntries(Object.entries(data).filter(([k]) => Object.hasOwn(fields, k)));
  }

  /** The data without what's in fields that were removed. */
  protected withoutRemoved(type: string, data: Data): Data {
    const removed = this.removedFields.get(type);
    if (!removed?.size) return data;
    return Object.fromEntries(Object.entries(data).filter(([k]) => !removed.has(k)));
  }

  protected validate(type: string, data: Data, mode: "draft" | "full"): Data {
    let v = this.validators.get(type);
    if (!v) {
      const full = typeToZod(this.typeDef(type));
      v = { full, draft: full.partial() };
      this.validators.set(type, v);
    }
    const result = (mode === "full" ? v.full : v.draft).safeParse(data);
    if (result.success) return result.data as Data;
    // Each in a sentence about the field, as a form says it, never in the checking library's words.
    // Code that saved it is told the name it used too.
    const named = Object.fromEntries(
      Object.entries(this.typeDef(type).fields).map(([name, f]) => [
        name,
        { ...f, label: f.label && f.label !== name ? `${f.label} (${name})` : name },
      ]),
    );
    const { problems } = check(named, data, { partial: mode !== "full" });
    const issues = problems.length
      ? problems.map((p) => p.problem).join(" ")
      : result.error.issues.map((i) => plainIssue(v.full, i)).join("; ");
    throw new ContentFlurryError("CF-DOC002", { type, issues });
  }

  protected row(id: string): DocRow {
    // Comments are items too, and only `comments` reads and changes them, with its own rules.
    const row = this.db.documents
      .find({ id, type: { $ne: "comments" }, deletedAt: { $exists: false } })
      .first();
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "document", id });
    return row;
  }

  protected versionData(versionId: string, documentId?: string): Data {
    const row = this.db.versions.find({ id: versionId }).only("documentId", "data").first();
    if (!row || (documentId && row.documentId !== documentId)) {
      throw new ContentFlurryError("CF-DOC001", { what: "version", id: versionId });
    }
    return row.data;
  }

  protected versionCreatedAt(versionId: string): string {
    return this.db.versions.find({ id: versionId }).only("createdAt").first()?.createdAt ?? "";
  }

  /** When what this version says last changed: when it was saved, unless an import or a tidy-up said. */
  protected versionEditedAt(versionId: string): string {
    const row = this.db.versions.find({ id: versionId }).only("createdAt", "editedAt").first();
    return row?.editedAt ?? row?.createdAt ?? "";
  }

  /**
   * `logged` is what the server log says when the summary names a person: that log leaves the site
   * (to the host, or an auditor's tools), where erasing someone can't reach. The ids are there too.
   */
  protected audit(
    p: Principal,
    action: string,
    target: string,
    summary: string,
    logged = summary,
  ): void {
    const who = { principalId: p.id, ...(p.for ? { forId: p.for.id } : {}) };
    this.logEntry({ at: this.now(), ...who, action, target, summary, ip: null }, logged);
  }

  private logEntry(entry: ActivityEntry, logged = entry.summary): void {
    this.logged++;
    const row = { ...entry, id: uuidv7(), forId: entry.forId ?? null };
    // Reading the last seal and adding one after it has to be one step, for a command that runs
    // beside the server.
    const add = () => this.activitySeal.add(row);
    const seal = this.pendingActivity ? add() : this.tx(add);
    this.announce({ ...entry, summary: logged, seal });
  }

  // Entries written inside a transaction are announced only once it commits, so the log never
  // shows a change that was rolled back.
  private pendingActivity: ActivityEntry[] | null = null;
  /** Pages to draw again once `together` is done. Null when it isn't running. */
  private pendingTags: string[] | null = null;
  /** What was refused during `together`: it stays in the log when everything else is undone. */
  private refused: ActivityEntry[] | null = null;
  private announce(entry: ActivityEntry): void {
    if (!this.onActivity) return;
    if (this.pendingActivity) this.pendingActivity.push(entry);
    else this.safeAnnounce(entry);
  }
  private safeAnnounce(entry: ActivityEntry): void {
    try {
      this.onActivity?.(entry);
    } catch {
      // Logging must never stop a save.
    }
  }

  private logged = 0;

  /**
   * Make a change: all of it, or nothing. One without a line in the activity log (see `audit`) is a
   * mistake in the code, so it isn't saved. What isn't worth a line, such as a list view someone
   * keeps, and what the site does by itself use `tx`.
   */
  protected change<T>(run: () => T): T {
    return this.tx(() => {
      const rows = () => this.db.ask<{ n: number }>("SELECT total_changes() AS n")[0]?.n;
      const [before, lines] = [rows(), this.logged];
      const result = run();
      if (this.logged === lines && rows() !== before)
        throw new Error("This change has no line in the activity log. Call audit() in it.");
      return result;
    });
  }

  /** Save everything `fn` does, or nothing when it throws. */
  protected tx<T>(fn: () => T): T {
    if (this.pendingTags) return this.part(fn);
    this.db.exec("BEGIN IMMEDIATE");
    this.pendingActivity = [];
    try {
      const result = fn();
      this.db.exec("COMMIT");
      const done = this.pendingActivity;
      this.pendingActivity = null;
      for (const entry of done) this.safeAnnounce(entry);
      return result;
    } catch (err) {
      this.pendingActivity = null;
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  /**
   * Make several changes as one: all of them, or none when one fails. Pages are only drawn again once
   * it's all saved.
   */
  together<T>(fn: () => T): T {
    if (this.pendingTags) return this.part(fn);
    let tags: string[] = [];
    const refused: ActivityEntry[] = [];
    this.refused = refused;
    try {
      const result = this.tx(() => {
        this.pendingTags = [];
        try {
          const done = fn();
          tags = this.pendingTags;
          return done;
        } finally {
          this.pendingTags = null;
        }
      });
      if (tags.length) this.emitTags([...new Set(tags)]);
      return result;
    } finally {
      this.refused = null;
      for (const entry of refused) this.logEntry(entry);
    }
  }

  /** One of the changes in `together`. When it fails, only its own part is undone. */
  private part<T>(fn: () => T): T {
    const [lines, tags] = [this.pendingActivity?.length ?? 0, this.pendingTags?.length ?? 0];
    this.db.exec("SAVEPOINT part");
    try {
      const result = fn();
      this.db.exec("RELEASE part");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK TO part; RELEASE part");
      this.pendingActivity?.splice(lines);
      this.pendingTags?.splice(tags);
      throw err;
    }
  }

  protected emitTags(tags: string[]): void {
    this.changes++;
    if (this.pendingTags) {
      this.pendingTags.push(...tags);
      return;
    }
    for (const listener of this.listeners) listener(tags);
  }

  protected now(): string {
    return this.clock().toISOString();
  }
}
