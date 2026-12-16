import { textOf } from "../../content/search.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { sizedName } from "../../media/sizes.ts";
import { namesImage } from "../../media/swap.ts";
import { keyIdPrefix } from "../api-keys.ts";
import type { Principal } from "../permissions.ts";
import { People } from "./people.ts";
import type { Media } from "./types.ts";

interface MediaRow {
  id: string;
  filename: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  alt: string;
  caption: string;
  created_at: string;
  variants: string | null;
  focus_x: number;
  focus_y: number;
  folder: string;
  open: number | null;
  deleted_at: string | null;
}

const anyId = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;

/** Looking at images: the library, where each one is used, and who may open it. */
export abstract class Images extends People {
  media(p: Principal, id: string): Media {
    this.require(p, "media:read", "see images");
    const m = this.mediaById(id);
    // The same answer as for one that doesn't exist, so a key can't find out what's being prepared.
    if (this.seesLiveImagesOnly(p) && !this.mediaIsPublic(id))
      throw new ContentFlurryError("CF-DOC001", { what: "image", id });
    return this.mediaFor(p, m);
  }

  /** A folder's name can say what's being prepared, so a key that sees only what's live doesn't get it. */
  private mediaFor(p: Principal, m: Media): Media {
    return this.seesLiveImagesOnly(p) ? { ...m, folder: "" } : m;
  }

  /** A key that may not see any drafts doesn't see pictures that only drafts use either. */
  private seesLiveImagesOnly(p: Principal): boolean {
    return (
      p.id.startsWith(keyIdPrefix) &&
      !this.holds(p, "media:write") &&
      !this.roleTypes().some((type) => this.draftScope(p, type))
    );
  }

