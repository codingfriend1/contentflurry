import type { Principal } from "../../access/principal.ts";
import { textOf } from "../../content/search.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { sizedName } from "../../media/sizes.ts";
import { namesImage } from "../../media/swap.ts";
import { People } from "./people.ts";
import type { Media, Origin } from "./types.ts";

const anyId = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;

/** Enough to find an image by, and few enough to read. */
const mostTags = 30;

/** A name tidied, and written like the one that's there already, so "food" and "Food" are one. */
const likeThere = (name: string, there: readonly string[], except?: string): string => {
  const tidy = name.replace(/\s+/g, " ").trim().slice(0, 60).trim();
  const same = (n: string) => n !== except && n.toLocaleLowerCase() === tidy.toLocaleLowerCase();
  return there.find(same) ?? tidy;
};

/** Looking at images: the library, where each one is used, and who may open it. */
export abstract class Images extends People {
  media(p: Principal, id: string): Media {
    this.allow(p, { can: "read", table: "images", to: "see images" });
    const m = this.mediaById(id);
    // The same answer as for one that doesn't exist, so nobody finds out what's being prepared.
    if (this.seesLiveImagesOnly(p) && !this.mediaIsPublic(id))
      throw new ContentFlurryError("CF-DOC001", { what: "image", id });
    return this.mediaFor(p, m);
  }

  /** A folder or tag can say what's being prepared, so it's only for who sees the whole library. */
  protected mediaFor(p: Principal, m: Media): Media {
    return this.seesLiveImagesOnly(p) ? { ...m, folder: "", tags: [] } : m;
  }

  /** Like other content, what live pages show is there for anyone, and the rest needs a role. */
  private seesLiveImagesOnly(p: Principal): boolean {
    return !this.holds(p, "see", "images");
  }

