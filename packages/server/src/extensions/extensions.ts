import {
  type Broker,
  ContentFlurryError,
  type ExtensionBase,
  type ExtensionKind,
  type ExtensionUpdate,
  type ExtensionVersion,
  errorFields,
  type Logger,
  type NewVersion,
  type NpmPackage,
  olderVersion,
  type PackageVersion,
  type Principal,
  type ThemeRelease,
} from "@contentflurry/core";
import { combine, type Files, sameFiles } from "./merge.ts";
import { fetchPackage, packageFrom } from "./npm.ts";
import type { NpmKeys } from "./npm-signature.ts";

export interface ExtensionOptions {
  broker: Broker;
  log: Logger;
  /** How to reach npm. Without it, nothing from npm is offered. */
  npm?: typeof fetch;
  /** The keys that npm signs with, for tests. */
  npmKeys?: NpmKeys | undefined;
}

/** A theme or plugin that doesn't work with the version that runs, for whoever updates the site (D-240). */
export interface Broken {
  /** Such as `the plugin “reactions”`. */
  what: string;
  why: string;
}

/** The newest version of something in use that this site knows, from npm or from ContentFlurry. */
export interface Newest {
  label: string;
  files: Files;
  releases: ThemeRelease[];
  source: PackageVersion | null;
}

/** What an update would put in use. */
export interface FoundUpdate extends ExtensionUpdate {
  active: ExtensionVersion & { base: ExtensionBase };
  source: PackageVersion | null;
  /** The new version as it comes. */
  theirs: Files;
  /** The new version with the changes made here. Files in `clashes` are left out. */
  merged: Files;
}

/** How to update: `plain` leaves out the changes made here, `version` is the one the person saw. */
export interface UpdateChoice {
  plain?: boolean;
  version?: string | undefined;
  /** For a plugin: the permissions the person was shown. */
  permissions?: readonly string[];
}

/**
 * What themes and plugins have in common (D-156): finding one on npm, proposing a change, updating
 * it and keeping the changes made here. Each is a set of source files, and whatever is in use is a
 * version that can be gone back to. `name` is the plugin's, or `siteTheme`.
 */
export abstract class SiteExtensions {
  protected readonly broker: Broker;
  protected readonly log: Logger;
  private readonly kind: ExtensionKind;
  private readonly npm: typeof fetch | null;
  private readonly npmKeys: NpmKeys | undefined;

  constructor(kind: ExtensionKind, { broker, log, npm, npmKeys }: ExtensionOptions) {
    this.kind = kind;
    this.broker = broker;
    this.log = log;
    this.npm = npm ?? null;
    this.npmKeys = npmKeys;
  }

  // ---------- what's different for each ----------

  /** The source of the one in use, by path. */
  abstract sources(name: string): Files;
  /** Refuse files that can't be used, in words for whoever proposed them. Returns the permissions they ask for. */
  protected abstract check(made: NewVersion): Promise<readonly string[]>;
  /** The same for what npm had, in words for someone who didn't write it. */
  protected abstract checkPackage(found: NpmPackage): Promise<unknown>;
  protected abstract newest(active: ExtensionVersion & { base: ExtensionBase }): Newest | null;
  /** The version its own source names. */
  protected abstract versionIn(files: Files): string | null;
  protected abstract isSource(path: string): boolean;
  protected abstract readonly limits: { files: number; bytes: number };
  /** What a change is made from when no version is in use. */
  protected abstract original(name: string): ExtensionBase | null;

  // ---------- from npm ----------

  /** Whether this site can look on npm. */
  get offersNpm(): boolean {
    return this.npm !== null;
  }

  /** Ask npm for the newest version of a package, by whatever was typed, and keep the answer. */
  async look(p: Principal, typed: string): Promise<PackageVersion> {
    this.broker.npm.checkMayLook(p, this.kind);
    return this.fetch(packageFrom(typed, this.kind));
  }

  /** Ask npm for a newer version of one in use. */
  async checkNpm(p: Principal, name: string): Promise<void> {
    this.broker.npm.checkMayLook(p, this.kind);
    const source = this.npmSource(name);
    if (source) await this.fetch(source.package);
  }

  /** The same for all of them, for the daily look the owner turned on (D-098). */
  async checkAllNpm(): Promise<void> {
    if (!this.npm) return;
    for (const { source } of this.broker.extensions.allActive(this.kind)) {
      if (!source) continue;
      try {
        await this.fetch(source.package);
      } catch (err) {
        this.log.warn(`Couldn't check a ${this.kind} for a new version`, {
          package: source.package,
          ...errorFields(err),
        });
      }
    }
  }

  /** The npm package the one in use came from. */
  npmSource(name: string): PackageVersion | null {
    return this.broker.extensions.active(this.kind, name)?.source ?? null;
  }

  private async fetch(name: string): Promise<PackageVersion> {
    if (!this.npm) throw this.none(name);
    const found = await fetchPackage(this.kind, name, this.npm, this.npmKeys);
    if (this.size(found.files)) throw this.cant(name, `it's too large for a ${this.kind}`);
    await this.checkPackage(found);
    this.broker.npm.keep(this.kind, found);
    return { package: found.package, version: found.version };
  }

  // ---------- updating ----------

  /** The newer version of one in use, or null when there's nothing to update. */
  update(p: Principal, name: string): ExtensionUpdate | null {
    const found = this.findUpdate(p, name);
    if (!found) return null;
    const { label, from, to, releases, changed, clashes } = found;
    return { label, from, to, releases, changed, clashes };
  }