  /**
   * Images, newest first: by file name, alt text or caption, or only those missing alt text. `after`
   * is the id of the last one seen; `total` counts them all.
   */
  listMedia(
    p: Principal,
    options: {
      search?: string;
      missingAlt?: boolean;
      /** Only ones in this folder, or with "" the ones in none. */
      folder?: string;
      /** Only ones that no page, live or draft, shows. */
      unused?: boolean;
      limit?: number;
      after?: string;
    } = {},
  ): { items: Media[]; total: number } {
    this.require(p, "media:read", "see images");
    const where: string[] = ["deleted_at IS NULL"];
    const args: string[] = [];
    const search = options.search?.trim();
    if (search) {
      const like = `%${search.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
      where.push(
        "(filename LIKE ? ESCAPE '\\' OR alt LIKE ? ESCAPE '\\' OR caption LIKE ? ESCAPE '\\')",
      );
      args.push(like, like, like);
    }
    if (options.missingAlt) where.push("trim(alt) = ''");
    if (options.folder !== undefined && !this.seesLiveImagesOnly(p)) {
      where.push("folder = ?");
      args.push(options.folder);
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
    const total = (
      this.db.prepare(`SELECT count(*) AS n FROM media${sql}`).get(...args) as { n: number }
    ).n;
    // Ids are made in order of time, so the next ones are those before the last one seen.
    const older = options.after ? " AND id < ?" : "";
    const ids = this.db
      .prepare(
        `SELECT id FROM media${sql}${older} ORDER BY ${older ? "" : "created_at DESC, "}id DESC LIMIT ?`,
      )
      .all(...args, ...(options.after ? [options.after] : []), limit) as { id: string }[];
    return { items: ids.map((r) => this.mediaFor(p, this.mediaById(r.id))), total };
  }

  /** The folders images are in, by name, with how many each has. "" is for the ones in none. */
  mediaFolders(p: Principal): { name: string; count: number }[] {
    this.require(p, "media:read", "see images");
    if (this.seesLiveImagesOnly(p)) return [];
    const rows = this.db
      .prepare(
        "SELECT folder AS name, count(*) AS count FROM media WHERE deleted_at IS NULL GROUP BY folder",
      )
      .all() as {
      name: string;
      count: number;
    }[];
    return rows.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
    );
  }

  /**
   * Put images in a folder, which is made by putting the first one in it, or with "" in none. Only
   * people who work on the site see folders, so no page changes. Gives the folder's name as it's kept.
   */
  moveMedia(p: Principal, ids: readonly string[], to: string): string {
    this.require(p, "media:write", "put images in folders");
    const moving = ids.map((id) => this.media(p, id)).filter((m) => !m.deletedAt);
    const folder = this.folderName(to);
    const set = this.db.prepare("UPDATE media SET folder = ? WHERE id = ?");
    this.tx(() => {
      const moved = moving.filter((m) => m.folder !== folder);
      for (const m of moved) set.run(folder, m.id);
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
    this.require(p, "media:write", "rename a folder");
    const folder = this.folderName(to, from);
    if (!from || !folder) throw new ContentFlurryError("CF-MED009");
    this.tx(() => {
      const { changes } = this.db
        .prepare("UPDATE media SET folder = ? WHERE folder = ?")
        .run(folder, from);
      if (changes) this.audit(p, "media.folder", folder, `Renamed the folder ${from} to ${folder}`);
    });
    return folder;
  }

  /** Tidied, and written like the folder that's there already, so "food" and "Food" are one. */
  private folderName(name: string, except?: string): string {
    const tidy = name.replace(/\s+/g, " ").trim().slice(0, 60).trim();
    const same = (
      this.db.prepare("SELECT DISTINCT folder FROM media").all() as { folder: string }[]
    ).find((r) => r.folder !== except && r.folder.toLocaleLowerCase() === tidy.toLocaleLowerCase());
    return same?.folder ?? tidy;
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
    this.require(p, "media:write", "change images");
    const m = this.media(p, id);
    // A live page shows the new words at once, so an agent needs what it needs to publish that page.
    if (p.kind === "agent")
      for (const item of this.itemsShowing(id)) {
        const row = this.row(item);
        if (
          !row.published_version_id ||
          !namesImage(this.versionData(row.published_version_id), id)
        )
          continue;
        if (!this.holds(p, `content:publish:${row.type}`, row))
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
    this.tx(() => {
      this.db
        .prepare("UPDATE media SET alt = ?, caption = ?, focus_x = ?, focus_y = ? WHERE id = ?")
        .run(alt, caption, focus.x, focus.y, id);
      if (moved)
        this.audit(p, "media.focus", id, `Changed which part of ${m.filename} stays in view`);
      if (!moved || alt !== m.alt || caption !== m.caption)
        this.audit(p, "media.update", id, `Changed the description of ${m.filename}`);
      if (changes.open !== undefined && changes.open !== m.open) {
        // Opening an image to everyone is publishing it.
        this.require(p, "content:publish:*", "choose who can open an image");
        this.db.prepare("UPDATE media SET open = ? WHERE id = ?").run(Number(changes.open), id);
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
    return this.mediaById(id);
  }

  /**
   * Documents whose draft or live version shows this image. Ones `p` can't open are still counted,
   * without their title, so "not used" stays true.
   */
  mediaUsage(
    p: Principal,
    id: string,
  ): { id: string; type: string; title: string; live: boolean; opens: boolean }[] {
    this.require(p, "media:read", "see images");
    const m = this.mediaById(id);
    return this.itemsShowing(m.id).map((item) => {
      const row = this.row(item);
      const opens = this.holds(p, `content:readDrafts:${row.type}`, row);
      const data = this.versionData((row.draft_version_id ?? row.published_version_id) as string);
      return {
        id: row.id,
        type: row.type,
        title: opens
          ? textOf(data[this.titleOf(row.type)] ?? data.title ?? data.name) || "(untitled)"
          : `A ${row.type} you can't open`,
        live: Boolean(
          row.published_version_id && namesImage(this.versionData(row.published_version_id), m.id),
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
    const row = this.db.prepare("SELECT open, deleted_at FROM media WHERE id = ?").get(id) as
      | { open: number | null; deleted_at: string | null }
      | undefined;
    // In the trash, its address stops working, unless a page that came back shows it.
    return Boolean(
      row && ((row.open !== 0 && !row.deleted_at) || this.liveMediaIds().everyone.has(id)),
    );
  }

  /** Whether a signed-in member may open an image because a page for members uses it. */
  mediaIsForMembers(id: string): boolean {
    return this.liveMediaIds().members.has(id);
  }

  /**
   * Ids named in anything live, kept until something is published, unpublished or redirected. The
   * database's own counter notices another program, such as Claude's connection, changing it.
   */
  private liveMediaIds(): { everyone: Set<string>; members: Set<string> } {
    const version = this.dataVersion();
    if (this.liveMedia?.version !== version)
      this.liveMedia = { version, everyone: this.idsIn("live"), members: this.idsIn("members") };
    return this.liveMedia;
  }

  /** Ids named in pages open to everyone ("live"), in pages for members, or in drafts. */
  private idsIn(which: "live" | "members" | "draft"): Set<string> {
    const version = which === "draft" ? "draft_version_id" : "published_version_id";
    const audience =
      which === "draft" ? "" : ` AND d.audience = '${which === "live" ? "everyone" : "members"}'`;
    const ids = new Set<string>();
    const add = (text: string) => {
      for (const [id] of text.matchAll(anyId)) ids.add(id);
    };
    const rows = this.db
      .prepare(
        `SELECT d.type, v.data FROM documents d JOIN versions v ON v.id = d.${version} WHERE d.deleted_at IS NULL${audience}`,
      )
      .iterate() as Iterable<{ type: string; data: string }>;
    for (const row of rows) if (!this.privateTypes.has(row.type)) add(row.data);
    if (which === "live") {
      const trashed = this.db.prepare(
        "SELECT 1 FROM media WHERE id = ? AND deleted_at IS NOT NULL",
      );
      for (const { to_path } of this.db
        .prepare("SELECT to_path FROM redirects WHERE to_path LIKE '/media/%'")
        .all() as { to_path: string }[])
        if (!trashed.get(to_path.split("/")[2] ?? "")) add(to_path);
    }
    return ids;
  }

  /**
   * Settle images stored before they could be private. Ones that only a draft uses become private.
   * Ones nothing uses stay open, because a theme, an email or another site may link to them.
   */
  protected settleOldMedia(): void {
    const rows = this.db.prepare("SELECT id FROM media WHERE open IS NULL").all() as {
      id: string;
    }[];
    if (!rows.length) return;
    const used = new Set([...this.idsIn("live"), ...this.idsIn("members"), ...this.idsIn("draft")]);
    const set = this.db.prepare("UPDATE media SET open = ? WHERE id = ?");
    this.tx(() => {
      for (const { id } of rows) set.run(used.has(id) ? 0 : 1, id);
    });
  }

  /** Whether `p` may delete an image: their own, or anyone's if they may delete all content. Never an agent. */
  mayDeleteMedia(p: Principal, id: string): boolean {
    const row = this.db.prepare("SELECT created_by FROM media WHERE id = ?").get(id) as
      | { created_by: string }
      | undefined;
    return Boolean(
      row &&
        p.kind === "user" &&
        this.holds(p, "media:write") &&
        (row.created_by === p.id || this.holds(p, "content:delete:*")),
    );
  }

  protected mediaToDelete(p: Principal, id: string, action: string, inTrash: boolean): Media {
    this.require(p, "media:write", action);
    const m = this.mediaById(id);
    if (!this.mayDeleteMedia(p, id))
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action,
        permission: "to have added it, or to delete all content",
      });
    if (Boolean(m.deletedAt) !== inTrash)
      throw new ContentFlurryError(inTrash ? "CF-DOC010" : "CF-DOC001", { what: "image", id });
    return m;
  }

  /** Items whose draft or live version names an image, whoever may open them. */
  protected itemsShowing(id: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT d.id FROM documents d JOIN versions v ON v.id IN (d.draft_version_id, d.published_version_id)
         WHERE d.deleted_at IS NULL AND instr(v.data, ?) > 0`,
      )
      .all(id) as { id: string }[];
    return rows.map((r) => r.id);
  }

  protected mediaById(id: string): Media {
    const row = this.db
      .prepare(
        "SELECT id, filename, mime, size, width, height, alt, caption, created_at, variants, focus_x, focus_y, folder, open, deleted_at FROM media WHERE id = ?",
      )
      .get(id) as MediaRow | undefined;
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "image", id });
    const widths = row.variants ? (JSON.parse(row.variants) as number[]) : [];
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
      focus: { x: row.focus_x, y: row.focus_y },
      folder: row.folder,
      open: row.open !== 0,
      createdAt: row.created_at,
      deletedAt: row.deleted_at,
    };
  }
}
