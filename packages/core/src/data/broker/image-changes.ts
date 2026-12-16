import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { textOf } from "../../content/search.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { sizedName } from "../../media/sizes.ts";
import { stripLocation } from "../../media/strip-location.ts";
import { namesImage, swapImage } from "../../media/swap.ts";
import type { Permission, Principal } from "../permissions.ts";
import { Documents } from "./documents.ts";
import { trashDays, uuidv7 } from "./helpers.ts";
import type { Data, DocRow, ImageSwap, Media, NewMedia } from "./types.ts";

const trashJob: Principal = { id: "system:trash", kind: "system", name: "Trash", grants: [] };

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

/** Adding, replacing and deleting images, in pages as well as in the library. */
export abstract class ImageChanges extends Documents {
  /** Delete what has been in the trash for `trashDays`. Returns how many went. */
  pruneTrash(): number {
    const cutoff = new Date(Date.parse(this.now()) - trashDays * 86_400_000).toISOString();
    const rows = this.db
      .prepare("SELECT * FROM documents WHERE deleted_at < ?")
      .all(cutoff) as unknown as DocRow[];
    if (rows.length) this.purgeRows(trashJob, rows);
    const old = (
      this.db.prepare("SELECT id FROM media WHERE deleted_at < ?").all(cutoff) as { id: string }[]
    ).map((r) => r.id);
    // A page that came back from the trash, or an earlier version of one, can show it again.
    const used = new Set(old.filter((id) => this.itemsShowing(id).length));
    for (const id of used) this.takeOutOfTrash(trashJob, id);
    const done = old.filter((id) => !used.has(id)).map((id) => this.mediaById(id));
    if (done.length) this.purgeImages(trashJob, done);
    return rows.length + done.length;
  }

