/**
 * Drafts and versions of records: what's live, what's being worked on, and what each looked like
 * before. A record points to its live version and its draft; each save is a version of its own, so
 * nothing written is lost. It knows nothing about who may do what: the app checks that first.
 *
 *     const drafts = new Drafts(store, { now, newId, same });
 *     const saved = drafts.save(id, { title: "Hello" }, { base, by: "ann" });
 *     drafts.publish(id);
 */

/** Where a record's versions point. */
export interface Pointers {
  /** The version that's live, or null. */
  live: string | null;
  /** The version being worked on, or null when it's the live one. */
  draft: string | null;
}

/** One version of a record, as saved. */
export interface Version<D> {
  id: string;
  data: D;
  by: string;
  at: string;
  message: string | null;
}

/** Where the drafts keep what they keep: the app's own tables. */
export interface DraftStore<D> {
  pointers(id: string): Pointers | null;
  point(id: string, to: Pointers): void;
  version(id: string): Version<D> | null;
  /** A record's versions, newest first, without what they say. */
  versions(record: string): Omit<Version<D>, "data">[];
  add(record: string, version: Version<D> & { parent: string | null }): void;
  /** Put a record in the trash, with when, or take it out (`null`). */
  trash(record: string, at: string | null): void;
  /** Change what a version says, when an autosave adds to the one before. */
  rewrite(id: string, data: D): void;
}

/** What a save did. */
export type Saved =
  /** Nothing changed, so no version was made. */
  | { kind: "same" }
  /** It says what's live again, so the draft went. */
  | { kind: "live" }
  /** An autosave added to the version before. */
  | { kind: "merged"; version: string }
  | { kind: "new"; version: string };

/** Someone saved since the version a save started from. */
export class Conflict extends Error {
  readonly latest: string | null;
  constructor(latest: string | null) {
    super("The record changed since it was opened.");
    this.latest = latest;
  }
}

export interface DraftOptions<D> {
  now(): string;
  newId(): string;
  /** Whether two versions say the same. */
  same(a: D, b: D): boolean;
  /** How long an autosave adds to the version before it, instead of making one. */
  autosaveMinutes?: number;
}

/** The version a record is at: its draft, or else what's live. */
export const head = (to: Pointers): string | null => to.draft ?? to.live;

export class Drafts<D> {
  private readonly store: DraftStore<D>;
  private readonly options: DraftOptions<D>;

  constructor(store: DraftStore<D>, options: DraftOptions<D>) {
    this.store = store;
    this.options = options;
  }

  /** A new record's first version, as a draft. Says the version's id. */
  start(record: string, data: D, by: string, message: string | null = null): string {
    const id = this.options.newId();
    this.store.add(record, { id, data, by, at: this.options.now(), message, parent: null });
    this.store.point(record, { live: null, draft: id });
    return id;
  }

  /**
   * Save what a record says now, from the version someone opened (`base`). Saving the same makes no
   * version, and saving what's live again drops the draft. An autosave by the same person, of the
   * same writing, adds to their version before while it's fresh, unless `keep` says that version
   * has to stay as it is, such as when it's scheduled.
   */
  save(
    record: string,
    data: D,
    how: {
      base: string | null;
      by: string;
      message?: string | null;
      autosave?: string;
      keep?: boolean;
    },
  ): Saved {
    const to = this.pointers(record);
    const at = head(to);
    if (at !== how.base) throw new Conflict(at);
    if (to.live && at !== to.live && !how.keep && this.says(to.live, data)) {
      this.store.point(record, { live: to.live, draft: null });
      return { kind: "live" };
    }
    if (at && this.says(at, data)) return { kind: "same" };
    if (how.autosave && to.draft && to.draft !== to.live && !how.keep) {
      const before = this.store.version(to.draft);
      const minutes = this.options.autosaveMinutes ?? 30;
      const fresh =
        before && Date.parse(this.options.now()) - Date.parse(before.at) < minutes * 60_000;
      if (fresh && before.by === how.by && before.message === how.autosave) {
        this.store.rewrite(to.draft, data);
        return { kind: "merged", version: to.draft };
      }
    }
    const id = this.options.newId();
    const message = how.autosave ?? how.message ?? null;
    this.store.add(record, { id, data, by: how.by, at: this.options.now(), message, parent: at });
    this.store.point(record, { live: to.live, draft: id });
    return { kind: "new", version: id };
  }

  /** A record's versions, newest first, and which is live and which it's at. */
  history(record: string): (Omit<Version<D>, "data"> & { live: boolean; current: boolean })[] {
    const to = this.pointers(record);
    const at = head(to);
    return this.store
      .versions(record)
      .map((v) => ({ ...v, live: v.id === to.live, current: v.id === at }));
  }

  /** Make the draft live. Says the version that's live now. */
  publish(record: string): string {
    const to = this.pointers(record);
    if (!to.draft) throw new Error("There's no draft to publish.");
    this.store.point(record, { live: to.draft, draft: null });
    return to.draft;
  }

  /** Take it off the site. What was live stays, as the draft, so nothing is lost. */
  unpublish(record: string): void {
    const to = this.pointers(record);
    this.store.point(record, { live: null, draft: head(to) });
  }

  /** Drop the draft, so what's live is what it says again. */
  discard(record: string): void {
    const to = this.pointers(record);
    if (!to.draft || !to.live) throw new Error("There's no draft beside what's live to discard.");
    this.store.point(record, { live: to.live, draft: null });
  }

  /** Move it to the trash. Its versions stay, so it can come back. */
  trash(record: string): void {
    this.pointers(record);
    this.store.trash(record, this.options.now());
  }

  /**
   * Bring it back from the trash, as a draft even if it was live: going live again is a step of its
   * own. With `changed`, it comes back saying that, as a new version. Says the version it's at.
   */
  untrash(record: string, changed?: { data: D; by: string; message: string | null }): string {
    const to = this.pointers(record);
    let at = head(to);
    if (changed) {
      const id = this.options.newId();
      this.store.add(record, { id, ...changed, at: this.options.now(), parent: at });
      at = id;
    }
    this.store.point(record, { live: null, draft: at });
    this.store.trash(record, null);
    return at as string;
  }

  private says(version: string, data: D): boolean {
    const saved = this.store.version(version);
    return saved !== null && this.options.same(saved.data, data);
  }

  private pointers(record: string): Pointers {
    const to = this.store.pointers(record);
    if (!to) throw new Error(`There's no record ${record}.`);
    return to;
  }
}
