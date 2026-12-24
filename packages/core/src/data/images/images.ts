import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { imageWidths, sizedName, stripLocation } from "@contentflurry/images";
import type { Find } from "@contentflurry/query";
import type { Principal } from "../../access/principal.ts";
import type { Operation } from "../../access/role.ts";
import { textOf } from "../../content/search.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { existing } from "../../errors/existing.ts";
import { namesImage } from "../../media/swap.ts";
import { trashCutoff, trashJob, uuidv7 } from "../broker/helpers.ts";
import type { ImageSwap, Media, NewMedia, Origin } from "../broker/types.ts";
import type { Database } from "../database.ts";
import type { RowOf } from "../tables.ts";
import { type SwapHost, swapEverywhere } from "./swap-everywhere.ts";

interface ImageHost extends SwapHost {
  /** The folder they're stored in. A site without one can't add any. */
  dir: string | undefined;
  holds(p: Principal, op: Operation, on: string, item?: Origin): boolean;
  may(p: Principal, op: Operation, on: string | { id: string }): boolean;
  /** Tell webhooks and plugins. */
  notify(event: "media.added", about: { id: string }): void;
  /** What changed, so pages that show it are drawn again. */
  changed(tags: string[]): void;
}

/** Which images to find. */
type MediaFind = Find<RowOf<"media">>;

interface AskedImages {
  query?: {
    /** In this folder, or with "" in none. */
    folder?: string;
    tag?: string;
    missingAlt?: boolean;
    /** That no page, live or draft, shows. */
    unused?: boolean;
  };
  /** Words in the file name, alt text, caption or a tag. */
  search?: string;
  /** 60 unless it's said. */
  limit?: number;
  /** The id of the last one seen. */
  after?: string;
}

/** Enough to find an image by, and few enough to read. */
const mostTags = 30;

/** A name tidied, and written like the one that's there already, so "food" and "Food" are one. */
const likeThere = (name: string, there: readonly string[], except?: string): string => {
  const tidy = name.replace(/\s+/g, " ").trim().slice(0, 60).trim();
  const same = (n: string) => n !== except && n.toLocaleLowerCase() === tidy.toLocaleLowerCase();
  return there.find(same) ?? tidy;
};

export const maxMediaBytes = 25 * 1024 * 1024;

/** Identify an image by its bytes, never by name or claimed type. SVG is refused: it can carry scripts. */
export function sniffImage(b: Uint8Array): string | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...b.subarray(start, end));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && /^avi[fs]$/.test(ascii(8, 12))) return "image/avif";
  return null;
}

const extensions: Record<string, string[]> = {
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/gif": ["gif"],
  "image/webp": ["webp"],
  "image/avif": ["avif"],
};

function safeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const clean = base
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+\./g, ".")
    .replace(/^[.-]+|-+$/g, "")
    .slice(-100);
  return clean || "image";
}

/** The served type comes from the extension, so it must match the sniffed type. */
function withExtension(name: string, mime: string): string {
  const allowed = extensions[mime] as string[];
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1) : "";
  if (allowed.includes(ext)) return name;
  return `${dot > 0 ? name.slice(0, dot) : name}.${allowed[0]}`;
}

/** The image library. */
export class Images {
  private readonly host: ImageHost;

  constructor(host: ImageHost) {
    this.host = host;
  }

  /** An image, or null. What isn't on a live page isn't there for someone who can't see the library. */
  get(p: Principal, id: string): Media | null {
    this.host.allow(p, { can: "read", table: "images", to: "see images" });
    const row = this.host.db.media.find({ id }).first();
    if (!row || (this.seesPublicOnly(p) && !this.host.shown.isPublic(id))) return null;
    return this.asSeenBy(p, toMedia(row));
  }

  private known(p: Principal, id: string): Media {
    return existing(this.get(p, id), "image", id);
  }

  /** A folder or tag can say what's being prepared, so it's only for who sees the whole library. */
  private asSeenBy(p: Principal, m: Media): Media {
    return this.seesPublicOnly(p) ? { ...m, folder: "", tags: [] } : m;
  }