  /** Store an image. The same bytes added twice give the same media item. */
  addMedia(p: Principal, input: NewMedia): Media {
    this.require(p, "media:write", "add images");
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
    const existing = this.db.prepare("SELECT id FROM media WHERE hash = ?").get(hash) as
      | { id: string }
      | undefined;
    if (existing) {
      // Adding a picture that's in the trash is a way of asking for it back.
      if (this.mediaById(existing.id).deletedAt) this.takeOutOfTrash(p, existing.id);
      return this.mediaById(existing.id);
    }
    if (!this.mediaDir) throw new Error("This site has no media folder configured.");
    const id = uuidv7();
    const name = withExtension(filename, mime);
    const dir = join(this.mediaDir, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), bytes, { flag: "wx" });
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO media (id, filename, mime, size, width, height, alt, hash, created_by, created_at, location_checked, open)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)`,
        )
        .run(
          id,
          name,
          mime,
          bytes.byteLength,
          input.width ?? null,
          input.height ?? null,
          input.alt ?? "",
          hash,
          p.id,
          this.now(),
        );
      this.audit(p, "media.add", id, `Added image ${name}`);
      this.notify("media.added", { id });
    });
    return this.mediaById(id);
  }

  /**
   * Put another image in this one's place everywhere, or take it out everywhere (`to` null): in
   * what's live and in drafts. A live page changes straight away, and changes someone hasn't
   * published stay unpublished. Each item is changed with the person's own permissions, so ones
   * they can't change are left and listed, and each keeps its earlier version in its history.
   */
  swapMedia(p: Principal, id: string, to: string | null): ImageSwap {
    const action = to ? "replace an image everywhere" : "remove an image everywhere";
    this.require(p, "media:write", action);
    // Like deleting, this reaches many pages at once, so an agent proposes it to a person instead.
    if (p.kind !== "user")
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action,
        permission: "a person's own sign-in",
      });
    const from = this.mediaById(id);
    const next = to ? this.mediaById(to) : null;
    if (next && (next.id === from.id || next.deletedAt)) throw new ContentFlurryError("CF-MED004");
    const items = this.itemsShowing(id).map((item) => this.row(item));
    const live = items.filter(
      (row) =>
        row.published_version_id && namesImage(this.versionData(row.published_version_id), id),
    );
    const isScheduled = this.db.prepare("SELECT 1 FROM schedules WHERE document_id = ?");
    const scheduled = items.filter((row) => isScheduled.get(row.id));
    // Asked before the first one changes, so it never stops halfway for a passkey.
    this.confirmBefore(
      p,
      [...live, ...scheduled].map((row) => `content:publish:${row.type}` as Permission),
      action,
    );

    const result: ImageSwap = { changed: 0, live: 0, left: [] };
    const message = next
      ? `Replaced the image ${from.filename}`
      : `Removed the image ${from.filename}`;
    for (const row of items) {
      const seen = this.holds(p, `content:readDrafts:${row.type}`, row);
      const head = this.versionData((row.draft_version_id ?? row.published_version_id) as string);
      const leave = (why: string) =>
        result.left.push({
          id: seen ? row.id : null,
          title: seen
            ? textOf(head[this.titleOf(row.type)] ?? head.title ?? head.name) || "(untitled)"
            : `A ${row.type} you can't open`,
          why,
        });
      const isLive = live.includes(row);
      if (!this.may(p, "write", { id: row.id })) leave("Your role can't change it.");
      else if (isLive && !this.may(p, "publish", { id: row.id }))
        leave(
          "It's live, and you can't publish it, or someone's changes to it are waiting for review.",
        );
      // Their change would cancel the schedule.
      else if (scheduled.includes(row) && !this.holds(p, `content:publish:${row.type}`, row))
        leave("It's scheduled to publish, and you can't publish it.");
      else {
        try {
          if (isLive) this.swapLive(p, row, head, from, next, message);
          else this.rewrite(p, row.id, this.withoutImage(head, from, next), message);
          result.changed++;
          if (isLive) result.live++;
        } catch (err) {
          if (!(err instanceof ContentFlurryError)) throw err;
          leave(`${err.message} ${err.fix}`);
        }
      }
    }
    // Old addresses that led to the picture, such as ones from WordPress, lead to the new one.
    if (next && !result.left.length && this.holds(p, "redirects:write"))
      this.db
        .prepare("UPDATE redirects SET to_path = ? WHERE to_path LIKE ?")
        .run(next.url, `/media/${from.id}/%`);
    this.tx(() =>
      this.audit(
        p,
        next ? "media.replace" : "media.remove",
        id,
        `${message}${next ? ` with ${next.filename}` : ""} in ${result.changed} of ${items.length} places`,
      ),
    );
    this.liveMedia = null;
    return result;
  }

  private withoutImage(data: Data, from: Media, to: Media | null): Data {
    const next = swapImage(data, from, to);
    if (namesImage(next, from.id)) throw new ContentFlurryError("CF-MED005");
    return next;
  }

  /** Save `data` as the draft, sending only what differs, so a limited role is asked only about that. */
  private rewrite(p: Principal, id: string, data: Data, message: string): void {
    const row = this.row(id);
    const head = (row.draft_version_id ?? row.published_version_id) as string;
    const now = this.versionData(head);
    const patch: Data = {};
    for (const key of Object.keys(this.typeDef(row.type).fields))
      if (JSON.stringify(now[key]) !== JSON.stringify(data[key])) patch[key] = data[key] ?? null;
    this.updateDraft(p, id, patch, { baseVersionId: head, message });
  }

  /** Change what's live without publishing a draft that's waiting beside it. */
  private swapLive(
    p: Principal,
    row: DocRow,
    draft: Data,
    from: Media,
    to: Media | null,
    message: string,
  ): void {
    const waiting = Boolean(row.draft_version_id);
    const live = this.withoutImage(this.versionData(row.published_version_id as string), from, to);
    const later = waiting ? this.withoutImage(draft, from, to) : null;
    // Found out before anything is saved, such as a kind of page that has to have a picture.
    this.validate(row.type, this.known(row.type, live), "full");
    this.rewrite(p, row.id, live, message);
    try {
      this.publish(p, row.id);
    } catch (err) {
      if (waiting) this.rewrite(p, row.id, draft, "Put back");
      else this.discardDraft(p, row.id);
      throw err;
    }
    if (later) this.rewrite(p, row.id, later, message);
  }

  /** Move an image nothing uses to the trash. Its address stops working, and it can be brought back. */
  trashMedia(p: Principal, id: string): void {
    const m = this.mediaToDelete(p, id, "delete this image", false);
    const uses = this.itemsShowing(id).length;
    if (uses) throw new ContentFlurryError("CF-MED003", { filename: m.filename, count: uses });
    this.tx(() => {
      this.db.prepare("UPDATE media SET deleted_at = ? WHERE id = ?").run(this.now(), id);
      this.audit(p, "media.trash", id, `Moved the image ${m.filename} to the trash`);
    });
    this.liveMedia = null;
  }

  /** Images in the trash that `p` could have put there, last deleted first. */
  trashedMedia(p: Principal): Media[] {
    if (!this.holds(p, "media:write")) return [];
    const rows = this.db
      .prepare(
        "SELECT id FROM media WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id DESC",
      )
      .all() as { id: string }[];
    return rows.filter((r) => this.mayDeleteMedia(p, r.id)).map((r) => this.mediaById(r.id));
  }

  untrashMedia(p: Principal, id: string): void {
    this.mediaToDelete(p, id, "bring back this image", true);
    this.takeOutOfTrash(p, id);
  }

  private takeOutOfTrash(p: Principal, id: string): void {
    this.tx(() => {
      this.db.prepare("UPDATE media SET deleted_at = NULL WHERE id = ?").run(id);
      this.audit(p, "media.untrash", id, "Took an image out of the trash");
    });
    this.liveMedia = null;
  }

  /** Delete images in the trash for good. Like pages, only people can, and it asks for a passkey. */
  purgeMedia(p: Principal, ids: readonly string[]): void {
    const images = ids.map((id) => this.mediaToDelete(p, id, "delete this image forever", true));
    if (!images.length) return;
    this.confirmed(p, "delete this forever");
    for (const m of images) {
      const uses = this.itemsShowing(m.id).length;
      if (uses) throw new ContentFlurryError("CF-MED003", { filename: m.filename, count: uses });
    }
    this.purgeImages(p, images);
  }

  private purgeImages(p: Principal, images: readonly Media[]): void {
    this.tx(() => {
      for (const m of images) {
        this.db.prepare("DELETE FROM media WHERE id = ?").run(m.id);
        // So a second import from the old site fetches it again instead of looking for this one.
        this.db.prepare("DELETE FROM imports WHERE local_id = ?").run(m.id);
        this.audit(p, "media.purge", m.id, "Deleted an image from the trash forever");
      }
    });
    this.removeImageFiles(images.map((m) => m.id));
  }

  /** The stored file behind a media item, for serving it. */
  mediaFile(p: Principal, id: string): { path: string; mime: string; filename: string } {
    const m = this.media(p, id);
    if (!this.mediaDir) throw new ContentFlurryError("CF-DOC001", { what: "image", id });
    return { path: join(this.mediaDir, m.id, m.filename), mime: m.mime, filename: m.filename };
  }

  /** A resized copy's file, or null when this image has no copy at that width. */
  mediaSizeFile(p: Principal, id: string, width: number): string | null {
    const m = this.media(p, id);
    if (!this.mediaDir || !m.widths.includes(width)) return null;
    return join(this.mediaDir, m.id, sizedName(width));
  }

  /** Images whose resized copies haven't been tried yet, oldest first. */
  /**
   * Removes location metadata from images stored before uploads did it, once per image.
   * Returns how many files changed.
   */
  stripStoredLocations(p: Principal): number {
    this.require(p, "media:write", "remove photo locations");
    if (!this.mediaDir) return 0;
    const rows = this.db
      .prepare("SELECT id, filename, mime FROM media WHERE location_checked = 0")
      .all() as { id: string; filename: string; mime: string }[];
    let changed = 0;
    for (const row of rows) {
      const file = join(this.mediaDir, row.id, row.filename);
      if (existsSync(file)) {
        const before = new Uint8Array(readFileSync(file));
        const after = stripLocation(before, row.mime);
        if (after !== before && Buffer.compare(after, before) !== 0) {
          writeFileSync(file, after);
          this.db
            .prepare("UPDATE media SET size = ?, hash = ? WHERE id = ?")
            .run(after.byteLength, createHash("sha256").update(after).digest("hex"), row.id);
          changed++;
        }
      }
      this.db.prepare("UPDATE media SET location_checked = 1 WHERE id = ?").run(row.id);
    }
    if (changed)
      this.audit(
        p,
        "media.strip-location",
        "media",
        `Removed location data from ${changed} images`,
      );
    return changed;
  }

  mediaWithoutSizes(p: Principal, limit = 50): Media[] {
    this.require(p, "media:write", "make resized copies of images");
    const rows = this.db
      .prepare("SELECT id FROM media WHERE variants IS NULL ORDER BY created_at LIMIT ?")
      .all(limit) as { id: string }[];
    return rows.map((r) => this.mediaById(r.id));
  }

  /**
   * Stores the resized copies of an image (an empty list records that none could be made, so it
   * isn't tried again), and fills in its size when the upload didn't know it.
   */
  setMediaSizes(
    p: Principal,
    id: string,
    input: { width: number; height: number; sizes: { width: number; bytes: Uint8Array }[] },
  ): Media {
    this.require(p, "media:write", "make resized copies of images");
    const m = this.mediaById(id);
    if (!this.mediaDir) throw new Error("This site has no media folder configured.");
    const widths: number[] = [];
    for (const size of input.sizes) {
      if (!Number.isInteger(size.width) || size.width <= 0) continue;
      writeFileSync(join(this.mediaDir, m.id, sizedName(size.width)), size.bytes);
      widths.push(size.width);
    }
    this.db
      .prepare(
        "UPDATE media SET variants = ?, width = COALESCE(width, ?), height = COALESCE(height, ?) WHERE id = ?",
      )
      .run(JSON.stringify(widths), input.width || null, input.height || null, id);
    return this.mediaById(id);
  }

  /** Images a person uploaded that no remaining document mentions, in any version. */
  protected unusedImagesOf(id: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT m.id FROM media m WHERE m.created_by = ?
         AND NOT EXISTS (SELECT 1 FROM versions v WHERE instr(v.data, m.id) > 0)`,
      )
      .all(id) as { id: string }[];
    return rows.map((r) => r.id);
  }

  protected removeImageFiles(ids: readonly string[]): void {
    if (this.mediaDir)
      for (const id of ids) rmSync(join(this.mediaDir, id), { recursive: true, force: true });
  }
}