  /**
   * Images, newest first: by file name, alt text, caption or tag, or only those missing alt text. `after`
   * is the id of the last one seen; `total` counts them all.
   */
  listMedia(
    p: Principal,
    options: {
      search?: string;
      missingAlt?: boolean;
      /** Only ones in this folder, or with "" the ones in none. */
      folder?: string;
      /** Only ones with this tag. */
      tag?: string;
      /** Only ones that no page, live or draft, shows. */
      unused?: boolean;
      limit?: number;
      after?: string;
    } = {},
  ): { items: Media[]; total: number } {
    this.allow(p, { can: "read", table: "images", to: "see images" });
    const where: string[] = ["deleted_at IS NULL"];
    const args: string[] = [];
    const search = options.search?.trim();
    if (search) {
      const like = `%${search.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
      const found = [
        "filename LIKE ? ESCAPE '\\'",
        "alt LIKE ? ESCAPE '\\'",
        "caption LIKE ? ESCAPE '\\'",
      ];
      if (!this.seesLiveImagesOnly(p))
        found.push("EXISTS (SELECT 1 FROM json_each(media.tags) WHERE value LIKE ? ESCAPE '\\')");
      where.push(`(${found.join(" OR ")})`);
      args.push(...found.map(() => like));
    }
    if (options.missingAlt) where.push("trim(alt) = ''");
    if (options.folder !== undefined && !this.seesLiveImagesOnly(p)) {
      where.push("folder = ?");
      args.push(options.folder);
    }
    if (options.tag !== undefined && !this.seesLiveImagesOnly(p)) {
      where.push("EXISTS (SELECT 1 FROM json_each(media.tags) WHERE value = ?)");
      args.push(options.tag);
    }
    if (options.unused) {
      where.push("id NOT IN (SELECT value FROM json_each(?))");
      args.push(JSON.stringify([...this.shownMediaIds()]));
    }
    if (this.seesLiveImagesOnly(p)) {
      where.push("(open = 1 OR id IN (SELECT value FROM json_each(?)))");
      args.push(JSON.stringify([...this.liveMediaIds().everyone]));
    }
    const sql = where.length ? ` WHERE ${where.join(" AND ")}` : "";
    const limit = Math.min(Math.max(options.limit ?? 60, 1), 1000);
    const total =
      this.db.ask<{ n: number }>(`SELECT count(*) AS n FROM media${sql}`, ...args)[0]?.n ?? 0;
    // Ids are made in order of time, so the next ones are those before the last one seen.
    const older = options.after ? " AND id < ?" : "";
    const ids = this.db.ask<{ id: string }>(
      `SELECT id FROM media${sql}${older} ORDER BY ${older ? "" : "created_at DESC, "}id DESC LIMIT ?`,
      ...args,
      ...(options.after ? [options.after] : []),
      limit,
    );
    return { items: ids.map((r) => this.mediaFor(p, this.mediaById(r.id))), total };
  }

  /** The folders images are in, by name, with how many each has. "" is for the ones in none. */
  mediaFolders(p: Principal): { name: string; count: number }[] {
    this.allow(p, { can: "see", table: "images", to: "see images" });
    if (this.seesLiveImagesOnly(p)) return [];
    const rows = this.db.ask<{
      name: string;
      count: number;
    }>(
      "SELECT folder AS name, count(*) AS count FROM media WHERE deleted_at IS NULL GROUP BY folder",
    );
    return rows.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
    );
  }

  /**
   * Put images in a folder, which is made by putting the first one in it, or with "" in none. Only
   * people who work on the site see folders, so no page changes. Gives the folder's name as it's kept.
   */
  moveMedia(p: Principal, ids: readonly string[], to: string): string {
    this.allow(p, { can: "write", table: "images", to: "put images in folders" });
    const moving = ids.map((id) => this.media(p, id)).filter((m) => !m.deletedAt);
    const folder = this.folderName(to);
    this.change(() => {
      const moved = moving.filter((m) => m.folder !== folder);
      for (const m of moved) this.db.media.find({ id: m.id }).set({ folder });
      const what = moved.length === 1 ? moved[0]?.filename : `${moved.length} images`;
      if (moved.length)
        this.audit(
          p,
          "media.move",
          moved[0]?.id ?? "",
          folder ? `Put ${what} in the folder ${folder}` : `Took ${what} out of their folder`,
        );
    });
    return folder;
  }

  /** Give a folder another name. If there's one with that name already, they become one folder. */
  renameMediaFolder(p: Principal, from: string, to: string): string {
    this.allow(p, { can: "write", table: "images", to: "rename a folder" });
    const folder = this.folderName(to, from);
    if (!from || !folder) throw new ContentFlurryError("CF-MED009");
    this.change(() => {
      const changes = this.db.media.find({ folder: from }).set({ folder });
      if (changes) this.audit(p, "media.folder", folder, `Renamed the folder ${from} to ${folder}`);
    });
    return folder;
  }

  private folderName(name: string, except?: string): string {
    const there = this.db.ask<{ folder: string }>("SELECT DISTINCT folder FROM media");
    return likeThere(
      name,
      there.map((r) => r.folder),
      except,
    );
  }

  /** The tags images have, by name, with how many have each. */
  mediaTags(p: Principal): { name: string; count: number }[] {
    this.allow(p, { can: "see", table: "images", to: "see images" });
    if (this.seesLiveImagesOnly(p)) return [];
    const rows = this.db.ask<{ name: string; count: number }>(
      "SELECT value AS name, count(*) AS count FROM media, json_each(media.tags) WHERE deleted_at IS NULL GROUP BY value",
    );
    return rows.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
    );
  }

  /** Add tags to images, and take others off. A tag is made by using it, and gone when nothing has it. */
  tagMedia(
    p: Principal,
    ids: readonly string[],
    { add = [], remove = [] }: { add?: readonly string[]; remove?: readonly string[] },
  ): void {
    this.allow(p, { can: "write", table: "images", to: "tag images" });
    const images = ids.map((id) => this.media(p, id)).filter((m) => !m.deletedAt);
    const added: string[] = [];
    for (const name of add) {
      const tag = likeThere(this.tagName(name), added);
      if (tag) added.push(tag);
    }
    this.change(() => {
      const changed = images.filter((m) => {
        const tags = [...new Set([...m.tags.filter((t) => !remove.includes(t)), ...added])];
        if (tags.length > mostTags) throw new ContentFlurryError("CF-MED011", { most: mostTags });
        if (tags.length === m.tags.length && tags.every((t) => m.tags.includes(t))) return false;
        this.db.media.find({ id: m.id }).set({ tags });
        return true;
      });
      const what = changed.length === 1 ? changed[0]?.filename : `${changed.length} images`;
      if (changed.length)
        this.audit(p, "media.tag", changed[0]?.id ?? "", `Changed the tags of ${what}`);
    });
  }

  /** Give a tag another name. If there's one with that name already, they become one tag. */
  renameMediaTag(p: Principal, from: string, to: string): string {
    this.allow(p, { can: "write", table: "images", to: "rename a tag" });
    const tag = this.tagName(to, from);
    if (!from || !tag) throw new ContentFlurryError("CF-MED010");
    this.change(() => {
      const having = this.db.ask<{ id: string }>(
        "SELECT id FROM media WHERE EXISTS (SELECT 1 FROM json_each(media.tags) WHERE value = ?)",
        from,
      );
      for (const { id } of having) {
        const tags = this.mediaById(id).tags.map((t) => (t === from ? tag : t));
        this.db.media.find({ id }).set({ tags: [...new Set(tags)] });
      }
      if (having.length) this.audit(p, "media.tag", tag, `Renamed the tag ${from} to ${tag}`);
    });
    return tag;
  }

  /** Tags are typed with commas between them, so one can't have a comma in it. */
  private tagName(name: string, except?: string): string {
    const there = this.db
      .ask<{ value: string }>("SELECT DISTINCT value FROM media, json_each(media.tags)")
      .map((r) => r.value);
    return likeThere(name.replaceAll(",", " "), there, except);
  }

  /** Images that a page names, live or draft, whoever may open it. */
  private shownMediaIds(): Set<string> {
    const ids = new Set<string>();
    const rows = this.db
      .prepare(
        `SELECT v.data FROM documents d JOIN versions v ON v.id IN (d.draft_version_id, d.published_version_id)
         WHERE d.deleted_at IS NULL`,
      )
      .iterate() as Iterable<{ data: string }>;
    for (const { data } of rows) for (const [id] of data.matchAll(anyId)) ids.add(id);
    return ids;
  }

  /**
   * Change an image's alt text, caption or the part that stays in view, or who can open it. Posts that already show it keep the
   * text they stored.
   */
  updateMedia(
    p: Principal,
    id: string,
    changes: { alt?: string; caption?: string; focus?: { x: number; y: number }; open?: boolean },
  ): Media {
    this.allow(p, { can: "write", table: "images", to: "change images" });
    const m = this.media(p, id);
    // Opening an image to everyone is publishing it.
    if (changes.open !== undefined && changes.open !== m.open)
      this.allow(p, { can: "publish", table: "images", to: "choose who can open an image" });
    // A live page shows the new words at once, so an agent needs what it needs to publish that page.
    if (p.kind === "agent")
      for (const item of this.itemsShowing(id)) {
        const row = this.row(item);
        if (!row.publishedVersionId || !namesImage(this.versionData(row.publishedVersionId), id))
          continue;
        if (!this.holds(p, "publish", row.type, row))
          throw new ContentFlurryError("CF-MED006", { filename: m.filename });
      }
    const alt = (changes.alt ?? m.alt).trim().slice(0, 500);
    const caption = (changes.caption ?? m.caption).trim().slice(0, 1000);
    // In steps of ten, since a page can only name a position its styles have a rule for.
    const step = (n: number) => {
      if (!(n >= 0 && n <= 100)) throw new ContentFlurryError("CF-MED008");
      return Math.round(n / 10) * 10;
    };
    const focus = changes.focus ? { x: step(changes.focus.x), y: step(changes.focus.y) } : m.focus;
    const moved = focus.x !== m.focus.x || focus.y !== m.focus.y;
    this.change(() => {
      this.db.media.find({ id }).set({ alt, caption, focusX: focus.x, focusY: focus.y });
      if (moved)
        this.audit(p, "media.focus", id, `Changed which part of ${m.filename} stays in view`);
      if (!moved || alt !== m.alt || caption !== m.caption)
        this.audit(p, "media.update", id, `Changed the description of ${m.filename}`);
      if (changes.open !== undefined && changes.open !== m.open) {
        this.db.media.find({ id }).set({ open: changes.open });
        this.audit(
          p,
          "media.open",
          id,
          changes.open
            ? `Let anyone with the address open ${m.filename}`
            : `Kept ${m.filename} private until a live page uses it`,
        );
      }
    });
    // Covers show the image's own alt text.
    this.emitTags([`media:${id}`]);
    return this.mediaFor(p, this.mediaById(id));
  }

  /**
   * Documents whose draft or live version shows this image. Ones `p` can't open are still counted,
   * without their title, so "not used" stays true.
   */
  mediaUsage(
    p: Principal,
    id: string,
  ): { id: string; type: string; title: string; live: boolean; opens: boolean }[] {
    this.allow(p, { can: "see", table: "images", to: "see images" });
    const m = this.mediaById(id);
    return this.itemsShowing(m.id).map((item) => {
      const row = this.row(item);
      const opens = this.holds(p, "see", row.type, row);
      const data = this.versionData((row.draftVersionId ?? row.publishedVersionId) as string);
      return {
        id: row.id,
        type: row.type,
        title: opens
          ? textOf(data[this.titleOf(row.type)] ?? data.title ?? data.name) || "(untitled)"
          : `A ${this.one(row.type)} you can't open`,
        live: Boolean(
          row.publishedVersionId && namesImage(this.versionData(row.publishedVersionId), m.id),
        ),
        opens,
      };
    });
  }

  /**
   * Whether a visitor may open an image: a live page uses it, an address that's already public
   * leads to it, or someone chose to open it. Anything else is only for people who can see images.
   */
  mediaIsPublic(id: string): boolean {
    const row = this.db.media.find({ id }).first();
    // In the trash, its address stops working, unless a page that came back shows it.
    return Boolean(row && ((row.open && !row.deletedAt) || this.liveMediaIds().everyone.has(id)));
  }

  /**
   * Whether a signed-in member in these groups may open an image because a page they can open uses
   * it (D-212). Without groups: whether any page for members uses it.
   */
  mediaIsForMembers(id: string, groups?: readonly string[]): boolean {
    const by = this.liveMediaIds().members.get(id);
    if (!by) return false;
    return !groups || by.has(null) || groups.some((g) => by.has(g));
  }

  /**
   * Ids named in anything live, kept until something is published, unpublished or redirected. The
   * database's own counter notices another program, such as Claude's connection, changing it.
   */
  private liveMediaIds(): { everyone: Set<string>; members: Map<string, Set<string | null>> } {
    const version = this.dataVersion();
    if (this.liveMedia?.version !== version) {
      const members = new Map<string, Set<string | null>>();
      for (const [id, group] of this.idsIn("members"))
        members.set(id, (members.get(id) ?? new Set()).add(group));
      this.liveMedia = {
        version,
        everyone: new Set(this.idsIn("live").map(([id]) => id)),
        members,
      };
    }
    return this.liveMedia;
  }

  /**
   * Ids named in pages open to everyone ("live"), or in pages for members, each with the group of a
   * page that names it (null for every member).
   */
  private idsIn(which: "live" | "members"): [string, string | null][] {
    const audience = which === "live" ? "everyone" : "members";
    const ids: [string, string | null][] = [];
    const add = (text: string, group: string | null = null) => {
      for (const [id] of text.matchAll(anyId)) ids.push([id, group]);
    };
    const rows = this.db
      .prepare(
        `SELECT d.type, d.for_group AS forGroup, v.data FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.deleted_at IS NULL AND d.audience = ?`,
      )
      .iterate(audience) as Iterable<{ type: string; forGroup: string | null; data: string }>;
    for (const row of rows) {
      if (this.collectedTypes.has(row.type)) continue;
      // An image in a sensitive field isn't on the page, so being live doesn't open it.
      const data = this.sensitiveIn(row.type).length
        ? JSON.stringify(this.withoutSensitive(row.type, JSON.parse(row.data)))
        : row.data;
      add(data, row.forGroup);
    }
    if (which === "live") {
      for (const { toPath } of this.db.ask<{ toPath: string }>(
        "SELECT to_path FROM redirects WHERE to_path LIKE '/media/%'",
      ))
        if (
          !this.db.media
            .find({ id: toPath.split("/")[2] ?? "", deletedAt: { $exists: true } })
            .any()
        )
          add(toPath);
    }
    return ids;
  }

  /** Whether `p` may delete an image: any, or only those they added. Never an agent. */
  mayDeleteMedia(p: Principal, id: string): boolean {
    const row = this.db.media.find({ id }).first();
    return Boolean(row && p.kind === "user" && this.holds(p, "delete", "images", this.added(row)));
  }

  /** An image as a role looks at it. Only who added it counts, and it has no id of a document. */
  private added(row: { createdBy: string }): Origin {
    return { createdBy: row.createdBy };
  }

  protected mediaToDelete(p: Principal, id: string, action: string, inTrash: boolean): Media {
    if (!this.may(p, "delete", "images"))
      this.allow(p, { can: "delete", table: "images", to: action });
    const m = this.mediaById(id);
    if (!this.mayDeleteMedia(p, id))
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action,
        permission: "to have added it, or a role that can delete images",
      });
    if (Boolean(m.deletedAt) !== inTrash)
      throw new ContentFlurryError(inTrash ? "CF-DOC010" : "CF-DOC001", { what: "image", id });
    return m;
  }

  /** Items whose draft or live version names an image, whoever may open them. */
  protected itemsShowing(id: string): string[] {
    const rows = this.db.ask<{ id: string }>(
      `SELECT DISTINCT d.id FROM documents d JOIN versions v ON v.id IN (d.draft_version_id, d.published_version_id)
         WHERE d.deleted_at IS NULL AND instr(v.data, ?) > 0`,
      id,
    );
    return rows.map((r) => r.id);
  }

  protected mediaById(id: string): Media {
    const row = this.db.media.find({ id }).first();
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "image", id });
    const widths = row.variants ?? [];
    return {
      id: row.id,
      filename: row.filename,
      mime: row.mime,
      size: row.size,
      width: row.width,
      height: row.height,
      alt: row.alt,
      caption: row.caption,
      url: `/media/${row.id}/${row.filename}`,
      widths,
      srcset:
        widths.length && row.width
          ? [
              ...widths.map((w) => `/media/${row.id}/${sizedName(w)} ${w}w`),
              `/media/${row.id}/${row.filename} ${row.width}w`,
            ].join(", ")
          : "",
      focus: { x: row.focusX, y: row.focusY },
      folder: row.folder,
      tags: row.tags,
      open: row.open,
      createdAt: row.createdAt,
      deletedAt: row.deletedAt,
    };
  }
}