  /** Like other content, what live pages show is there for anyone, and the rest needs a role. */
  private seesPublicOnly(p: Principal): boolean {
    return !this.host.holds(p, "see", "images");
  }

  /** Images, newest first. */
  find(p: Principal, ask: AskedImages = {}): Media[] {
    const { after, limit = 60 } = ask;
    // Ids are made in order of time, so the next ones are those before the last one seen.
    const fitting = this.matching(p, ask).map((one) =>
      after ? { ...one, id: { ...(one.id as object), $lt: after } } : one,
    );
    const found = this.host.db.media.find(...(fitting as [MediaFind, ...MediaFind[]]));
    return (after ? found.newest("id") : found.newest("createdAt"))
      .limit(Math.min(Math.max(limit, 1), 1000))
      .all()
      .map((row) => this.asSeenBy(p, toMedia(row)));
  }

  /** How many there are, whatever the `limit`. */
  count(p: Principal, ask: AskedImages = {}): number {
    const fitting = this.matching(p, ask) as [MediaFind, ...MediaFind[]];
    return this.host.db.media.find(...fitting).count();
  }

  /** What a list asks for, as any of these. */
  private matching(p: Principal, { query = {}, search = "" }: AskedImages): MediaFind[] {
    this.host.allow(p, { can: "read", table: "images", to: "see images" });
    // Folders and tags can say what's being prepared, so they're only for who sees the whole library.
    const publicOnly = this.seesPublicOnly(p);
    const all: MediaFind = {
      deletedAt: { $exists: false },
      ...(query.missingAlt ? { alt: "" } : {}),
      ...(query.folder !== undefined && !publicOnly ? { folder: query.folder } : {}),
      ...(query.tag !== undefined && !publicOnly ? { tags: { $has: query.tag } } : {}),
    };
    const words = search.trim();
    const searched: MediaFind[] = words
      ? [
          { filename: { $contains: words } },
          { alt: { $contains: words } },
          { caption: { $contains: words } },
          ...(publicOnly ? [] : [{ tags: { $hasContaining: words } }]),
        ]
      : [{}];
    // Not shown on any page, live or draft, and for someone who can't see the library, open to anyone
    // or shown on a live page.
    const unused = query.unused ? [...this.host.shown.inUse()] : undefined;
    const ids = (more: Record<string, unknown> = {}): MediaFind => {
      const test = { ...(unused ? { $nin: unused } : {}), ...more };
      return Object.keys(test).length ? { id: test } : {};
    };
    const opened: MediaFind[] = publicOnly
      ? [{ open: true, ...ids() }, ids({ $in: [...this.host.shown.publicIds()] })]
      : [ids()];
    return searched.flatMap((one) => opened.map((open) => ({ ...all, ...one, ...open })));
  }