  private findUpdate(p: Principal, name: string): FoundUpdate | null {
    this.broker.extensions.find(p, this.kind);
    const active = this.broker.extensions.active(this.kind, name);
    // Without a version the site uses the folder itself. Without a base, it was written here.
    if (!active?.base) return null;
    const { base, files } = active;
    const next = this.newest({ ...active, base });
    if (!next || sameFiles(base.files, next.files) || sameFiles(files, next.files)) return null;
    const from = this.versionIn(base.files);
    const to = this.versionIn(next.files);
    // An older ContentFlurry brings older ones. That's not an update.
    if (olderVersion(to, from)) return null;
    return {
      label: next.label,
      from,
      to,
      releases: next.releases.filter((r) => olderVersion(from, r.version)),
      changed: !sameFiles(files, base.files),
      ...combine(base.files, files, next.files),
      active: { ...active, base },
      source: next.source,
      theirs: next.files,
    };
  }

  protected needUpdate(p: Principal, name: string): FoundUpdate {
    const found = this.findUpdate(p, name);
    if (!found) throw new ContentFlurryError("CF-EXT006", { name, page: this.page });
    return found;
  }

  /** The files an update would put in use: with the changes made here, or (`plain`) as it comes. */
  protected updated(p: Principal, name: string, plain: boolean) {
    const update = this.needUpdate(p, name);
    if (!plain && update.clashes.length) throw this.clash(update, update.clashes);
    return { update, files: plain ? update.theirs : update.merged };
  }

  /** Use the newer version. The one in use until now is kept, so this can be undone. */
  async applyUpdate(p: Principal, name: string, choice: UpdateChoice = {}): Promise<void> {
    const { plain = false, version } = choice;
    this.broker.extensions.checkMayUse(p, this.kind);
    const { update, files } = this.updated(p, name, plain);
    // npm may have had a newer one since the page was opened.
    if (version !== undefined && version !== (update.to ?? "")) throw this.changed(update.label);
    const kept = update.changed ? `, ${plain ? "without" : "with"} Claude's changes` : "";
    await this.use(p, {
      name,
      files,
      note: `Updated ${update.label}${update.to ? ` to ${update.to}` : ""}${kept}`,
      base: { name: update.active.base.name, files: update.theirs },
      replaces: update.active.id,
      source: update.source,
    });
  }

  /** Store a version and use it at once. Nothing is stored when `p` may not, or it can't be used. */
  protected async use(p: Principal, made: NewVersion): Promise<void> {
    this.broker.extensions.checkMayUse(p, this.kind, made.source);
    await this.check(made);
    const { id } = this.broker.extensions.create(p, this.kind, made);
    await this.broker.extensions.use(p, this.kind, made.name, id);
  }

  // ---------- changes made here ----------

  /** The new version's source as it comes, for Claude to combine with the changes made here. */
  newSources(p: Principal, name: string): Files {
    return this.needUpdate(p, name).theirs;
  }

  /**
   * Store changed files (null deletes one) as a new version, on top of the one in use. It's refused
   * when it can't be used, so a person only reviews working ones. With `update`, the changes go on
   * top of the newer version combined with what was changed here, and have to settle every clash.
   */
  async propose(
    p: Principal,
    name: string,
    changes: Record<string, string | null>,
    note: string,
    update = false,
  ): Promise<{ id: string; permissions: readonly string[] }> {
    const next = update ? this.needUpdate(p, name) : null;
    const open = next?.clashes.filter((path) => !Object.hasOwn(changes, path)) ?? [];
    if (next && open.length) throw this.clash(next, open);
    const files = { ...(next?.merged ?? this.sources(name)) };
    for (const [path, text] of Object.entries(changes)) {
      if (!this.isSource(path))
        throw new ContentFlurryError(this.kind === "theme" ? "CF-THM001" : "CF-PLG003", { path });
      if (text === null) delete files[path];
      else files[path] = text;
    }
    const large = this.size(files);
    if (large)
      throw new ContentFlurryError("CF-EXT008", {
        what: this.kind,
        detail: large,
        ...this.limits,
      });
    const active = this.broker.extensions.active(this.kind, name);
    const made: NewVersion = next
      ? {
          name,
          files,
          note,
          base: { name: next.active.base.name, files: next.theirs },
          replaces: next.active.id,
          source: next.source,
        }
      : {
          name,
          files,
          note,
          base: active ? active.base : this.original(name),
          source: active?.source,
        };
    const permissions = await this.check(made);
    return { id: this.broker.extensions.create(p, this.kind, made).id, permissions };
  }

  /** How much there is when that's more than allowed, or null. */
  private size(files: Files): string | null {
    const count = Object.keys(files).length;
    const bytes = Object.values(files).reduce((n, text) => n + Buffer.byteLength(text), 0);
    const { limits } = this;
    return count > limits.files || bytes > limits.bytes ? `${count} files, ${bytes} bytes` : null;
  }

  // ---------- what goes wrong ----------

  private get page(): string {
    return this.kind === "theme" ? "Theme" : "Plugins";
  }

  protected cant(name: string, reason: string): ContentFlurryError {
    return new ContentFlurryError("CF-EXT003", { name, reason, what: this.kind });
  }

  protected none(name: string): ContentFlurryError {
    return new ContentFlurryError("CF-EXT005", { name, what: this.kind, page: this.page });
  }

  protected changed(name: string): ContentFlurryError {
    return new ContentFlurryError("CF-EXT004", { name });
  }

  private clash({ label }: FoundUpdate, files: string[]): ContentFlurryError {
    return new ContentFlurryError("CF-EXT007", { name: label, files: files.join(", ") });
  }
}