  /** Store an image. The same bytes added twice give the same media item. */
  create(p: Principal, input: NewMedia): Media {
    this.host.allow(p, { can: "create", table: "images", to: "add images" });
    const filename = safeFilename(input.filename);
    if (input.bytes.byteLength > maxMediaBytes) {
      throw new ContentFlurryError("CF-MED002", {
        filename,
        size: (input.bytes.byteLength / 1024 / 1024).toFixed(1),
        max: String(maxMediaBytes / 1024 / 1024),
      });
    }
    const mime = sniffImage(input.bytes);
    if (!mime) throw new ContentFlurryError("CF-MED001", { filename });
    // Where a photo was taken never reaches the site: it's removed before the file is stored.
    const bytes = stripLocation(input.bytes, mime);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const existing = this.host.db.media.find({ hash }).first();
    if (existing) {
      // Adding a picture that's in the trash is a way of asking for it back.
      if (this.byId(existing.id).deletedAt) this.takeOutOfTrash(p, existing.id);
      return this.asSeenBy(p, this.byId(existing.id));
    }
    if (!this.host.dir) throw new Error("This site has no media folder configured.");
    const id = uuidv7();
    const name = withExtension(filename, mime);
    const dir = join(this.host.dir, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), bytes, { flag: "wx" });
    this.host.change(() => {
      this.host.db.media.add({
        id,
        filename: name,
        mime,
        size: bytes.byteLength,
        width: input.width ?? null,
        height: input.height ?? null,
        alt: input.alt?.trim() ?? "",
        hash,
        createdBy: p.id,
        createdAt: this.host.now(),
        open: false,
      });
      this.host.audit(p, "media.add", id, `Added image ${name}`);
      this.host.notify("media.added", { id });
    });
    return this.asSeenBy(p, this.byId(id));
  }

  /**
   * Change an image's alt text, caption or the part that stays in view, or who can open it. Posts that already show it keep the
   * text they stored.
   */
  update(
    p: Principal,
    id: string,
    changes: { alt?: string; caption?: string; focus?: { x: number; y: number }; open?: boolean },
  ): Media {
    this.host.allow(p, { can: "write", table: "images", to: "change images" });
    const m = this.known(p, id);
    // Opening an image to everyone is publishing it.
    if (changes.open !== undefined && changes.open !== m.open)
      this.host.allow(p, { can: "publish", table: "images", to: "choose who can open an image" });
    // A live page shows the new words at once, so an agent needs what it needs to publish that page.
    if (p.kind === "agent")
      for (const item of this.host.shown.showing(id)) {
        const row = this.host.row(item);
        if (
          !row.publishedVersionId ||
          !namesImage(this.host.versionData(row.publishedVersionId), id)
        )
          continue;
        if (!this.host.holds(p, "publish", row.type, row))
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
    this.host.change(() => {
      this.host.db.media.find({ id }).set({ alt, caption, focusX: focus.x, focusY: focus.y });
      if (moved)
        this.host.audit(p, "media.focus", id, `Changed which part of ${m.filename} stays in view`);
      if (!moved || alt !== m.alt || caption !== m.caption)
        this.host.audit(p, "media.update", id, `Changed the description of ${m.filename}`);
      if (changes.open !== undefined && changes.open !== m.open) {
        this.host.db.media.find({ id }).set({ open: changes.open });
        this.host.audit(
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
    this.host.changed([`media:${id}`]);
    return this.asSeenBy(p, this.byId(id));
  }

  /**
   * Documents whose draft or live version shows this image. Ones `p` can't open are still counted,
   * without their title, so "not used" stays true.
   */
  uses(
    p: Principal,
    id: string,
  ): { id: string; type: string; title: string; live: boolean; opens: boolean }[] {
    this.host.allow(p, { can: "see", table: "images", to: "see images" });
    const m = this.byId(id);
    return this.host.shown.showing(m.id).map((item) => {
      const row = this.host.row(item);
      const opens = this.host.holds(p, "see", row.type, row);
      const data = this.host.versionData((row.draftVersionId ?? row.publishedVersionId) as string);
      return {
        id: row.id,
        type: row.type,
        title: opens
          ? textOf(data[this.host.titleOf(row.type)] ?? data.title ?? data.name) || "(untitled)"
          : `A ${this.host.one(row.type)} you can't open`,
        live: Boolean(
          row.publishedVersionId && namesImage(this.host.versionData(row.publishedVersionId), m.id),
        ),
        opens,
      };
    });
  }

  /** The folders images are in, by name, with how many each has. "" is for the ones in none. */
  folders(p: Principal): { name: string; count: number }[] {
    this.host.allow(p, { can: "see", table: "images", to: "see images" });
    if (this.seesPublicOnly(p)) return [];
    const rows = this.host.db.ask<{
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
  move(p: Principal, ids: readonly string[], to: string): string {
    this.host.allow(p, { can: "write", table: "images", to: "put images in folders" });
    const moving = ids.map((id) => this.known(p, id)).filter((m) => !m.deletedAt);
    const folder = this.folderName(to);
    this.host.change(() => {
      const moved = moving.filter((m) => m.folder !== folder);
      for (const m of moved) this.host.db.media.find({ id: m.id }).set({ folder });
      const what = moved.length === 1 ? moved[0]?.filename : `${moved.length} images`;
      if (moved.length)
        this.host.audit(
          p,
          "media.move",
          moved[0]?.id ?? "",
          folder ? `Put ${what} in the folder ${folder}` : `Took ${what} out of their folder`,
        );
    });
    return folder;
  }

  /** Give a folder another name. If there's one with that name already, they become one folder. */
  renameFolder(p: Principal, from: string, to: string): string {
    this.host.allow(p, { can: "write", table: "images", to: "rename a folder" });
    const folder = this.folderName(to, from);
    if (!from || !folder) throw new ContentFlurryError("CF-MED009");
    this.host.change(() => {
      const changes = this.host.db.media.find({ folder: from }).set({ folder });
      if (changes)
        this.host.audit(p, "media.folder", folder, `Renamed the folder ${from} to ${folder}`);
    });
    return folder;
  }

  private folderName(name: string, except?: string): string {
    const there = this.host.db.ask<{ folder: string }>("SELECT DISTINCT folder FROM media");
    return likeThere(
      name,
      there.map((r) => r.folder),
      except,
    );
  }

  /** The tags images have, by name, with how many have each. */
  tags(p: Principal): { name: string; count: number }[] {
    this.host.allow(p, { can: "see", table: "images", to: "see images" });
    if (this.seesPublicOnly(p)) return [];
    const rows = this.host.db.ask<{ name: string; count: number }>(
      "SELECT value AS name, count(*) AS count FROM media, json_each(media.tags) WHERE deleted_at IS NULL GROUP BY value",
    );
    return rows.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
    );
  }

  /** Add tags to images, and take others off. A tag is made by using it, and gone when nothing has it. */
  tag(
    p: Principal,
    ids: readonly string[],
    { add = [], remove = [] }: { add?: readonly string[]; remove?: readonly string[] },
  ): void {
    this.host.allow(p, { can: "write", table: "images", to: "tag images" });
    const images = ids.map((id) => this.known(p, id)).filter((m) => !m.deletedAt);
    const added: string[] = [];
    for (const name of add) {
      const tag = likeThere(this.tagName(name), added);
      if (tag) added.push(tag);
    }
    this.host.change(() => {
      const changed = images.filter((m) => {
        const tags = [...new Set([...m.tags.filter((t) => !remove.includes(t)), ...added])];
        if (tags.length > mostTags) throw new ContentFlurryError("CF-MED011", { most: mostTags });
        if (tags.length === m.tags.length && tags.every((t) => m.tags.includes(t))) return false;
        this.host.db.media.find({ id: m.id }).set({ tags });
        return true;
      });
      const what = changed.length === 1 ? changed[0]?.filename : `${changed.length} images`;
      if (changed.length)
        this.host.audit(p, "media.tag", changed[0]?.id ?? "", `Changed the tags of ${what}`);
    });
  }

  /** Give a tag another name. If there's one with that name already, they become one tag. */
  renameTag(p: Principal, from: string, to: string): string {
    this.host.allow(p, { can: "write", table: "images", to: "rename a tag" });
    const tag = this.tagName(to, from);
    if (!from || !tag) throw new ContentFlurryError("CF-MED010");
    this.host.change(() => {
      const having = this.host.db.ask<{ id: string }>(
        "SELECT id FROM media WHERE EXISTS (SELECT 1 FROM json_each(media.tags) WHERE value = ?)",
        from,
      );
      for (const { id } of having) {
        const tags = this.byId(id).tags.map((t) => (t === from ? tag : t));
        this.host.db.media.find({ id }).set({ tags: [...new Set(tags)] });
      }
      if (having.length) this.host.audit(p, "media.tag", tag, `Renamed the tag ${from} to ${tag}`);
    });
    return tag;
  }

  /** Tags are typed with commas between them, so one can't have a comma in it. */
  private tagName(name: string, except?: string): string {
    const there = this.host.db
      .ask<{ value: string }>("SELECT DISTINCT value FROM media, json_each(media.tags)")
      .map((r) => r.value);
    return likeThere(name.replaceAll(",", " "), there, except);
  }

  /**
   * Put another image in this one's place in every page, or take it out of them (`to` null). Pages
   * this person can't change are left, and listed.
   */
  swap(p: Principal, id: string, to: string | null): ImageSwap {
    return swapEverywhere(this.host, p, id, to, (one) => this.byId(one));
  }

  /** Whether anyone may open an image. */
  isPublic(id: string): boolean {
    return this.host.shown.isPublic(id);
  }

  /** Whether a member in these groups may open it or, without groups, whether any member may. */
  isForMembers(id: string, groups?: readonly string[]): boolean {
    return this.host.shown.isForMembers(id, groups);
  }

  /** Whether `p` may delete an image: any, or only those they added. Never an agent. */
  mayTrash(p: Principal, id: string): boolean {
    const row = this.host.db.media.find({ id }).first();
    return Boolean(
      row && p.kind === "user" && this.host.holds(p, "delete", "images", this.added(row)),
    );
  }

  /** An image as a role looks at it. Only who added it counts, and it has no id of a document. */
  private added(row: { createdBy: string }): Origin {
    return { createdBy: row.createdBy };
  }

  private toDelete(p: Principal, id: string, action: string, inTrash: boolean): Media {
    if (!this.host.may(p, "delete", "images"))
      this.host.allow(p, { can: "delete", table: "images", to: action });
    const m = this.byId(id);
    if (!this.mayTrash(p, id))
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action,
        permission: "to have added it, or a role that can delete images",
      });
    if (Boolean(m.deletedAt) !== inTrash)
      throw new ContentFlurryError(inTrash ? "CF-DOC010" : "CF-DOC001", { what: "image", id });
    return m;
  }

  /** Move an image nothing uses to the trash. Its address stops working, and it can be brought back. */
  trash(p: Principal, id: string): void {
    const m = this.toDelete(p, id, "delete this image", false);
    const uses = this.host.shown.showing(id).length;
    if (uses) throw new ContentFlurryError("CF-MED003", { filename: m.filename, count: uses });
    this.host.change(() => {
      this.host.db.media.find({ id }).set({ deletedAt: this.host.now() });
      this.host.audit(p, "media.trash", id, `Moved the image ${m.filename} to the trash`);
    });
    this.host.forgetShown();
  }

  /** Images in the trash that `p` could have put there, last deleted first. */
  trashed(p: Principal): Media[] {
    if (!this.host.holds(p, "write", "images")) return [];
    const rows = this.host.db.ask<{ id: string }>(
      "SELECT id FROM media WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id DESC",
    );
    return rows.filter((r) => this.mayTrash(p, r.id)).map((r) => this.byId(r.id));
  }

  untrash(p: Principal, id: string): void {
    this.toDelete(p, id, "bring back this image", true);
    this.takeOutOfTrash(p, id);
  }

  private takeOutOfTrash(p: Principal, id: string): void {
    this.host.change(() => {
      this.host.db.media.find({ id }).set({ deletedAt: null });
      this.host.audit(p, "media.untrash", id, "Took an image out of the trash");
    });
    this.host.forgetShown();
  }

  /** Delete what has been in the trash for `trashDays`. Returns how many went. */
  pruneTrash(): number {
    const cutoff = trashCutoff(this.host.now());
    const old = this.host.db.media
      .find({ deletedAt: { $lt: cutoff } })
      .all()
      .map((r) => r.id);
    // A page that came back from the trash, or an earlier version of one, can show it again.
    const used = new Set(old.filter((id) => this.host.shown.showing(id).length));
    for (const id of used) this.takeOutOfTrash(trashJob, id);
    const done = old.filter((id) => !used.has(id)).map((id) => this.byId(id));
    if (done.length) this.purgeImages(trashJob, done);
    return done.length;
  }

  /** Delete images in the trash for good. Like pages, only people can, and it asks for a passkey. */
  purge(p: Principal, ids: readonly string[]): void {
    const images = ids.map((id) => this.toDelete(p, id, "delete this image forever", true));
    if (!images.length) return;
    this.host.allow(p, { can: "anyone", to: "delete this forever", confirm: true });
    for (const m of images) {
      const uses = this.host.shown.showing(m.id).length;
      if (uses) throw new ContentFlurryError("CF-MED003", { filename: m.filename, count: uses });
    }
    this.purgeImages(p, images);
  }

  private purgeImages(p: Principal, images: readonly Media[]): void {
    this.host.change(() => {
      for (const m of images) {
        this.host.db.media.find({ id: m.id }).remove();
        // So a second import from the old site fetches it again instead of looking for this one.
        this.host.db.imports.find({ localId: m.id }).remove();
        this.host.audit(p, "media.purge", m.id, "Deleted an image from the trash forever");
      }
    });
    removeImageFiles(
      this.host.dir,
      images.map((m) => m.id),
    );
  }

  /** The stored file behind a media item, for serving it. */
  file(p: Principal, id: string): { path: string; mime: string; filename: string } {
    const m = this.known(p, id);
    if (!this.host.dir) throw new ContentFlurryError("CF-DOC001", { what: "image", id });
    return { path: join(this.host.dir, m.id, m.filename), mime: m.mime, filename: m.filename };
  }

  /** A resized copy's file, or null when this image has no copy at that width. */
  sizeFile(p: Principal, id: string, width: number): string | null {
    const m = this.known(p, id);
    if (!this.host.dir || !m.widths.includes(width)) return null;
    return join(this.host.dir, m.id, sizedName(width));
  }

  /** Images whose resized copies haven't been tried yet, oldest first. */
  withoutSizes(p: Principal, limit = 50): Media[] {
    this.host.allow(p, { can: "write", table: "images", to: "make resized copies of images" });
    const rows = this.host.db.media
      .find({ variants: { $exists: false } })
      .oldest("createdAt")
      .limit(limit)
      .all();
    return rows.map((r) => this.byId(r.id));
  }

  /** Images with copies made before a width was added to `imageWidths`, which lack that one. */
  missingWidths(p: Principal): Media[] {
    this.host.allow(p, { can: "write", table: "images", to: "make resized copies of images" });
    return this.host.db.media
      .find({ variants: { $exists: true } })
      .oldest("createdAt")
      .all()
      .filter((r) => {
        const has = r.variants ?? [];
        return has.length > 0 && imageWidths.some((w) => w < (r.width ?? 0) && !has.includes(w));
      })
      .map((r) => this.byId(r.id));
  }

  /**
   * Stores the resized copies of an image (an empty list records that none could be made, so it
   * isn't tried again), and fills in its size when the upload didn't know it.
   */
  setSizes(
    p: Principal,
    id: string,
    input: { width: number; height: number; sizes: { width: number; bytes: Uint8Array }[] },
  ): Media {
    this.host.allow(p, { can: "write", table: "images", to: "make resized copies of images" });
    const m = this.byId(id);
    if (!this.host.dir) throw new Error("This site has no media folder configured.");
    const widths: number[] = [];
    for (const size of input.sizes) {
      if (!Number.isInteger(size.width) || size.width <= 0) continue;
      writeFileSync(join(this.host.dir, m.id, sizedName(size.width)), size.bytes);
      widths.push(size.width);
    }
    this.host.db.media.find({ id }).set({
      variants: widths,
      width: m.width ?? (input.width || null),
      height: m.height ?? (input.height || null),
    });
    // Pages drawn before list the copies it had then.
    this.host.changed([`media:${id}`]);
    return this.asSeenBy(p, this.byId(id));
  }

  private byId(id: string): Media {
    const row = this.host.db.media.find({ id }).first();
    return toMedia(existing(row, "image", id));
  }
}

function toMedia(row: RowOf<"media">): Media {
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

/** Images a person uploaded that no remaining item mentions, in any version. */
export function unusedImagesBy(db: Database, person: string): string[] {
  const rows = db.ask<{ id: string }>(
    `SELECT m.id FROM media m WHERE m.created_by = ?
       AND NOT EXISTS (SELECT 1 FROM versions v WHERE instr(v.data, m.id) > 0)`,
    person,
  );
  return rows.map((r) => r.id);
}

export function removeImageFiles(dir: string | undefined, ids: readonly string[]): void {
  if (dir) for (const id of ids) rmSync(join(dir, id), { recursive: true, force: true });
}
